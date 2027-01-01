import { CustomEditor, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export interface FloatingEditorMeta {
  modelLabel: string;
  thinkingLabel: string;
}

export interface ThemeLike {
  fg: (color: string, text: string) => string;
}

export interface FrameStyles {
  border: (text: string) => string;
  prompt: (text: string) => string;
  meta: (text: string) => string;
  mode: (text: string) => string;
}

type EditorLike = {
  render: (width: number) => string[];
  handleMouse?: (event: { x: number; y: number } & Record<string, unknown>) => unknown;
  paddingX?: number;
  renderedVisibleLineCount?: number;
  mode?: string;
} & Record<string, unknown>;

type EditorFactory = (tui: unknown, theme: unknown, keybindings: unknown) => EditorLike;

const FLOATING_WRAPPER = Symbol("compact-tui-floating-editor");
const FLOATING_UI_PATCHED = Symbol("compact-tui-floating-ui-patched");
const STATUS_UI_PATCHED = Symbol("compact-tui-status-ui-patched");
const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F\u200D]+[ \t]*/gu;
const MIN_BOX_WIDTH = 24;
const OUTER_MARGIN = 1;
const INNER_CHROME = 6;
const SCROLL_UP_RE = /↑\s*\d+\s*more/;
const SCROLL_DOWN_RE = /↓\s*\d+\s*more/;
const VIM_BADGE_RE = /\b(VISUAL LINE|VISUAL|NORMAL|INSERT)\b/;

export function formatVimModeTag(mode: string | undefined, fallbackBorder: string): string {
  switch (mode) {
    case "normal":
      return "-NORMAL";
    case "insert":
      return "-INSERT";
    case "visual":
      return "-VISUAL";
    case "visual-line":
      return "-V-LINE";
    default: {
      const match = VIM_BADGE_RE.exec(fallbackBorder);
      if (!match) return "";
      if (match[1] === "VISUAL LINE") return "-V-LINE";
      return `-${match[1]}`;
    }
  }
}

function buildTopBorder(boxWidth: number, rawTop: string, border: (s: string) => string): string {
  const innerSpan = Math.max(0, boxWidth - 2);
  const upMatch = SCROLL_UP_RE.exec(rawTop);
  if (upMatch) {
    const tag = ` ${upMatch[0]} `;
    const left = "─".repeat(Math.min(2, innerSpan));
    const rem = Math.max(0, innerSpan - left.length - visibleWidth(tag));
    const text = truncateToWidth(`${left}${tag}${"─".repeat(rem)}`, innerSpan, "");
    return ` ${border(`╭${text}╮`)} `;
  }
  return ` ${border(`╭${"─".repeat(innerSpan)}╮`)} `;
}

function buildMetaSegment(meta: FloatingEditorMeta, modeTag: string, styles: FrameStyles): string {
  const pieces: string[] = [];
  if (meta.modelLabel) {
    const modelText = meta.thinkingLabel
      ? `${meta.modelLabel} (${meta.thinkingLabel})`
      : meta.modelLabel;
    pieces.push(styles.meta(modelText));
  }
  if (modeTag) {
    pieces.push(styles.mode(modeTag));
  }
  if (pieces.length === 0) return "";
  return ` ${pieces.join(styles.meta(" · "))} `;
}

function buildBottomBorder(
  boxWidth: number,
  rawBottom: string,
  meta: FloatingEditorMeta,
  modeTag: string,
  styles: FrameStyles,
): string {
  const innerSpan = Math.max(0, boxWidth - 2);
  const downMatch = SCROLL_DOWN_RE.exec(rawBottom);
  const leftTag = downMatch ? ` ${downMatch[0]} ` : "";
  const rightRaw = buildMetaSegment(meta, modeTag, styles);
  const rightCap = rightRaw ? Math.max(0, innerSpan - visibleWidth(leftTag) - 3) : 0;
  const rightPart = rightCap > 2 ? truncateToWidth(rightRaw, rightCap, "") : "";
  const rightTrail = rightPart ? "─" : "";
  const leftLead = leftTag ? "─" : "";
  const used =
    leftLead.length + visibleWidth(leftTag) + visibleWidth(rightPart) + rightTrail.length;
  const fill = Math.max(0, innerSpan - used);
  const left = leftTag ? `${styles.border(leftLead)}${styles.meta(leftTag)}` : "";
  const mid = styles.border("─".repeat(fill));
  const trail = rightTrail ? styles.border(rightTrail) : "";
  return ` ${styles.border("╰")}${left}${mid}${rightPart}${trail}${styles.border("╯")} `;
}

function padBodyLine(line: string, targetWidth: number): string {
  const clipped = visibleWidth(line) > targetWidth ? truncateToWidth(line, targetWidth, "") : line;
  const pad = Math.max(0, targetWidth - visibleWidth(clipped));
  return `${clipped}${" ".repeat(pad)}`;
}

export function frameEditorLines(
  rawLines: readonly string[],
  width: number,
  styles: FrameStyles,
  modeTag: string,
  meta: FloatingEditorMeta,
  visibleCount: number,
): string[] {
  if (width < MIN_BOX_WIDTH || rawLines.length < 3) {
    return [...rawLines];
  }
  const boxWidth = width - OUTER_MARGIN * 2;
  const innerWidth = boxWidth - INNER_CHROME;
  const bodyCount = Math.max(1, Math.min(visibleCount, rawLines.length - 2));
  const bottomIdx = 1 + bodyCount;
  const rawTop = rawLines[0] ?? "";
  const rawBottom = rawLines[bottomIdx] ?? rawLines[rawLines.length - 1] ?? "";
  const out: string[] = [buildTopBorder(boxWidth, rawTop, styles.border)];
  const vBar = styles.border("│");
  for (let i = 0; i < bodyCount; i += 1) {
    const glyph = i === 0 ? styles.prompt("❯ ") : "  ";
    const body = padBodyLine(rawLines[1 + i] ?? "", innerWidth);
    out.push(` ${vBar} ${glyph}${body} ${vBar} `);
  }
  out.push(buildBottomBorder(boxWidth, rawBottom, meta, modeTag, styles));
  for (let i = bottomIdx + 1; i < rawLines.length; i += 1) {
    const drop = truncateToWidth(rawLines[i] ?? "", boxWidth - 2, "");
    out.push(`  ${drop}`);
  }
  return out;
}

type EditorThemeLike = {
  borderColor?: (text: string) => string;
  fg?: (color: string, text: string) => string;
};

function makeStyles(uiTheme: ThemeLike | undefined, editorTheme?: EditorThemeLike): FrameStyles {
  if (uiTheme && typeof uiTheme.fg === "function") {
    return {
      border: (s: string) => uiTheme.fg("borderMuted", s),
      prompt: (s: string) => uiTheme.fg("accent", s),
      meta: (s: string) => uiTheme.fg("dim", s),
      mode: (s: string) => uiTheme.fg("muted", s),
    };
  }
  if (editorTheme && typeof editorTheme.fg === "function") {
    return {
      border: (s: string) => editorTheme.fg!("borderMuted", s),
      prompt: (s: string) => editorTheme.fg!("accent", s),
      meta: (s: string) => editorTheme.fg!("dim", s),
      mode: (s: string) => editorTheme.fg!("muted", s),
    };
  }
  const border =
    editorTheme && typeof editorTheme.borderColor === "function"
      ? editorTheme.borderColor
      : (s: string) => s;
  const plain = (s: string) => s;
  return { border, prompt: plain, meta: plain, mode: plain };
}

export function wrapEditorWithFloatingBox(
  base: EditorLike,
  getTheme: () => ThemeLike | undefined,
  editorTheme: EditorThemeLike | undefined,
  getMeta: () => FloatingEditorMeta,
  isEnabled: () => boolean,
): EditorLike {
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "render") {
        return (width: number): string[] => {
          if (!isEnabled() || width < MIN_BOX_WIDTH) {
            return target.render(width);
          }
          const prevPad = target.paddingX;
          if (typeof prevPad === "number") target.paddingX = 0;
          const innerWidth = width - OUTER_MARGIN * 2 - INNER_CHROME;
          let raw: string[];
          try {
            raw = target.render(innerWidth);
          } finally {
            if (typeof prevPad === "number") target.paddingX = prevPad;
          }
          const count =
            typeof target.renderedVisibleLineCount === "number" &&
            target.renderedVisibleLineCount > 0
              ? target.renderedVisibleLineCount
              : Math.max(1, raw.length - 2);
          const bottomRaw = raw[1 + count] ?? raw[raw.length - 1] ?? "";
          const modeTag = formatVimModeTag(target.mode, bottomRaw);
          const styles = makeStyles(getTheme(), editorTheme);
          return frameEditorLines(raw, width, styles, modeTag, getMeta(), count);
        };
      }
      if (prop === "handleMouse" && typeof target.handleMouse === "function") {
        return (event: { x: number; y: number } & Record<string, unknown>) => {
          if (!isEnabled()) return target.handleMouse!(event);
          return target.handleMouse!({ ...event, x: Math.max(0, event.x - 5) });
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function wrapFactory(
  baseFactory: EditorFactory,
  getTheme: () => ThemeLike | undefined,
  getMeta: () => FloatingEditorMeta,
  isEnabled: () => boolean,
): EditorFactory {
  if ((baseFactory as unknown as Record<symbol, unknown>)[FLOATING_WRAPPER]) {
    return baseFactory;
  }
  const wrapped: EditorFactory = (tui, editorTheme, kb) => {
    const inner = baseFactory(tui, editorTheme, kb);
    return wrapEditorWithFloatingBox(
      inner,
      getTheme,
      editorTheme as EditorThemeLike | undefined,
      getMeta,
      isEnabled,
    );
  };
  (wrapped as unknown as Record<symbol, unknown>)[FLOATING_WRAPPER] = true;
  return wrapped;
}

function defaultEditorFactory(): EditorFactory {
  return (tui, theme, kb) =>
    new CustomEditor(
      tui as ConstructorParameters<typeof CustomEditor>[0],
      theme as ConstructorParameters<typeof CustomEditor>[1],
      kb as ConstructorParameters<typeof CustomEditor>[2],
    ) as unknown as EditorLike;
}

export function installFloatingEditor(
  ctx: ExtensionContext,
  getMeta: () => FloatingEditorMeta,
  isEnabled: () => boolean,
): boolean {
  if (!ctx.hasUI) return false;
  const ui = ctx.ui as unknown as {
    getEditorComponent?: () => EditorFactory | undefined;
    setEditorComponent: (factory: EditorFactory | undefined) => void;
    theme: ThemeLike;
    [FLOATING_UI_PATCHED]?: boolean;
  };
  const getTheme = () => ui.theme;
  if (!ui[FLOATING_UI_PATCHED]) {
    const origSet = ui.setEditorComponent.bind(ui);
    ui.setEditorComponent = (factory: EditorFactory | undefined) => {
      if (!factory) {
        origSet(undefined);
        return;
      }
      origSet(wrapFactory(factory, getTheme, getMeta, isEnabled));
    };
    ui[FLOATING_UI_PATCHED] = true;
  }
  const existing = ui.getEditorComponent?.();
  if (existing && (existing as unknown as Record<symbol, unknown>)[FLOATING_WRAPPER]) {
    return false;
  }
  ui.setEditorComponent(existing ?? defaultEditorFactory());
  return true;
}

export function stripStatusEmojis(text: string): string {
  return text.replace(EMOJI_RE, "").replace(/[ \t]{2,}/g, " ").trim();
}

export function installCleanStatus(ctx: ExtensionContext): void {
  if (!ctx.hasUI) return;
  const ui = ctx.ui as unknown as {
    setStatus: (key: string, text: string | undefined) => void;
    [STATUS_UI_PATCHED]?: boolean;
  };
  if (ui[STATUS_UI_PATCHED]) return;
  const origSetStatus = ui.setStatus.bind(ui);
  ui.setStatus = (key: string, text: string | undefined) => {
    if (typeof text !== "string") {
      origSetStatus(key, text);
      return;
    }
    origSetStatus(key, stripStatusEmojis(text));
  };
  ui[STATUS_UI_PATCHED] = true;
}

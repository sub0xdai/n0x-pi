import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type TUI,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { TranscriptLine, VimMode, VimViewerOutcome } from "./types.ts";

export interface VimViewerOptions {
  title: string;
  lines: readonly TranscriptLine[];
  startAtBottom?: boolean;
  theme: Theme;
  tui: TUI;
  done: (outcome: VimViewerOutcome) => void;
}

export function plainTextToLines(text: string): TranscriptLine[] {
  const raw = text.length > 0 ? text.split("\n") : ["(empty)"];
  return raw.map((line) => ({ text: line, role: "system", blockIndex: 0 }));
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function nextWordCol(line: string, col: number): number {
  let i = col;
  const len = line.length;
  if (i >= len) return Math.max(0, len - 1);
  if (isWordChar(line[i]!)) {
    while (i < len && isWordChar(line[i]!)) i++;
  } else if (line[i] !== " " && line[i] !== "\t") {
    while (i < len && !isWordChar(line[i]!) && line[i] !== " " && line[i] !== "\t") i++;
  }
  while (i < len && (line[i] === " " || line[i] === "\t")) i++;
  return Math.min(i, Math.max(0, len - 1));
}

function prevWordCol(line: string, col: number): number {
  let i = Math.min(col, line.length) - 1;
  while (i > 0 && (line[i] === " " || line[i] === "\t")) i--;
  if (i <= 0) return 0;
  if (isWordChar(line[i]!)) {
    while (i > 0 && isWordChar(line[i - 1]!)) i--;
  } else {
    while (i > 0 && !isWordChar(line[i - 1]!) && line[i - 1] !== " " && line[i - 1] !== "\t") i--;
  }
  return Math.max(0, i);
}

function wordEndCol(line: string, col: number): number {
  const len = line.length;
  if (len === 0) return 0;
  let i = Math.min(col + 1, len - 1);
  while (i < len - 1 && (line[i] === " " || line[i] === "\t")) i++;
  if (isWordChar(line[i]!)) {
    while (i < len - 1 && isWordChar(line[i + 1]!)) i++;
  } else {
    while (
      i < len - 1 &&
      !isWordChar(line[i + 1]!) &&
      line[i + 1] !== " " &&
      line[i + 1] !== "\t"
    ) {
      i++;
    }
  }
  return i;
}

function padCell(text: string, width: number): string {
  const clipped = truncateToWidth(text, width, "");
  const vis = visibleWidth(clipped);
  return clipped + " ".repeat(Math.max(0, width - vis));
}

export class VimViewerComponent implements Component {
  private readonly title: string;
  private readonly lines: readonly TranscriptLine[];
  private readonly theme: Theme;
  private readonly tui: TUI;
  private readonly done: (outcome: VimViewerOutcome) => void;

  private cursorLine: number;
  private cursorCol = 0;
  private scrollTop = 0;
  private scrollLeft = 0;
  private mode: VimMode = { kind: "normal" };
  private pendingG = false;
  private countBuf = "";
  private lastSearch = "";

  constructor(opts: VimViewerOptions) {
    if (!Array.isArray(opts.lines) || opts.lines.length === 0) {
      throw new Error("VimViewerComponent: lines must be non-empty");
    }
    this.title = opts.title;
    this.lines = opts.lines;
    this.theme = opts.theme;
    this.tui = opts.tui;
    this.done = opts.done;
    this.cursorLine = opts.startAtBottom ? opts.lines.length - 1 : 0;
  }

  private viewportRows(): number {
    const termRows = this.tui.terminal?.rows ?? 30;
    return Math.max(8, Math.min(termRows - 8, 34));
  }

  private overlayWidth(availWidth: number): number {
    const termCols = this.tui.terminal?.columns ?? availWidth;
    return Math.max(54, Math.min(termCols - 4, availWidth, 124));
  }

  private clampCursor(): void {
    this.cursorLine = Math.max(0, Math.min(this.lines.length - 1, this.cursorLine));
    const lineLen = this.lines[this.cursorLine]!.text.length;
    this.cursorCol = Math.max(0, Math.min(Math.max(0, lineLen - 1), this.cursorCol));
  }

  private ensureVisible(contentW: number): void {
    const vp = this.viewportRows();
    if (this.cursorLine < this.scrollTop) this.scrollTop = this.cursorLine;
    if (this.cursorLine >= this.scrollTop + vp) this.scrollTop = this.cursorLine - vp + 1;
    const maxScroll = Math.max(0, this.lines.length - vp);
    this.scrollTop = Math.max(0, Math.min(maxScroll, this.scrollTop));

    if (this.cursorCol < this.scrollLeft) this.scrollLeft = this.cursorCol;
    if (this.cursorCol >= this.scrollLeft + contentW) {
      this.scrollLeft = this.cursorCol - contentW + 1;
    }
  }

  private consumeCount(fallback = 1): number {
    const parsed = this.countBuf.length > 0 ? parseInt(this.countBuf, 10) : fallback;
    this.countBuf = "";
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  public getSelectionText(): string {
    if (this.mode.kind === "visual-line") {
      const start = Math.min(this.mode.anchorLine, this.cursorLine);
      const end = Math.max(this.mode.anchorLine, this.cursorLine);
      return this.lines
        .slice(start, end + 1)
        .map((l) => l.text)
        .join("\n");
    }
    if (this.mode.kind === "visual-char") {
      const forward =
        this.cursorLine > this.mode.anchorLine ||
        (this.cursorLine === this.mode.anchorLine && this.cursorCol >= this.mode.anchorCol);
      const sL = forward ? this.mode.anchorLine : this.cursorLine;
      const sC = forward ? this.mode.anchorCol : this.cursorCol;
      const eL = forward ? this.cursorLine : this.mode.anchorLine;
      const eC = forward ? this.cursorCol : this.mode.anchorCol;
      if (sL === eL) return this.lines[sL]!.text.slice(sC, eC + 1);
      const out: string[] = [this.lines[sL]!.text.slice(sC)];
      for (let i = sL + 1; i < eL; i++) out.push(this.lines[i]!.text);
      out.push(this.lines[eL]!.text.slice(0, eC + 1));
      return out.join("\n");
    }
    return this.lines[this.cursorLine]!.text;
  }

  private jumpSearch(query: string, forward: boolean): void {
    if (!query) return;
    const needle = query.toLowerCase();
    const total = this.lines.length;
    const step = forward ? 1 : -1;
    for (let offset = 1; offset <= total; offset++) {
      const idx = (this.cursorLine + step * offset + total) % total;
      const found = this.lines[idx]!.text.toLowerCase().indexOf(needle);
      if (found >= 0) {
        this.cursorLine = idx;
        this.cursorCol = found;
        return;
      }
    }
  }

  private handleSearchInput(data: string): void {
    if (this.mode.kind !== "search") return;
    if (matchesKey(data, "escape")) {
      this.mode = { kind: "normal" };
      return;
    }
    if (matchesKey(data, "return")) {
      this.lastSearch = this.mode.query;
      this.mode = { kind: "normal" };
      this.jumpSearch(this.lastSearch, true);
      return;
    }
    if (matchesKey(data, "backspace")) {
      this.mode = { kind: "search", query: this.mode.query.slice(0, -1) };
      return;
    }
    if (data.length === 1 && data.charCodeAt(0) >= 32) {
      this.mode = { kind: "search", query: this.mode.query + data };
    }
  }

  private handleMotion(data: string): boolean {
    const lineText = this.lines[this.cursorLine]!.text;
    const halfPage = Math.max(4, Math.floor(this.viewportRows() / 2));

    if (data === "j" || matchesKey(data, "down")) {
      this.cursorLine += this.consumeCount();
      return true;
    }
    if (data === "k" || matchesKey(data, "up")) {
      this.cursorLine -= this.consumeCount();
      return true;
    }
    if (data === "h" || matchesKey(data, "left")) {
      this.cursorCol -= this.consumeCount();
      return true;
    }
    if (data === "l" || matchesKey(data, "right")) {
      this.cursorCol += this.consumeCount();
      return true;
    }
    if (data === "0" && this.countBuf.length === 0) {
      this.cursorCol = 0;
      return true;
    }
    if (data === "^") {
      const first = lineText.search(/\S/);
      this.cursorCol = first >= 0 ? first : 0;
      return true;
    }
    if (data === "$") {
      this.cursorCol = Math.max(0, lineText.length - 1);
      return true;
    }
    if (data === "w") {
      this.cursorCol = nextWordCol(lineText, this.cursorCol);
      this.countBuf = "";
      return true;
    }
    if (data === "b") {
      this.cursorCol = prevWordCol(lineText, this.cursorCol);
      this.countBuf = "";
      return true;
    }
    if (data === "e") {
      this.cursorCol = wordEndCol(lineText, this.cursorCol);
      this.countBuf = "";
      return true;
    }
    if (data === "G") {
      const target = this.countBuf.length > 0 ? this.consumeCount() - 1 : this.lines.length - 1;
      this.cursorLine = target;
      return true;
    }
    if (matchesKey(data, "ctrl+d") || matchesKey(data, "pageDown")) {
      this.cursorLine += halfPage;
      this.countBuf = "";
      return true;
    }
    if (matchesKey(data, "ctrl+u") || matchesKey(data, "pageUp")) {
      this.cursorLine -= halfPage;
      this.countBuf = "";
      return true;
    }
    if (data === "n") {
      this.jumpSearch(this.lastSearch, true);
      return true;
    }
    if (data === "N") {
      this.jumpSearch(this.lastSearch, false);
      return true;
    }
    return false;
  }

  public handleInput(data: string): void {
    if (this.mode.kind === "search") {
      this.handleSearchInput(data);
      this.clampCursor();
      return;
    }

    if (this.pendingG) {
      this.pendingG = false;
      if (data === "g") {
        this.cursorLine = this.countBuf.length > 0 ? this.consumeCount() - 1 : 0;
        this.clampCursor();
        return;
      }
    }

    if (data === "g") {
      this.pendingG = true;
      return;
    }

    if (data >= "1" && data <= "9") {
      this.countBuf += data;
      return;
    }
    if (data === "0" && this.countBuf.length > 0) {
      this.countBuf += data;
      return;
    }

    if (matchesKey(data, "escape")) {
      this.countBuf = "";
      if (this.mode.kind !== "normal") {
        this.mode = { kind: "normal" };
      } else {
        this.done({ kind: "closed" });
      }
      return;
    }

    if (data === "q" && this.mode.kind === "normal") {
      this.done({ kind: "closed" });
      return;
    }

    if (data === "v") {
      this.countBuf = "";
      this.mode =
        this.mode.kind === "visual-char"
          ? { kind: "normal" }
          : { kind: "visual-char", anchorLine: this.cursorLine, anchorCol: this.cursorCol };
      return;
    }

    if (data === "V") {
      this.countBuf = "";
      this.mode =
        this.mode.kind === "visual-line"
          ? { kind: "normal" }
          : { kind: "visual-line", anchorLine: this.cursorLine };
      return;
    }

    if (data === "/") {
      this.countBuf = "";
      this.mode = { kind: "search", query: "" };
      return;
    }

    if (data === "y") {
      this.done({ kind: "yanked", text: this.getSelectionText() });
      return;
    }

    if (data === "p" || matchesKey(data, "return")) {
      this.done({ kind: "insert", text: this.getSelectionText() });
      return;
    }

    if (this.handleMotion(data)) {
      this.clampCursor();
    }
  }

  private selectionSpanForLine(lineIdx: number, lineLen: number): [number, number] | undefined {
    if (this.mode.kind === "visual-line") {
      const lo = Math.min(this.mode.anchorLine, this.cursorLine);
      const hi = Math.max(this.mode.anchorLine, this.cursorLine);
      return lineIdx >= lo && lineIdx <= hi ? [0, Math.max(0, lineLen - 1)] : undefined;
    }
    if (this.mode.kind === "visual-char") {
      const forward =
        this.cursorLine > this.mode.anchorLine ||
        (this.cursorLine === this.mode.anchorLine && this.cursorCol >= this.mode.anchorCol);
      const sL = forward ? this.mode.anchorLine : this.cursorLine;
      const sC = forward ? this.mode.anchorCol : this.cursorCol;
      const eL = forward ? this.cursorLine : this.mode.anchorLine;
      const eC = forward ? this.cursorCol : this.mode.anchorCol;
      if (lineIdx < sL || lineIdx > eL) return undefined;
      if (sL === eL) return [sC, eC];
      if (lineIdx === sL) return [sC, Math.max(sC, lineLen - 1)];
      if (lineIdx === eL) return [0, eC];
      return [0, Math.max(0, lineLen - 1)];
    }
    return undefined;
  }

  private renderLineBody(lineIdx: number, contentW: number): string {
    const entry = this.lines[lineIdx]!;
    const raw = entry.text;
    const slice = raw.slice(this.scrollLeft, this.scrollLeft + contentW);
    const span = this.selectionSpanForLine(lineIdx, raw.length);
    const isCursorRow = lineIdx === this.cursorLine;
    const relCursor = this.cursorCol - this.scrollLeft;

    if (!span && !isCursorRow) {
      const color =
        entry.role === "user"
          ? "accent"
          : entry.role === "tool"
            ? "muted"
            : entry.role === "assistant"
              ? "text"
              : "dim";
      return this.theme.fg(color, padCell(slice, contentW));
    }

    let rendered = "";
    const extraCursor = isCursorRow && relCursor === slice.length ? 1 : 0;
    const maxDraw = Math.min(slice.length + extraCursor, contentW);
    for (let i = 0; i < maxDraw; i++) {
      const absCol = this.scrollLeft + i;
      const ch = i < slice.length ? slice[i]! : " ";
      const atCursor = isCursorRow && absCol === this.cursorCol;
      const inSel = span !== undefined && absCol >= span[0] && absCol <= span[1];
      if (atCursor) {
        rendered += `\x1b[7m${ch}\x1b[27m`;
      } else if (inSel) {
        rendered += `\x1b[44;97m${ch}\x1b[0m`;
      } else {
        rendered += ch;
      }
    }
    const padRight = " ".repeat(Math.max(0, contentW - visibleWidth(rendered)));
    return rendered + padRight;
  }

  public render(availWidth: number): string[] {
    const th = this.theme;
    const w = this.overlayWidth(availWidth);
    const innerW = w - 2;
    const gutterW = Math.max(4, String(this.lines.length).length + 1);
    const contentW = Math.max(20, innerW - gutterW - 2);
    this.ensureVisible(contentW);

    const row = (body: string) =>
      th.fg("border", "│") + padCell(body, innerW) + th.fg("border", "│");

    const modeBadge =
      this.mode.kind === "visual-char"
        ? th.fg("warning", th.bold(" VISUAL "))
        : this.mode.kind === "visual-line"
          ? th.fg("warning", th.bold(" V-LINE "))
          : this.mode.kind === "search"
            ? th.fg("accent", th.bold(` /${this.mode.query} `))
            : th.fg("success", th.bold(" NORMAL "));

    const pos = `L${this.cursorLine + 1}/${this.lines.length} C${this.cursorCol + 1}`;
    const posText = th.fg("dim", pos);
    const titleLeft = ` ${modeBadge} ${th.fg("accent", th.bold(this.title))}`;
    const gapW = Math.max(1, innerW - visibleWidth(titleLeft) - visibleWidth(posText) - 1);

    const out: string[] = [];
    out.push(th.fg("border", `╭${"─".repeat(innerW)}╮`));
    out.push(row(`${titleLeft}${" ".repeat(gapW)}${posText} `));
    out.push(th.fg("border", `├${"─".repeat(innerW)}┤`));

    const vp = this.viewportRows();
    for (let i = 0; i < vp; i++) {
      const idx = this.scrollTop + i;
      if (idx >= this.lines.length) {
        out.push(row(` ${th.fg("dim", "~")}`));
        continue;
      }
      const numStr = String(idx + 1).padStart(gutterW - 1, " ");
      const gutter = idx === this.cursorLine ? th.fg("accent", numStr) : th.fg("dim", numStr);
      const body = this.renderLineBody(idx, contentW);
      out.push(row(` ${gutter} ${body}`));
    }

    out.push(th.fg("border", `├${"─".repeat(innerW)}┤`));
    const footer =
      this.mode.kind === "search"
        ? " Type pattern • Enter jump • Esc cancel"
        : " hjkl/w/b/gg/G/Ctrl-d/u • / search • v/V sel • y yank • p/Enter quote • q/Esc";
    out.push(row(th.fg("dim", footer)));
    out.push(th.fg("border", `╰${"─".repeat(innerW)}╯`));
    return out;
  }

  public invalidate(): void {}
}

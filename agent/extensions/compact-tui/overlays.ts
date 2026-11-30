import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type TUI,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { LeaderAction, PickerItem, PickerOutcome } from "./types.ts";

export interface LeaderMenuSummary {
  readCount: number;
  editCount: number;
  bashCount: number;
  toolCount: number;
  compactEnabled: boolean;
  registerChars: number;
}

interface LeaderEntry {
  key: string;
  label: string;
  meta: string;
  action: LeaderAction;
}

function padCell(text: string, width: number): string {
  const clipped = truncateToWidth(text, width, "…");
  const vis = visibleWidth(clipped);
  return clipped + " ".repeat(Math.max(0, width - vis));
}

function buildLeaderEntries(summary: LeaderMenuSummary): LeaderEntry[] {
  const regMeta = summary.registerChars > 0 ? `${summary.registerChars} chars` : "empty";
  return [
    {
      key: "r",
      label: "Files read (read tool)",
      meta: `${summary.readCount} files`,
      action: { kind: "reads" },
    },
    {
      key: "e",
      label: "Files edited / written",
      meta: `${summary.editCount} files`,
      action: { kind: "edits" },
    },
    {
      key: "b",
      label: "Bash commands run",
      meta: `${summary.bashCount} cmds`,
      action: { kind: "bash" },
    },
    {
      key: "t",
      label: "Recent tool calls",
      meta: `${summary.toolCount} calls`,
      action: { kind: "tools" },
    },
    {
      key: "o",
      label: "Inspect last tool output",
      meta: "vim overlay",
      action: { kind: "last-tool" },
    },
    {
      key: "v",
      label: "Transcript Vim mode (select & yank)",
      meta: "Ctrl+/",
      action: { kind: "transcript" },
    },
    {
      key: "y",
      label: "Copy last assistant message",
      meta: "clipboard",
      action: { kind: "copy-assistant" },
    },
    {
      key: "p",
      label: "Paste yanked register into prompt",
      meta: regMeta,
      action: { kind: "paste-register" },
    },
    {
      key: "c",
      label: "Toggle compact tool table",
      meta: summary.compactEnabled ? "ON" : "OFF",
      action: { kind: "toggle-compact" },
    },
  ];
}

export class LeaderMenuComponent implements Component {
  private readonly entries: readonly LeaderEntry[];
  private readonly theme: Theme;
  private readonly done: (action: LeaderAction) => void;
  private selected = 0;

  constructor(summary: LeaderMenuSummary, theme: Theme, done: (action: LeaderAction) => void) {
    this.entries = buildLeaderEntries(summary);
    this.theme = theme;
    this.done = done;
  }

  public handleInput(data: string): void {
    if (matchesKey(data, "escape") || data === "q") {
      this.done({ kind: "cancel" });
      return;
    }
    if (matchesKey(data, "return")) {
      this.done(this.entries[this.selected]!.action);
      return;
    }
    if (data === "j" || matchesKey(data, "down")) {
      this.selected = (this.selected + 1) % this.entries.length;
      return;
    }
    if (data === "k" || matchesKey(data, "up")) {
      this.selected = (this.selected - 1 + this.entries.length) % this.entries.length;
      return;
    }
    const direct = this.entries.find((entry) => entry.key === data);
    if (direct) {
      this.done(direct.action);
    }
  }

  public render(availWidth: number): string[] {
    const th = this.theme;
    const w = Math.max(52, Math.min(availWidth - 4, 68));
    const innerW = w - 2;
    const row = (body: string) =>
      th.fg("border", "│") + padCell(body, innerW) + th.fg("border", "│");

    const out: string[] = [];
    out.push(th.fg("border", `╭${"─".repeat(innerW)}╮`));
    out.push(row(` ${th.fg("accent", th.bold("<leader> Session HUD"))}`));
    out.push(th.fg("border", `├${"─".repeat(innerW)}┤`));

    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]!;
      const active = i === this.selected;
      const prefix = active ? th.fg("accent", " ▶ ") : "   ";
      const keyTag = th.fg("warning", th.bold(`[${entry.key}]`));
      const label = active ? th.fg("accent", entry.label) : th.fg("text", entry.label);
      const meta = th.fg("dim", entry.meta);
      const left = `${prefix}${keyTag} ${label}`;
      const gap = Math.max(1, innerW - visibleWidth(left) - visibleWidth(meta) - 1);
      out.push(row(`${left}${" ".repeat(gap)}${meta} `));
    }

    out.push(th.fg("border", `├${"─".repeat(innerW)}┤`));
    out.push(row(th.fg("dim", " Press key directly • j/k + Enter • Esc/q cancel")));
    out.push(th.fg("border", `╰${"─".repeat(innerW)}╯`));
    return out;
  }

  public invalidate(): void {}
}

export interface SessionPickerOptions {
  title: string;
  emptyMessage: string;
  items: readonly PickerItem[];
  allInsertText?: string;
  theme: Theme;
  tui: TUI;
  done: (outcome: PickerOutcome) => void;
}

export class SessionPickerComponent implements Component {
  private readonly title: string;
  private readonly emptyMessage: string;
  private readonly allItems: readonly PickerItem[];
  private readonly allInsertText: string | undefined;
  private readonly theme: Theme;
  private readonly tui: TUI;
  private readonly done: (outcome: PickerOutcome) => void;

  private selected = 0;
  private scrollTop = 0;
  private filterMode = false;
  private query = "";
  private pendingG = false;

  constructor(opts: SessionPickerOptions) {
    this.title = opts.title;
    this.emptyMessage = opts.emptyMessage;
    this.allItems = opts.items;
    this.allInsertText = opts.allInsertText;
    this.theme = opts.theme;
    this.tui = opts.tui;
    this.done = opts.done;
  }

  private filtered(): readonly PickerItem[] {
    if (!this.query) return this.allItems;
    const needle = this.query.toLowerCase();
    return this.allItems.filter(
      (item) =>
        item.primary.toLowerCase().includes(needle) ||
        item.secondary.toLowerCase().includes(needle) ||
        item.badge.toLowerCase().includes(needle),
    );
  }

  private viewportRows(): number {
    const termRows = this.tui.terminal?.rows ?? 28;
    return Math.max(6, Math.min(termRows - 10, 22));
  }

  private clampSelection(count: number): void {
    if (count === 0) {
      this.selected = 0;
      this.scrollTop = 0;
      return;
    }
    this.selected = Math.max(0, Math.min(count - 1, this.selected));
    const vp = this.viewportRows();
    if (this.selected < this.scrollTop) this.scrollTop = this.selected;
    if (this.selected >= this.scrollTop + vp) this.scrollTop = this.selected - vp + 1;
  }

  private handleFilterInput(data: string): void {
    if (matchesKey(data, "escape")) {
      this.filterMode = false;
      this.query = "";
      this.selected = 0;
      return;
    }
    if (matchesKey(data, "return")) {
      this.filterMode = false;
      return;
    }
    if (matchesKey(data, "backspace")) {
      this.query = this.query.slice(0, -1);
      this.selected = 0;
      return;
    }
    if (data.length === 1 && data.charCodeAt(0) >= 32) {
      this.query += data;
      this.selected = 0;
    }
  }

  public handleInput(data: string): void {
    if (this.filterMode) {
      this.handleFilterInput(data);
      this.clampSelection(this.filtered().length);
      return;
    }

    const items = this.filtered();
    if (this.pendingG) {
      this.pendingG = false;
      if (data === "g") {
        this.selected = 0;
        this.clampSelection(items.length);
        return;
      }
    }

    if (matchesKey(data, "escape") || data === "q") {
      this.done({ kind: "cancel" });
      return;
    }
    if (data === "/") {
      this.filterMode = true;
      return;
    }
    if (data === "g") {
      this.pendingG = true;
      return;
    }
    if (data === "G") {
      this.selected = Math.max(0, items.length - 1);
      this.clampSelection(items.length);
      return;
    }
    if (data === "j" || matchesKey(data, "down")) {
      this.selected += 1;
      this.clampSelection(items.length);
      return;
    }
    if (data === "k" || matchesKey(data, "up")) {
      this.selected -= 1;
      this.clampSelection(items.length);
      return;
    }
    if (data === "a" && this.allInsertText) {
      this.done({ kind: "insert", text: this.allInsertText });
      return;
    }

    const current = items[this.selected];
    if (!current) return;

    if (matchesKey(data, "return") || data === "l") {
      this.done({ kind: "inspect", item: current });
      return;
    }
    if (data === "i") {
      this.done({ kind: "insert", text: current.insertText });
      return;
    }
    if (data === "y") {
      this.done({ kind: "yank", text: current.insertText });
    }
  }

  private renderItemRow(item: PickerItem, active: boolean, innerW: number): string {
    const th = this.theme;
    const prefix = active ? th.fg("accent", "▶ ") : "  ";
    const badgeW = 11;
    const metaW = 8;
    const avail = Math.max(18, innerW - 4 - badgeW - metaW - 4);
    const secW = Math.max(10, Math.min(24, Math.floor(avail * 0.34)));
    const priW = Math.max(8, avail - secW);

    const pri = active
      ? th.fg("accent", th.bold(padCell(item.primary, priW)))
      : th.fg("text", padCell(item.primary, priW));
    const sec = th.fg("muted", padCell(item.secondary, secW));
    const badge = th.fg(item.badgeTone, padCell(item.badge, badgeW));
    const meta = th.fg("dim", padCell(item.meta, metaW));
    return ` ${prefix}${pri} ${sec} ${badge} ${meta}`;
  }

  public render(availWidth: number): string[] {
    const th = this.theme;
    const termCols = this.tui.terminal?.columns ?? availWidth;
    const w = Math.max(60, Math.min(termCols - 4, availWidth, 118));
    const innerW = w - 2;
    const items = this.filtered();
    this.clampSelection(items.length);

    const row = (body: string) =>
      th.fg("border", "│") + padCell(body, innerW) + th.fg("border", "│");

    const filterTag = this.filterMode
      ? th.fg("warning", ` /${this.query}_`)
      : this.query
        ? th.fg("dim", ` [/${this.query}]`)
        : "";
    const countTag = th.fg("dim", `${items.length}/${this.allItems.length}`);
    const headerLeft = ` ${th.fg("accent", th.bold(this.title))}${filterTag}`;
    const gap = Math.max(1, innerW - visibleWidth(headerLeft) - visibleWidth(countTag) - 1);

    const out: string[] = [];
    out.push(th.fg("border", `╭${"─".repeat(innerW)}╮`));
    out.push(row(`${headerLeft}${" ".repeat(gap)}${countTag} `));
    out.push(th.fg("border", `├${"─".repeat(innerW)}┤`));

    const vp = this.viewportRows();
    if (items.length === 0) {
      out.push(row(` ${th.fg("dim", this.emptyMessage)}`));
    } else {
      for (let i = 0; i < vp; i++) {
        const idx = this.scrollTop + i;
        if (idx >= items.length) break;
        out.push(row(this.renderItemRow(items[idx]!, idx === this.selected, innerW)));
      }
    }

    out.push(th.fg("border", `├${"─".repeat(innerW)}┤`));
    const allHint = this.allInsertText ? " • a insert all" : "";
    const footer = this.filterMode
      ? " Type to filter • Enter confirm • Esc clear"
      : ` j/k/gg/G • / filter • Enter inspect • i insert${allHint} • y yank • q/Esc`;
    out.push(row(th.fg("dim", footer)));
    out.push(th.fg("border", `╰${"─".repeat(innerW)}╯`));
    return out;
  }

  public invalidate(): void {}
}

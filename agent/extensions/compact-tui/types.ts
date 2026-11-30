export type ToolStatus =
  | { kind: "pending" }
  | { kind: "done"; summary: string }
  | { kind: "error"; summary: string };

export interface ToolRow {
  toolCallId: string;
  toolName: string;
  target: string;
  directory: string;
  status: ToolStatus;
  durationMs: number | undefined;
  rawArgs: Record<string, unknown>;
  rawOutput: string;
  timestampMs: number;
}

export interface ReadFileRecord {
  path: string;
  directory: string;
  count: number;
  lastRange: string;
  lastToolCallId: string;
  lastStatus: ToolStatus;
}

export type TranscriptRole = "user" | "assistant" | "tool" | "system";

export interface TranscriptLine {
  text: string;
  role: TranscriptRole;
  blockIndex: number;
}

export type VimMode =
  | { kind: "normal" }
  | { kind: "visual-char"; anchorLine: number; anchorCol: number }
  | { kind: "visual-line"; anchorLine: number }
  | { kind: "search"; query: string };

export type VimViewerOutcome =
  | { kind: "closed" }
  | { kind: "yanked"; text: string }
  | { kind: "insert"; text: string };

export type LeaderAction =
  | { kind: "cancel" }
  | { kind: "reads" }
  | { kind: "edits" }
  | { kind: "bash" }
  | { kind: "tools" }
  | { kind: "last-tool" }
  | { kind: "transcript" }
  | { kind: "copy-assistant" }
  | { kind: "paste-register" }
  | { kind: "toggle-compact" };

export interface PickerItem {
  id: string;
  primary: string;
  secondary: string;
  badge: string;
  badgeTone: "success" | "error" | "warning" | "muted";
  meta: string;
  detailTitle: string;
  detailContent: string;
  insertText: string;
}

export type PickerOutcome =
  | { kind: "cancel" }
  | { kind: "inspect"; item: PickerItem }
  | { kind: "insert"; text: string }
  | { kind: "yank"; text: string };

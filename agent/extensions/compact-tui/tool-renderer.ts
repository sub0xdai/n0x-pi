import type {
  AgentToolResult,
  Theme,
  ToolRenderContext,
  ToolRenderResultOptions,
  ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";
import {
  extractContentText,
  extractTargetAndDir,
  formatDurationMs,
  summarizeToolResult,
} from "./session-data.ts";
import type { ToolStatus } from "./types.ts";

const TOOL_COL_W = 8;
const RESULT_COL_W = 9;
const TIME_COL_W = 6;
const GAP = "  ";
const GAP_W = 2;
const NARROW_WIDTH = 56;
const EXPANDED_MAX_LINES = 25;

interface ColumnLayout {
  pad: string;
  narrow: boolean;
  targetW: number;
  dirW: number;
}

interface RowRenderState {
  toolCallId: string;
  toolName: string;
  args: unknown;
  cwd: string;
  outputPad: number;
  isPartial: boolean;
  isError: boolean;
  expanded: boolean;
  durationMs: number | undefined;
  result: AgentToolResult<unknown> | undefined;
}

function computeLayout(width: number, outputPad: number): ColumnLayout {
  const leftPad = Math.max(2, outputPad);
  const pad = " ".repeat(leftPad);
  const usable = Math.max(24, width - leftPad * 2);

  if (usable < NARROW_WIDTH) {
    const fixedW = TOOL_COL_W + RESULT_COL_W + TIME_COL_W + GAP_W * 3;
    return { pad, narrow: true, targetW: Math.max(8, usable - fixedW), dirW: 0 };
  }

  const fixedW = TOOL_COL_W + RESULT_COL_W + TIME_COL_W + GAP_W * 4;
  const flexW = Math.max(16, usable - fixedW);
  const dirW = Math.max(12, Math.min(28, Math.floor(flexW * 0.34)));
  const targetW = Math.max(10, flexW - dirW);
  return { pad, narrow: false, targetW, dirW };
}

function padRight(text: string, width: number): string {
  const clipped = truncateToWidth(text, width, " ...");
  const vis = visibleWidth(clipped);
  return clipped + " ".repeat(Math.max(0, width - vis));
}

function padLeft(text: string, width: number): string {
  const clipped = truncateToWidth(text, width, "…");
  const vis = visibleWidth(clipped);
  return " ".repeat(Math.max(0, width - vis)) + clipped;
}

function formatStatusCell(status: ToolStatus, theme: Theme, colWidth: number): string {
  if (status.kind === "pending") {
    return theme.fg("warning", padRight("pending", colWidth));
  }
  if (status.kind === "error") {
    return theme.fg("error", padRight(status.summary, colWidth));
  }
  return theme.fg("muted", padRight(status.summary, colWidth));
}

function computeStatus(state: RowRenderState): ToolStatus {
  if (!state.result || state.isPartial) {
    return { kind: "pending" };
  }
  const text = extractContentText(state.result.content);
  return summarizeToolResult(state.toolName, text, state.isError, state.result.details);
}

export function renderCompactHeaderLine(width: number, outputPad: number, theme: Theme): string {
  const layout = computeLayout(width, outputPad);
  const toolH = padRight("Tool", TOOL_COL_W);
  const targetH = padRight("Command or file", layout.targetW);
  const resH = padRight("Result", RESULT_COL_W);
  const timeH = padLeft("Time", TIME_COL_W);

  if (layout.narrow) {
    return theme.fg("dim", `${layout.pad}${toolH}${GAP}${targetH}${GAP}${resH}${GAP}${timeH}`);
  }
  const dirH = padRight("Directory", layout.dirW);
  const line = `${layout.pad}${toolH}${GAP}${targetH}${GAP}${dirH}${GAP}${resH}${GAP}${timeH}`;
  return theme.fg("dim", line);
}

export function renderCompactRowLine(state: RowRenderState, width: number, theme: Theme): string {
  const layout = computeLayout(width, state.outputPad);
  const { target, directory } = extractTargetAndDir(state.toolName, state.args, state.cwd);
  const status = computeStatus(state);

  const toolCell = theme.fg("muted", padRight(state.toolName, TOOL_COL_W));
  const targetCell = theme.fg("text", padRight(target, layout.targetW));
  const resCell = formatStatusCell(status, theme, RESULT_COL_W);
  const timeCell = theme.fg("dim", padLeft(formatDurationMs(state.durationMs), TIME_COL_W));

  if (layout.narrow) {
    return `${layout.pad}${toolCell}${GAP}${targetCell}${GAP}${resCell}${GAP}${timeCell}`;
  }
  const dirCell = theme.fg("muted", padRight(directory, layout.dirW));
  const cols = [toolCell, targetCell, dirCell, resCell, timeCell];
  return `${layout.pad}${cols.join(GAP)}`;
}

function renderExpandedPreview(state: RowRenderState, width: number, theme: Theme): string[] {
  if (!state.expanded || !state.result) return [];
  const leftPad = Math.max(2, state.outputPad);
  const pad = " ".repeat(leftPad + 2);
  const maxW = Math.max(16, width - leftPad * 2 - 4);
  const details = state.result.details as Record<string, unknown> | undefined;
  const raw =
    state.toolName === "edit" && details && typeof details.diff === "string"
      ? details.diff
      : extractContentText(state.result.content);
  if (!raw.trim()) return [];

  const allLines = raw.split("\n");
  const shown = allLines.slice(0, EXPANDED_MAX_LINES);
  const out: string[] = [];
  for (const line of shown) {
    const clipped = truncateToWidth(line, maxW, "…");
    let styled = theme.fg("toolOutput", clipped);
    if (state.toolName === "edit") {
      if (line.startsWith("+") && !line.startsWith("+++")) styled = theme.fg("success", clipped);
      else if (line.startsWith("-") && !line.startsWith("---")) styled = theme.fg("error", clipped);
    }
    out.push(`${pad}${styled}`);
  }
  if (allLines.length > EXPANDED_MAX_LINES) {
    const rest = allLines.length - EXPANDED_MAX_LINES;
    const hint = `… ${rest} more lines (Ctrl+Space o for Vim viewer)`;
    out.push(`${pad}${theme.fg("muted", truncateToWidth(hint, maxW, "…"))}`);
  }
  return out;
}

function ensureState(
  context: ToolRenderContext<RowRenderState, unknown>,
  toolName: string,
): RowRenderState {
  const existing = context.state as Partial<RowRenderState>;
  existing.toolCallId = context.toolCallId;
  existing.toolName = toolName;
  existing.cwd = context.cwd;
  existing.outputPad = context.outputPad;
  existing.isPartial = context.isPartial;
  existing.isError = context.isError;
  existing.expanded = context.expanded;
  existing.durationMs = context.durationMs;
  return existing as RowRenderState;
}

export function createCompactToolRenderers(
  toolName: string,
  shouldRenderHeader?: (toolCallId: string) => boolean,
): ToolRenderers {
  return {
    renderShell: "self",
    renderCall(args: unknown, theme: Theme, context: ToolRenderContext): Component {
      const state = ensureState(context as ToolRenderContext<RowRenderState, unknown>, toolName);
      state.args = args;
      state.result = undefined;
      const withHeader = shouldRenderHeader ? shouldRenderHeader(context.toolCallId) : false;
      return {
        render(width: number): string[] {
          const row = renderCompactRowLine(state, width, theme);
          if (!withHeader) return [row];
          return [renderCompactHeaderLine(width, state.outputPad, theme), row];
        },
        invalidate(): void {},
      };
    },
    renderResult(
      result: AgentToolResult<unknown>,
      options: ToolRenderResultOptions,
      theme: Theme,
      context: ToolRenderContext,
    ): Component {
      const state = ensureState(context as ToolRenderContext<RowRenderState, unknown>, toolName);
      state.result = result;
      state.isPartial = options.isPartial;
      state.expanded = options.expanded;
      return {
        render(width: number): string[] {
          return renderExpandedPreview(state, width, theme);
        },
        invalidate(): void {},
      };
    },
  };
}

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { copyToClipboard } from "./clipboard.ts";
import {
  type FloatingEditorMeta,
  installCleanStatus,
  installFloatingEditor,
} from "./floating-editor.ts";
import { LeaderMenuComponent, SessionPickerComponent } from "./overlays.ts";
import {
  buildTranscriptLines,
  extractLastAssistantText,
  extractReadFiles,
  extractToolCalls,
  formatDurationMs,
  formatQuoteForPrompt,
} from "./session-data.ts";
import { createCompactToolRenderers } from "./tool-renderer.ts";
import type { PickerItem, ToolRow, TranscriptLine } from "./types.ts";
import { VimViewerComponent, plainTextToLines } from "./vim-viewer.ts";

function insertTextIntoEditor(ctx: ExtensionContext, snippet: string): void {
  if (!snippet) return;
  const current = ctx.ui.getEditorText();
  if (!current.trim()) {
    ctx.ui.setEditorText(snippet);
    return;
  }
  const sep = current.endsWith("\n") ? "" : "\n";
  ctx.ui.setEditorText(`${current}${sep}${snippet}`);
}

function toolRowToPickerItem(row: ToolRow): PickerItem {
  const badge =
    row.status.kind === "pending"
      ? "pending"
      : row.status.kind === "error"
        ? `✗ ${row.status.summary}`
        : `✓ ${row.status.summary}`;
  const badgeTone =
    row.status.kind === "pending"
      ? "warning"
      : row.status.kind === "error"
        ? "error"
        : "success";
  const argsJson = JSON.stringify(row.rawArgs, null, 2);
  const detailContent = [
    `Tool:      ${row.toolName}`,
    `Target:    ${row.target}`,
    `Directory: ${row.directory}`,
    `Status:    ${badge}`,
    `Duration:  ${formatDurationMs(row.durationMs)}`,
    "",
    "── Arguments ──",
    argsJson,
    "",
    "── Output ──",
    row.rawOutput || "(no output)",
  ].join("\n");

  return {
    id: row.toolCallId,
    primary: `${row.toolName}: ${row.target}`,
    secondary: row.directory,
    badge,
    badgeTone,
    meta: formatDurationMs(row.durationMs),
    detailTitle: `${row.toolName} ${row.target}`,
    detailContent,
    insertText: row.target,
  };
}

export default function (pi: ExtensionAPI): void {
  let compactEnabled = true;
  let floatingPromptEnabled = true;
  let activeCtx: ExtensionContext | undefined;
  let yankRegister = "";
  let needHeader = true;
  const headerIds = new Set<string>();
  const seenIds = new Set<string>();

  const readFloatingMeta = (): FloatingEditorMeta => {
    const modelId = activeCtx?.model?.id ?? "";
    const rawThinking =
      typeof (pi as unknown as { getThinkingLevel?: () => string }).getThinkingLevel === "function"
        ? (pi as unknown as { getThinkingLevel: () => string }).getThinkingLevel()
        : "";
    const thinkingLabel = rawThinking && rawThinking !== "off" ? rawThinking : "";
    return { modelLabel: modelId, thinkingLabel };
  };

  const shouldRenderHeader = (toolCallId: string): boolean => {
    if (headerIds.has(toolCallId)) return true;
    if (seenIds.has(toolCallId)) return false;
    seenIds.add(toolCallId);
    if (needHeader) {
      needHeader = false;
      headerIds.add(toolCallId);
      return true;
    }
    return false;
  };

  pi.registerToolRenderer((toolName, next) => {
    if (!compactEnabled) return next();
    return createCompactToolRenderers(toolName, shouldRenderHeader);
  });

  const saveYank = (ctx: ExtensionContext, text: string): void => {
    yankRegister = text;
    const clipped = copyToClipboard(text);
    const dest = clipped ? "register + clipboard" : "register";
    ctx.ui.notify(`Yanked ${text.length} chars to ${dest} (Ctrl+Space p to paste)`, "info");
  };

  const openVimViewer = async (
    ctx: ExtensionContext,
    title: string,
    lines: readonly TranscriptLine[],
    startAtBottom = false,
  ): Promise<void> => {
    if (!ctx.hasUI) return;
    const outcome = await ctx.ui.custom(
      (tui, theme, _kb, done) =>
        new VimViewerComponent({ title, lines, startAtBottom, theme, tui, done }),
      { overlay: true },
    );
    if (!outcome || outcome.kind === "closed") return;
    if (outcome.kind === "yanked") {
      saveYank(ctx, outcome.text);
      return;
    }
    yankRegister = outcome.text;
    copyToClipboard(outcome.text);
    insertTextIntoEditor(ctx, formatQuoteForPrompt(outcome.text));
    ctx.ui.notify(`Quoted ${outcome.text.length} chars into prompt`, "info");
  };

  const openPicker = async (
    ctx: ExtensionContext,
    title: string,
    emptyMessage: string,
    items: readonly PickerItem[],
    allInsertText?: string,
  ): Promise<void> => {
    if (!ctx.hasUI) return;
    const outcome = await ctx.ui.custom(
      (tui, theme, _kb, done) =>
        new SessionPickerComponent({
          title,
          emptyMessage,
          items,
          allInsertText,
          theme,
          tui,
          done,
        }),
      { overlay: true },
    );
    if (!outcome || outcome.kind === "cancel") return;
    if (outcome.kind === "inspect") {
      const detailLines = plainTextToLines(outcome.item.detailContent);
      await openVimViewer(ctx, outcome.item.detailTitle, detailLines);
      return;
    }
    if (outcome.kind === "yank") {
      saveYank(ctx, outcome.text);
      return;
    }
    insertTextIntoEditor(ctx, outcome.text);
    ctx.ui.notify("Inserted selection into prompt", "info");
  };

  const openReadsPicker = async (ctx: ExtensionContext): Promise<void> => {
    const entries = ctx.sessionManager.getBranch();
    const rows = extractToolCalls(entries, ctx.cwd);
    const reads = extractReadFiles(rows, ctx.cwd);
    const rowById = new Map(rows.map((r) => [r.toolCallId, r]));

    const items: PickerItem[] = reads.map((rec) => {
      const row = rowById.get(rec.lastToolCallId);
      const badgeTone =
        rec.lastStatus.kind === "error"
          ? "error"
          : rec.lastStatus.kind === "pending"
            ? "warning"
            : "success";
      return {
        id: rec.path,
        primary: `${rec.path}${rec.lastRange}`,
        secondary: rec.directory,
        badge: `${rec.count}x read`,
        badgeTone,
        meta: rec.lastStatus.kind === "pending" ? "run" : rec.lastStatus.summary,
        detailTitle: `read ${rec.path}${rec.lastRange}`,
        detailContent: row?.rawOutput || "(no cached output)",
        insertText: rec.path,
      };
    });
    const readLines = reads.map((r) => `- ${r.path}`).join("\n");
    const allList =
      reads.length > 0 ? `Files read this session (${reads.length}):\n${readLines}\n\n` : undefined;
    await openPicker(
      ctx,
      "Files Read This Session (read tool)",
      "No files read yet.",
      items,
      allList,
    );
  };

  const openEditsPicker = async (ctx: ExtensionContext): Promise<void> => {
    const rows = extractToolCalls(ctx.sessionManager.getBranch(), ctx.cwd)
      .filter((r) => r.toolName === "edit" || r.toolName === "write")
      .reverse();
    const items = rows.map(toolRowToPickerItem);
    await openPicker(ctx, "Files Edited / Written", "No files edited or written yet.", items);
  };

  const openBashPicker = async (ctx: ExtensionContext): Promise<void> => {
    const rows = extractToolCalls(ctx.sessionManager.getBranch(), ctx.cwd)
      .filter((r) => r.toolName === "bash")
      .reverse();
    const items = rows.map(toolRowToPickerItem);
    await openPicker(ctx, "Bash Commands Run", "No bash commands run yet.", items);
  };

  const openToolsPicker = async (ctx: ExtensionContext): Promise<void> => {
    const rows = extractToolCalls(ctx.sessionManager.getBranch(), ctx.cwd).reverse();
    const items = rows.map(toolRowToPickerItem);
    await openPicker(ctx, "Recent Tool Calls", "No tool calls in this session yet.", items);
  };

  const openTranscript = async (ctx: ExtensionContext): Promise<void> => {
    const lines = buildTranscriptLines(ctx.sessionManager.getBranch(), ctx.cwd);
    await openVimViewer(ctx, "Transcript Vim Mode", lines, true);
  };

  const openLeaderMenu = async (ctx: ExtensionContext): Promise<void> => {
    if (!ctx.hasUI) return;
    const entries = ctx.sessionManager.getBranch();
    const rows = extractToolCalls(entries, ctx.cwd);
    const reads = extractReadFiles(rows, ctx.cwd);
    const editCount = rows.filter((r) => r.toolName === "edit" || r.toolName === "write").length;
    const bashCount = rows.filter((r) => r.toolName === "bash").length;

    const action = await ctx.ui.custom(
      (_tui, theme, _kb, done) =>
        new LeaderMenuComponent(
          {
            readCount: reads.length,
            editCount,
            bashCount,
            toolCount: rows.length,
            compactEnabled,
            registerChars: yankRegister.length,
          },
          theme,
          done,
        ),
      { overlay: true },
    );
    if (!action || action.kind === "cancel") return;

    switch (action.kind) {
      case "reads":
        await openReadsPicker(ctx);
        return;
      case "edits":
        await openEditsPicker(ctx);
        return;
      case "bash":
        await openBashPicker(ctx);
        return;
      case "tools":
        await openToolsPicker(ctx);
        return;
      case "last-tool": {
        const last = rows[rows.length - 1];
        if (!last) {
          ctx.ui.notify("No tool calls in this session yet", "warning");
          return;
        }
        const item = toolRowToPickerItem(last);
        await openVimViewer(ctx, item.detailTitle, plainTextToLines(item.detailContent));
        return;
      }
      case "transcript":
        await openTranscript(ctx);
        return;
      case "copy-assistant": {
        const lastText = extractLastAssistantText(entries);
        if (!lastText) {
          ctx.ui.notify("No assistant message to copy", "warning");
          return;
        }
        saveYank(ctx, lastText);
        return;
      }
      case "paste-register":
        if (!yankRegister) {
          ctx.ui.notify("Yank register is empty", "warning");
          return;
        }
        insertTextIntoEditor(ctx, formatQuoteForPrompt(yankRegister));
        ctx.ui.notify(`Pasted ${yankRegister.length} chars into prompt`, "info");
        return;
      case "toggle-compact":
        compactEnabled = !compactEnabled;
        ctx.ui.notify(`Compact tool table: ${compactEnabled ? "ON" : "OFF"}`, "info");
        return;
    }
  };

  pi.on("session_start", (_event, ctx) => {
    activeCtx = ctx;
    needHeader = true;
    headerIds.clear();
    seenIds.clear();
    if (!ctx.hasUI) return;
    installCleanStatus(ctx);
    installFloatingEditor(ctx, readFloatingMeta, () => floatingPromptEnabled);
    ctx.ui.setStatus("compact-tui", ctx.ui.theme.fg("dim", "HUD:Ctrl+Space"));
  });

  pi.on("model_select", (_event, ctx) => {
    activeCtx = ctx;
  });

  pi.on("agent_start", () => {
    needHeader = true;
  });

  pi.on("agent_end", () => {
    needHeader = true;
  });

  pi.registerShortcut("ctrl+space", {
    description: "Open <leader> Session HUD menu",
    handler: openLeaderMenu,
  });

  pi.registerShortcut("alt+;", {
    description: "Open <leader> Session HUD menu (alt)",
    handler: openLeaderMenu,
  });

  pi.registerShortcut("ctrl+/", {
    description: "Open Transcript Vim Mode (visual select & yank)",
    handler: openTranscript,
  });

  pi.registerCommand("leader", {
    description: "Open <leader> Session HUD menu",
    handler: async (_args, ctx) => openLeaderMenu(ctx),
  });

  pi.registerCommand("reads", {
    description: "List all files read by the read tool this session",
    handler: async (_args, ctx) => openReadsPicker(ctx),
  });

  pi.registerCommand("tools", {
    description: "Browse and inspect tool calls from this session",
    handler: async (_args, ctx) => openToolsPicker(ctx),
  });

  pi.registerCommand("transcript", {
    description: "Open conversation transcript with Vim motions and visual yank",
    handler: async (_args, ctx) => openTranscript(ctx),
  });

  pi.registerCommand("compact-tools", {
    description: "Toggle compact tool-call table rendering",
    handler: async (_args, ctx) => {
      compactEnabled = !compactEnabled;
      ctx.ui.notify(`Compact tool table: ${compactEnabled ? "ON" : "OFF"}`, "info");
    },
  });

  pi.registerCommand("floating-prompt", {
    description: "Toggle Grok-style rounded floating prompt box",
    handler: async (_args, ctx) => {
      floatingPromptEnabled = !floatingPromptEnabled;
      ctx.ui.notify(`Floating prompt box: ${floatingPromptEnabled ? "ON" : "OFF"}`, "info");
    },
  });
}

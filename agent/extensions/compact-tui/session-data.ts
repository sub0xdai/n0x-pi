import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ReadFileRecord, ToolRow, ToolStatus, TranscriptLine } from "./types.ts";

const HOME_DIR = homedir();

export function shortenPath(rawPath: string, cwd: string): string {
  if (!rawPath) return ".";
  const resolved = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
  const rel = relative(cwd, resolved);
  if (rel === "") return ".";
  if (!rel.startsWith("..") && !isAbsolute(rel)) {
    return rel;
  }
  if (resolved === HOME_DIR) return "~";
  if (resolved.startsWith(`${HOME_DIR}/`)) {
    return `~${resolved.slice(HOME_DIR.length)}`;
  }
  return resolved;
}

export function formatDurationMs(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) {
    return "-";
  }
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;
  const mins = Math.floor(durationMs / 60_000);
  const secs = Math.round((durationMs % 60_000) / 1000);
  return `${mins}m${secs}s`;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function firstString(args: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return "";
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function formatReadRange(args: Record<string, unknown>): string {
  const offset = typeof args.offset === "number" ? args.offset : undefined;
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  if (offset !== undefined && limit !== undefined) {
    return `:${offset}-${offset + limit - 1}`;
  }
  if (offset !== undefined) return `:${offset}+`;
  if (limit !== undefined) return `:1-${limit}`;
  return "";
}

function formatDirLabel(shortDir: string): string {
  if (!shortDir || shortDir === ".") return "";
  return shortDir.endsWith("/") ? shortDir : `${shortDir}/`;
}

export function extractTargetAndDir(
  toolName: string,
  rawArgs: unknown,
  cwd: string,
): { target: string; directory: string } {
  const args = asRecord(rawArgs);

  if (toolName === "read" || toolName === "edit" || toolName === "write") {
    const rawPath = firstString(args, ["path", "file", "filePath"]);
    if (!rawPath) return { target: "...", directory: "" };
    const abs = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
    const dir = formatDirLabel(shortenPath(dirname(abs), cwd));
    return { target: basename(abs), directory: dir };
  }

  if (toolName === "bash") {
    const cmd = collapseWhitespace(firstString(args, ["command", "cmd"]));
    const cdMatch = cmd.match(/^cd\s+([^\s;&|]+)\s*&&\s*(.+)$/);
    if (cdMatch) {
      const dir = formatDirLabel(shortenPath(cdMatch[1]!, cwd));
      return { target: cdMatch[2]!, directory: dir };
    }
    return { target: cmd || "...", directory: "" };
  }

  if (toolName === "grep" || toolName === "ffgrep") {
    const pat = firstString(args, ["pattern", "query"]);
    const rawPath = firstString(args, ["path", "dir"]);
    const dir = rawPath ? formatDirLabel(shortenPath(rawPath, cwd)) : "";
    return { target: pat ? `/${pat}/` : "...", directory: dir };
  }

  if (toolName === "find" || toolName === "fffind" || toolName === "ls") {
    const pat = firstString(args, ["pattern", "query", "path"]);
    const rawPath = firstString(args, ["path", "dir"]);
    const dir = rawPath ? formatDirLabel(shortenPath(rawPath, cwd)) : "";
    return { target: pat || ".", directory: dir };
  }

  const generic = firstString(args, ["query", "url", "path", "command", "name", "target"]);
  if (generic) {
    return { target: collapseWhitespace(generic), directory: "" };
  }
  const firstVal = Object.values(args).find((v) => typeof v === "string" && v.trim().length > 0);
  return {
    target: typeof firstVal === "string" ? collapseWhitespace(firstVal) : toolName,
    directory: "",
  };
}

export function summarizeToolResult(
  _toolName: string,
  rawOutput: string,
  isError: boolean,
  _details?: unknown,
): ToolStatus {
  if (isError) {
    const exitMatch = rawOutput.match(/exit code[:\s]+(\d+)/i);
    if (exitMatch) return { kind: "error", summary: `exit ${exitMatch[1]}` };
    return { kind: "error", summary: "error" };
  }
  return { kind: "done", summary: "done" };
}

export function extractContentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") {
      parts.push(item.text);
    } else if (item.type === "image") {
      parts.push("[image]");
    }
  }
  return parts.join("\n");
}

export function extractToolCalls(entries: readonly SessionEntry[], cwd: string): ToolRow[] {
  if (!Array.isArray(entries)) {
    throw new Error("extractToolCalls: entries must be an array");
  }
  if (typeof cwd !== "string" || cwd.length === 0) {
    throw new Error("extractToolCalls: cwd must be a non-empty string");
  }

  const rows: ToolRow[] = [];
  const byId = new Map<string, ToolRow>();

  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const msg = entry.message as Record<string, unknown>;
    const role = msg.role;
    const tsMs = typeof msg.timestamp === "number" ? msg.timestamp : Date.parse(entry.timestamp);

    if (role === "assistant" && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as Record<string, unknown>;
        if (item.type !== "toolCall" || typeof item.id !== "string") continue;
        const toolName = typeof item.name === "string" ? item.name : "tool";
        const rawArgs = asRecord(item.arguments);
        const { target, directory } = extractTargetAndDir(toolName, rawArgs, cwd);
        const row: ToolRow = {
          toolCallId: item.id,
          toolName,
          target,
          directory,
          status: { kind: "pending" },
          durationMs: undefined,
          rawArgs,
          rawOutput: "",
          timestampMs: Number.isFinite(tsMs) ? tsMs : 0,
        };
        rows.push(row);
        byId.set(item.id, row);
      }
      continue;
    }

    if (role === "toolResult" && typeof msg.toolCallId === "string") {
      const existing = byId.get(msg.toolCallId);
      if (!existing) continue;
      const rawOutput = extractContentText(msg.content);
      const isError = msg.isError === true;
      const explicitDuration = typeof msg.durationMs === "number" ? msg.durationMs : undefined;
      const computedDuration =
        explicitDuration !== undefined
          ? explicitDuration
          : Number.isFinite(tsMs) && existing.timestampMs > 0 && tsMs >= existing.timestampMs
            ? tsMs - existing.timestampMs
            : undefined;
      existing.rawOutput = rawOutput;
      existing.durationMs = computedDuration;
      existing.status = summarizeToolResult(existing.toolName, rawOutput, isError, msg.details);
    }
  }

  return rows;
}

export function extractReadFiles(rows: readonly ToolRow[], cwd: string): ReadFileRecord[] {
  const byPath = new Map<string, ReadFileRecord>();
  for (const row of rows) {
    if (row.toolName !== "read") continue;
    const rawPath = firstString(row.rawArgs, ["path", "file", "filePath"]);
    if (!rawPath) continue;
    const short = shortenPath(rawPath, cwd);
    const abs = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
    const dir = shortenPath(dirname(abs), cwd);
    const range = formatReadRange(row.rawArgs);
    const prev = byPath.get(short);
    if (prev) {
      prev.count += 1;
      prev.lastRange = range || prev.lastRange;
      prev.lastToolCallId = row.toolCallId;
      prev.lastStatus = row.status;
    } else {
      byPath.set(short, {
        path: short,
        directory: dir,
        count: 1,
        lastRange: range,
        lastToolCallId: row.toolCallId,
        lastStatus: row.status,
      });
    }
  }
  return Array.from(byPath.values());
}

export function extractLastAssistantText(entries: readonly SessionEntry[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.type !== "message") continue;
    const msg = entry.message as Record<string, unknown>;
    if (msg.role !== "assistant") continue;
    const text = extractContentText(msg.content).trim();
    if (text.length > 0) return text;
  }
  return undefined;
}

export function buildTranscriptLines(
  entries: readonly SessionEntry[],
  cwd: string,
): TranscriptLine[] {
  if (!Array.isArray(entries)) {
    throw new Error("buildTranscriptLines: entries must be an array");
  }
  if (typeof cwd !== "string" || cwd.length === 0) {
    throw new Error("buildTranscriptLines: cwd must be a non-empty string");
  }

  const lines: TranscriptLine[] = [];
  const toolRows = extractToolCalls(entries, cwd);
  const toolById = new Map<string, ToolRow>();
  for (const row of toolRows) toolById.set(row.toolCallId, row);

  let blockIndex = 0;

  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const msg = entry.message as Record<string, unknown>;
    const role = msg.role;

    if (role === "user") {
      const text = extractContentText(msg.content).trim();
      if (!text) continue;
      lines.push({ text: "── YOU ──", role: "user", blockIndex });
      for (const raw of text.split("\n")) {
        lines.push({ text: raw, role: "user", blockIndex });
      }
      lines.push({ text: "", role: "system", blockIndex });
      blockIndex++;
      continue;
    }

    if (role === "assistant" && Array.isArray(msg.content)) {
      const textParts: string[] = [];
      const callIds: string[] = [];
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as Record<string, unknown>;
        if (item.type === "text" && typeof item.text === "string" && item.text.trim()) {
          textParts.push(item.text.trim());
        } else if (item.type === "toolCall" && typeof item.id === "string") {
          callIds.push(item.id);
        }
      }
      if (textParts.length > 0) {
        lines.push({ text: "── ASSISTANT ──", role: "assistant", blockIndex });
        for (const raw of textParts.join("\n").split("\n")) {
          lines.push({ text: raw, role: "assistant", blockIndex });
        }
        lines.push({ text: "", role: "system", blockIndex });
        blockIndex++;
      }
      for (const id of callIds) {
        const row = toolById.get(id);
        if (!row) continue;
        const statusText =
          row.status.kind === "pending"
            ? "pending"
            : row.status.kind === "error"
              ? `ERR ${row.status.summary}`
              : row.status.summary;
        const dur = formatDurationMs(row.durationMs);
        const header =
          `[${row.toolName}] ${row.target} (${row.directory}) -> ${statusText} (${dur})`;
        lines.push({ text: header, role: "tool", blockIndex });
        blockIndex++;
      }
    }
  }

  if (lines.length === 0) {
    lines.push({ text: "(empty session transcript)", role: "system", blockIndex: 0 });
  }
  return lines;
}

export function formatQuoteForPrompt(rawText: string): string {
  const cleaned = rawText.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return "";
  const quoted = cleaned
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
  return `${quoted}\n\n`;
}

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const INSTALL_DIR = "/home/m0xu/.pi/agent/install";
const PI_VERSION = readFileSync(`${INSTALL_DIR}/current-version`, "utf8").trim();
const PI_BASE = `${INSTALL_DIR}/releases/${PI_VERSION}/node_modules/@earendil-works`;
const PI_MOD = `${PI_BASE}/pi-tui/dist/index.js`;

const theme = {
  fg: (_color, text) => text,
  bg: (_color, text) => text,
  bold: (text) => text,
};

const {
  extractToolCalls,
  extractReadFiles,
  extractLastAssistantText,
  buildTranscriptLines,
  formatQuoteForPrompt,
  formatDurationMs,
} = await import("./compact-tui/session-data.ts");

const cwd = "/home/m0xu/project";
const entries = [
  {
    type: "message",
    id: "e1",
    parentId: null,
    timestamp: "2026-11-29T00:00:00.000Z",
    message: {
      role: "user",
      content: [{ type: "text", text: "Check package.json and run tests" }],
    },
  },
  {
    type: "message",
    id: "e2",
    parentId: "e1",
    timestamp: "2026-11-29T00:00:01.000Z",
    message: {
      role: "assistant",
      timestamp: 1000,
      content: [
        { type: "text", text: "Reading package.json now." },
        {
          type: "toolCall",
          id: "tc1",
          name: "read",
          arguments: { path: "/home/m0xu/project/src/app.ts", offset: 1, limit: 40 },
        },
        {
          type: "toolCall",
          id: "tc2",
          name: "bash",
          arguments: { command: "cd src && npm test" },
        },
        {
          type: "toolCall",
          id: "tc3",
          name: "read",
          arguments: { path: "/home/m0xu/project/src/app.ts", offset: 41, limit: 20 },
        },
      ],
    },
  },
  {
    type: "message",
    id: "e3",
    parentId: "e2",
    timestamp: "2026-11-29T00:00:01.045Z",
    message: {
      role: "toolResult",
      toolCallId: "tc1",
      timestamp: 1045,
      isError: false,
      content: [{ type: "text", text: "line1\nline2\nline3" }],
    },
  },
  {
    type: "message",
    id: "e4",
    parentId: "e3",
    timestamp: "2026-11-29T00:00:02.200Z",
    message: {
      role: "toolResult",
      toolCallId: "tc2",
      timestamp: 2200,
      isError: true,
      content: [{ type: "text", text: "FAIL exit code: 1" }],
    },
  },
  {
    type: "message",
    id: "e5",
    parentId: "e4",
    timestamp: "2026-11-29T00:00:02.210Z",
    message: {
      role: "toolResult",
      toolCallId: "tc3",
      timestamp: 2210,
      isError: false,
      content: [{ type: "text", text: "line41\nline42" }],
    },
  },
];

const rows = extractToolCalls(entries, cwd);
assert.equal(rows.length, 3);
assert.equal(rows[0].toolName, "read");
assert.equal(rows[0].target, "app.ts");
assert.equal(rows[0].directory, "src/");
assert.deepEqual(rows[0].status, { kind: "done", summary: "done" });
assert.equal(rows[0].durationMs, 45);

assert.equal(rows[1].toolName, "bash");
assert.equal(rows[1].target, "npm test");
assert.equal(rows[1].directory, "src/");
assert.deepEqual(rows[1].status, { kind: "error", summary: "exit 1" });
assert.equal(rows[1].durationMs, 1200);
assert.equal(formatDurationMs(rows[1].durationMs), "1.2s");

const reads = extractReadFiles(rows, cwd);
assert.equal(reads.length, 1);
assert.equal(reads[0].path, "src/app.ts");
assert.equal(reads[0].count, 2);
assert.equal(reads[0].lastRange, ":41-60");

assert.equal(extractLastAssistantText(entries), "Reading package.json now.");

const transcript = buildTranscriptLines(entries, cwd);
assert.ok(transcript.some((l) => l.text.includes("Check package.json")));
assert.ok(transcript.some((l) => l.text.includes("[read] app.ts")));

assert.equal(formatQuoteForPrompt("alpha\nbeta"), "> alpha\n> beta\n\n");

const piTui = await import(pathToFileURL(PI_MOD).href);
assert.ok(typeof piTui.visibleWidth === "function");

const jitiReq = createRequire(`${PI_BASE}/pi-coding-agent/package.json`);
const { createJiti } = jitiReq("jiti");
const jiti = createJiti(import.meta.url, {
  alias: {
    "@earendil-works/pi-tui": PI_MOD,
    "@earendil-works/pi-coding-agent": `${PI_BASE}/pi-coding-agent/dist/index.js`,
  },
});

const { renderCompactHeaderLine, renderCompactRowLine } = await jiti.import(
  "./compact-tui/tool-renderer.ts",
);
const header = renderCompactHeaderLine(90, 1, theme);
assert.ok(header.includes("Tool"));
assert.ok(header.includes("Command or file"));
assert.ok(header.includes("Directory"));
assert.ok(header.includes("Result"));
assert.ok(header.includes("Time"));
assert.ok(!header.includes("│"));

const rendered = renderCompactRowLine(
  {
    toolCallId: "tc1",
    toolName: "read",
    args: { path: "/home/m0xu/project/src/app.ts" },
    cwd,
    outputPad: 1,
    isPartial: false,
    isError: false,
    expanded: false,
    durationMs: 14,
    result: { content: [{ type: "text", text: "a\nb\nc" }], details: undefined },
  },
  90,
  theme,
);
assert.ok(rendered.includes("read"));
assert.ok(rendered.includes("app.ts"));
assert.ok(rendered.includes("src/"));
assert.ok(rendered.includes("done"));
assert.ok(rendered.includes("14ms"));
assert.ok(!rendered.includes("│"));
assert.ok(piTui.visibleWidth(rendered) <= 90);

const { VimViewerComponent } = await jiti.import("./compact-tui/vim-viewer.ts");
let viewerOutcome = null;
const viewer = new VimViewerComponent({
  title: "Test",
  lines: [
    { text: "hello world foo", role: "assistant", blockIndex: 0 },
    { text: "second line bar", role: "assistant", blockIndex: 0 },
    { text: "third line baz", role: "assistant", blockIndex: 0 },
  ],
  theme,
  tui: { terminal: { rows: 24, columns: 80 } },
  done: (o) => {
    viewerOutcome = o;
  },
});

viewer.handleInput("w");
viewer.handleInput("v");
viewer.handleInput("e");
viewer.handleInput("y");
assert.deepEqual(viewerOutcome, { kind: "yanked", text: "world" });

viewerOutcome = null;
const viewer2 = new VimViewerComponent({
  title: "Test",
  lines: [
    { text: "line one", role: "assistant", blockIndex: 0 },
    { text: "line two", role: "assistant", blockIndex: 0 },
    { text: "line three", role: "assistant", blockIndex: 0 },
  ],
  theme,
  tui: { terminal: { rows: 24, columns: 80 } },
  done: (o) => {
    viewerOutcome = o;
  },
});
viewer2.handleInput("V");
viewer2.handleInput("j");
viewer2.handleInput("p");
assert.deepEqual(viewerOutcome, { kind: "insert", text: "line one\nline two" });

const { LeaderMenuComponent } = await jiti.import("./compact-tui/overlays.ts");
let leaderOutcome = null;
const menu = new LeaderMenuComponent(
  {
    readCount: 2,
    editCount: 1,
    bashCount: 3,
    toolCount: 6,
    compactEnabled: true,
    registerChars: 0,
  },
  theme,
  (a) => {
    leaderOutcome = a;
  },
);
menu.handleInput("r");
assert.deepEqual(leaderOutcome, { kind: "reads" });

const { frameEditorLines, installCleanStatus, installFloatingEditor, stripStatusEmojis } =
  await jiti.import("./compact-tui/floating-editor.ts");
const frameStyles = {
  border: (s) => s,
  prompt: (s) => s,
  meta: (s) => s,
  mode: (s) => s,
};
const framed = frameEditorLines(
  ["──────────", "hello world", "──── INSERT "],
  60,
  frameStyles,
  "-INSERT",
  { modelLabel: "deepseek-flash", thinkingLabel: "high" },
  1,
);
assert.equal(framed.length, 3);
assert.ok(framed[0].startsWith(" ╭"));
assert.ok(framed[0].endsWith("╮ "));
assert.ok(framed[1].includes("❯ hello world"));
assert.ok(framed[2].includes("deepseek-flash (high)"));
assert.ok(framed[2].includes("-INSERT"));
for (const line of framed) {
  assert.equal(piTui.visibleWidth(line), 60);
}

let activeFactory = undefined;
const fakeUi = {
  theme,
  getEditorComponent: () => activeFactory,
  setEditorComponent: (fn) => {
    activeFactory = fn;
  },
};
installFloatingEditor(
  { hasUI: true, ui: fakeUi },
  () => ({ modelLabel: "deepseek-v4-pro", thinkingLabel: "medium" }),
  () => true,
);
fakeUi.setEditorComponent(() => ({
  mode: "normal",
  paddingX: 1,
  renderedVisibleLineCount: 1,
  render: (w) => ["─".repeat(w), "vim text", "─".repeat(w)],
}));
const wrappedVim = activeFactory({}, { borderColor: (s) => s, selectList: {} }, {});
const vimRendered = wrappedVim.render(64);
assert.ok(vimRendered[0].includes("╭"));
assert.ok(vimRendered[1].includes("❯ vim text"));
assert.ok(vimRendered[2].includes("deepseek-v4-pro (medium)"));
assert.ok(vimRendered[2].includes("-NORMAL"));
assert.equal(wrappedVim.mode, "normal");

assert.equal(
  stripStatusEmojis("○ 🐴 \x1b[90mponytail: \x1b[0m\x1b[37m⚡ FULL\x1b[0m"),
  "○ \x1b[90mponytail:\x1b[0m\x1b[37mFULL\x1b[0m".replace(":\x1b[0m", ": \x1b[0m"),
);
assert.equal(
  stripStatusEmojis("\x1b[34m🔒 Sandbox: 11 domains, 5 write paths\x1b[0m"),
  "\x1b[34mSandbox: 11 domains, 5 write paths\x1b[0m",
);
assert.equal(stripStatusEmojis("\x1b[32mfoo\x1b[0m bar"), "\x1b[32mfoo\x1b[0m bar");
const capturedStatuses = new Map();
const statusUi = {
  setStatus: (k, v) => capturedStatuses.set(k, v),
};
installCleanStatus({ hasUI: true, ui: statusUi });
statusUi.setStatus("sandbox", "🔒 Sandbox: 11 domains");
assert.equal(capturedStatuses.get("sandbox"), "Sandbox: 11 domains");

const compactTuiMod = await jiti.import("./compact-tui/index.ts");
const registered = { renderers: 0, shortcuts: [], commands: [] };
compactTuiMod.default({
  registerToolRenderer: () => {
    registered.renderers += 1;
  },
  registerShortcut: (key) => registered.shortcuts.push(key),
  registerCommand: (name) => registered.commands.push(name),
  on: () => () => {},
});
assert.equal(registered.renderers, 1);
assert.deepEqual(registered.shortcuts, ["ctrl+space", "alt+;", "ctrl+/"]);
assert.deepEqual(registered.commands, [
  "leader",
  "reads",
  "tools",
  "transcript",
  "compact-tools",
  "floating-prompt",
]);

console.log("compact-tui.check.mjs: ALL CHECKS PASSED");

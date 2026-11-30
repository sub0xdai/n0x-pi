import { spawnSync } from "node:child_process";

const OSC52_MAX_BYTES = 100_000;

export function copyToClipboard(text: string): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  let copied = false;

  if (Buffer.byteLength(text, "utf8") <= OSC52_MAX_BYTES && process.stdout.isTTY) {
    try {
      const b64 = Buffer.from(text, "utf8").toString("base64");
      process.stdout.write(`\x1b]52;c;${b64}\x07`);
      copied = true;
    } catch {}
  }

  const candidates: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]],
    ["pbcopy", []],
  ];

  for (const [cmd, args] of candidates) {
    try {
      const res = spawnSync(cmd, args, {
        input: text,
        encoding: "utf8",
        timeout: 1500,
        stdio: ["pipe", "ignore", "ignore"],
      });
      if (res.status === 0) return true;
    } catch {}
  }
  return copied;
}

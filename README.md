# n0x-pi

My pi config.
The agent knows where everything lives, follows a coding standard, and checks its own output before showing it to me.
Looking to decrease bloat where possible.

- [Contract](agent/AGENTS.md) - directory layout, naming, the extension boundary test
- [Harness map](agent/harness-map.md) - every count in the tree, read off disk, with diagrams
- [TigerBeetle](agent/prompts/tigerbeetle.md) - the coding rules, always enforced
- [Ponytail](agent/git/github.com/DietrichGebert/ponytail/skills/ponytail/SKILL.md) - lazy-first, the smallest solution that works
- [Vox](agent/skills/vox/SKILL.md) - goal and acceptance first, then one verified unit at a time
- [jev-sieve](jev-sieve.md) - design record for the Jev context sieve, including its security review

## Shape

Three layers, applied in order.
Ponytail is the default posture.
Vox drives a specified feature from spec to verified checkpoints.
TigerBeetle is the floor under both: no comments, typed errors, assertion density at every trust boundary.

Only these 7 local extensions hook the harness event loop (on pi 1.12.0, alongside 9 packages): `atuin`, `compact-tui`, `herdr-agent-state`, `jev-sieve`, `notifications`, `state-guard`, `tmux-manager`.
Anything that could be a bash script is a bash script.
The boundary test and the per-extension index are in the [extension contract](agent/extensions/AGENTS.md).

The workflows live in [skills](agent/skills/AGENTS.md) (26 first-party in `agent/skills/`, 17 third-party in `~/.agents/skills/`, 7 ponytail) and [prompts](agent/prompts/AGENTS.md) (6 templates).
The typed ground truth they read is in [primitives](agent/primitives/AGENTS.md) (6 files), visual palettes live in [themes](agent/themes/AGENTS.md) (2 user themes; `system` is active), and mechanical helpers live in `agent/scripts/` (4 scripts).
Each index is the only copy of its list.

## Guardrails (always on)

- **state-guard** derives DISCOVER / MUTATE / VERIFY from tool events instead of trusting the model to declare state.
  It blocks an edit to a file the session never read.
  It does not settle a runtime-surface change on a test or lint run: the turn needs a run artifact.
- **The gate** runs `__check.sh` after every edit and write, and appends its violations to the tool result.
  Line width, banned tokens, comments, markdown fences, invalid JSON.
  A failing gate is a block, not a warning.
- **TigerBeetle** enforces assertion density, typed errors, and zero tech debt.
- **No comments (TB-17)** - no explanation, banner, docblock, or commented-out code.
  Only `@waiver`, `@anchor`/`@tags`, and `ponytail:` survive, because a tool reads them.
- **The receipt** - every code block ends with a `[VERIFIED]` line, and a missing receipt means the agent skipped the gate.
- **The PII hook** - `.githooks/pre-commit` runs a Presidio scan over staged source files and aborts the commit on a finding.
  It prints `file:line` and a masked match; it never rewrites a staged file.
  A false positive takes `@waiver PII: <reason>` on that line.
  It runs only where `git config core.hooksPath` returns `.githooks`.
- **Vendored code** - a `VENDOR` file with an `Upstream:` line exempts that tree from the gate, the guard, and the PII hook.
  Local patches are recorded in the `VENDOR` file and re-applied after a refresh.

## Verify

```bash
bash agent/scripts/__check.test.sh            # the gate's own tests (37)
node agent/extensions/state-guard.check.mjs   # state-guard assertions
node agent/extensions/compact-tui.check.mjs   # compact-tui assertions
bash .githooks/pre-commit                     # the PII scan, without committing
```

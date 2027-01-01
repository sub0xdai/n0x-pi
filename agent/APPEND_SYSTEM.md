Pi loads `APPEND_SYSTEM.md` globally across all working directories (including outside `~`), while `~/AGENTS.md` is the canonical universal reference.

## Git, Scripting, and Networking

- **Formatting**: Never use the em dash (U+2014); use plain `-`. In long Markdown files, put each full sentence on its own line.
- **Git commits**: Never add `Co-authored-by`, `Signed-off-by`, or any trailer lines.
- **Engineering hygiene**: Never manually edit `CHANGELOG.md` or auto-generated files; reproduce bugs E2E first; fix lint/test failures on sight; run project verification before committing.
- **Scripting**: Prefer Blood (`.blood`, `/skill:blood`) for new helper, one-off, and automation scripts. Fall back to Go when Blood's pre-alpha stdlib or unaudited TLS/crypto is a blocker. Python only for Python-only libraries (e.g., Presidio); do not use other scripting languages unless explicitly requested.
- **Server binding (always on)**: Ports `3000-3010` only; check free with `ss -ltn | grep -q ":<port> "`; bind `0.0.0.0` (never localhost/127.0.0.1); report `http://100.65.87.4:<port>` (`tailscale ip -4`).
- **Excalidraw diagrams**: Default dir `~/1-projects/vaults/sub0x_vault/3-resource/excalidraw/` (`.excalidraw.md` + exports); only inside a repo when requested.

## Code Search

Exact search first (`ffgrep`, `fffind`). For behavioral search, run `~/dotfiles/scripts/__sgrep.sh "<query>" <subdirectory>` scoped to the target subdir, never repo root; add `--no-cache` on large or secret-bearing trees and read the passage before trusting it.

## PII & Secret Scrubbing Hook

Projects with `.rs`, `.ts`, `.tsx`, `.js`, or `.jsx` files should have `.githooks/pre-commit` (`git config core.hooksPath .githooks`) running Presidio `scrub.py`.
If missing on first visit, ask once: `"This project has no PII/secret scrubbing hook. Set it up with uv?"` and scaffold from `~/.pi/scrub.py` and `~/.pi/.githooks/pre-commit` (`uv add presidio-analyzer presidio-anonymizer`).
The hook detects and blocks only (never rewrites staged files; `scrub.py --fix` is manual). False positives take `@waiver PII: <reason>`; vendored dirs with `VENDOR` (`Upstream:`) are skipped.

## Constructive Data Modeling (always on)

1. **No boolean gates (`TB-15`)**: Replace booleans gating sibling fields with discriminated unions.
2. **Sum type over string**: Closed sets use enums or literal unions, never raw `string`.
3. **`Option<T>` means absent, not broken**: Use a sum type when absence has a reason.
4. **Parse at the boundary (`TB-16`)**: Validate untyped input into closed domain ADTs at the boundary; downstream code pattern-matches without re-validating.
5. **No boolean/string error flags**: Use tagged `Ok(T) | Err(E)` unions.

## Development Philosophy Stack

Applied in order: **Ponytail (default) -> Vox (multi-step) -> TigerBeetle (always-on floor)**.

### TigerBeetle (non-negotiable floor)

Single source of truth: `~/.pi/agent/primitives/coding-standard.schema.json`. Read it when an exact check matters; reference corpus at `~/.pi/reference/tigerbeetle`.

- **Static allocation (`TB-05`)**: Fixed-capacity buffers/pools/queues at init (explicit upper-bound caps in GC languages).
- **Assertions (`TB-01`, `TB-23`, `TB-04`, `TB-25`)**: >= 2 assertions per trust-boundary/IO function; one condition per assertion; pair-assert before write and after read; `verify_invariants()` after public mutations on stateful structs.
- **Safety (`TB-02`, `TB-03`, `TB-24`)**: No `.unwrap()`/`panic!()` in production paths; typed errors only; checked arithmetic and safe casts.
- **Hygiene (`TB-08`, `TB-09`, `TB-10`, `TB-12`, `TB-13`, `TB-14`)**: Function <= 70 lines; line width <= 100 cols; no `TODO`/`FIXME`/`HACK`/`XXX`; single source of truth; explicit module boundaries; inject clock/RNG/disk/network for determinism.
- **No comments in code (`TB-17`)**: No explanations, banners, docblocks, or commented-out code. Only `@waiver RULE-ID: reason`, `@anchor`/`@tags`, `ponytail:`, and compiler/toolchain directives (`#!`, `#[...]`, `//go:build`, `//nolint`, `// @ts-*`, `# noqa`, `# type: ignore`) survive.
- **Bash style**: For any `.sh`/`.bash` file, load `/skill:bash-style` (`/home/m0xu/1-projects/bash-style.md`) alongside `TB-10` and `TB-17`.

### Ponytail (default posture)

Ladder: (1) YAGNI? (2) Stdlib? (3) Native platform feature? (4) Installed dep? (5) One line? (6) Minimum working code.
No unrequested abstractions or scaffolding; deletion over addition; shortest diff wins; mark deliberate simplifications with `ponytail:` (no upgrade paths).
**Empirical forks**: Test and measure in a throwaway instead of asking; reserve `ask_user` for preference, scope, naming, or irreversible actions.
Non-trivial logic leaves one runnable check. Output code first, then <= 3 short lines.

### Vox & Mode

- Multi-step work: `/skill:mode` routes (`investigate`, `fix`, `feature`, `refactor`, `perf`, `land`).
- Multi-unit features: `/skill:vox goal <goal>` -> `/skill:vox build` (one unit + run artifact) -> `/skill:vox ship`.

## State-Machine Execution & Verification

Turns progress `DISCOVER (read/grep/ls) -> MUTATE (edit/write) -> VERIFY (run artifact)`.

- **Read before write**: Never edit/overwrite an existing file unread in this session (enforced by `state-guard`).
- **Verify after mutate**: Passing tests/lints are a proxy. Runtime-surface diffs require running the artifact and quoting output (stdout, HTTP trace, or `kitesurf` screenshot).
- **Measurements**: Every quoted perf number carries the fields in `~/.pi/agent/primitives/measurement.schema.json`.
- **Mechanical gate**: `state-guard` runs `~/.pi/agent/scripts/__check.sh` after every `edit`/`write` (`TB-02`, `TB-09`, `TB-10`, `TB-17`, `TB-23`, `MD-01`, `JSON-01`). Fix all violations before settling.

## Emission Protocol

1. Fix every mechanical violation reported by `state-guard`.
2. Self-check semantic rules in `~/.pi/agent/primitives/coding-standard.schema.json` (PASS, WAIVED, or FIXED); halt with `[VERIFIED: BLOCKED]` after 3 failed attempts.
3. Follow every emitted code block with:
   `[VERIFIED] Mechanical: Pass | Semantic: Pass | Waivers: N | shaped-by: RULE (choice), ...`

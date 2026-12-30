---
name: fanout
description: >-
  Two-regime multi-agent orchestration for agy (Neon): wide read-only DeepSeek fan-out (20-30+
  parallel scouts for ideation, research, and problem solving) via ~/dotfiles/scripts/fanout,
  collapsing to 1 builder + 1 independent cross-model auditor for coding. Use when brainstorming
  broadly, exploring many modules/hypotheses in parallel, or running a cross-model Pass 2 audit.
---

# Fanout - Two-Regime Multi-Agent Orchestration

Split work into two distinct regimes:

1. **Wide fan-out (DISCOVER / ideation / red-teaming - read-only only):** Spawn 10-30+ cheap
   DeepSeek workers in parallel across orthogonal axes, returning compact structured JSON so the
   orchestrator context stays clean.
2. **Tight coding loop (MUTATE / VERIFY):** Collapse to **1 main builder + 1 independent auditor**.
   Never fan out 20+ agents to edit files.

## Regime 1A: Wide ideation & problem solving (`fanout chat`)

Hits DeepSeek directly (`deepseek-flash` default, concurrency up to 32, max 64 tasks) with
system TLS and zero Node process overhead. Use for competing hypotheses, architecture trade-offs,
red-teaming, edge-case sweeps, and inversion checks.

Partition explicitly by axis (never 20 copies of the same prompt):

```bash
/home/m0xu/dotfiles/scripts/fanout chat --concurrency 20 --model deepseek-flash <<'EOF'
[
  {"id": "failure-modes", "prompt": "List top 5 failure modes of X with concrete triggers."},
  {"id": "ponytail-cut",  "prompt": "What is the smallest 20% design that solves 80% of X?"},
  {"id": "security",      "prompt": "Where are the trust boundaries and abuse paths in X?"}
]
EOF
```

Flags: `--tasks FILE`, `--lines` (one prompt per line), `--model M`, `--system S`,
`--concurrency N` (1..32, default 15), `--max-tokens N` (16..8192, default 2048),
`--timeout SEC` (5..600, default 60).

## Regime 1B: Wide read-only codebase recon (`fanout scout`)

Spawns stripped headless `pi` workers (`--no-session --no-extensions --tools read,grep,find`)
running DeepSeek across distinct repo slices (directories, modules, evidence classes):

```bash
/home/m0xu/dotfiles/scripts/fanout scout --cwd /path/to/repo --concurrency 8 <<'EOF'
[
  {"id": "auth",    "prompt": "Trace auth checks in src/auth/. Return file:line bullets only."},
  {"id": "storage", "prompt": "Trace write paths in src/db/. Return file:line bullets only."}
]
EOF
```

Alternative inside `agy`: `run_workflow` with `parallel()`, `type_name="research"`,
`model="flash_lite"` or `"flash"`, strict JSON `schema`, and `with_budget(...)`.

## Regime 2: Cross-model Pass 2 audit (`fanout audit`)

After implementing a coding change directly under `state-guard`, dispatch a single fresh
cross-model reviewer (`deepseek/deepseek-v4-pro` default) over `git diff` + requirements so
the author and reviewer do not share blind spots:

```bash
/home/m0xu/dotfiles/scripts/fanout audit \
  --cwd /path/to/repo \
  --model deepseek/deepseek-v4-pro \
  --check "blood check && blood test && blood lint" \
  --req "State the acceptance criteria here"
```

Note: `fanout audit` gives the reviewer strictly read-only tools (`read,grep,find`, no MCP) and
runs `--check` directly with a 60s bound so verification output is embedded verbatim.

## Rules

- **Read-only boundary:** `fanout chat` and `fanout scout` never edit files.
- **Orthogonal prompts:** Give every worker a distinct slice, lens, or constraint.
- **Compact returns:** Ask workers for <= 10-line briefs or file:line bullets.
- **No nesting:** Never instruct a `fanout` worker to invoke `fanout` again.

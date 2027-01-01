---
name: bash-style
description: YSAP Bash style guide (Dave Eddy). Use when reading, writing, editing, or reviewing any .sh or .bash script or bash command snippet.
---

# Bash Style Guide (YSAP)

Canonical source: `/home/m0xu/1-projects/bash-style.md` (Dave Eddy / YSAP). Read it when an example or rationale is needed.

Apply the TigerBeetle mechanical floor alongside this guide: `TB-10` (no `TODO`/`FIXME`/`HACK`/`XXX`) and `TB-17` (no comments in code, except shebangs and allowed tool directives) still run via `__check.sh`. For line width, this guide is stricter (`<= 80` columns vs `TB-09`'s `<= 100`).

## Rules

| Area | Rule |
|---|---|
| Shebang | `#!/usr/bin/env bash` unless targeting a fixed restricted path such as `/bin/bash`. |
| Indentation | Tabs. |
| Line width | Maximum 80 columns. |
| Spacing | At most 1 blank line in a row (no more than 2 consecutive newlines). |
| Semicolons | Avoid except in control headers (`if ...; then`, `while ...; do`, `for ...; do`). |
| Block statements | Keep `then` on the `if` line and `do` on the `while`/`for` line. Do not use `cond && { ... }`. |
| Functions | Omit the `function` keyword (`foo() { ... }`). Declare all function-scoped variables with `local`. |
| Pipelines | One line if `<= 80` columns. When wrapping, end the prior line with `\` and indent each continuation line 4 spaces starting with `|` (or `|&`). |
| Conditionals | Use `[[ ... ]]`, never `[ ... ]` or `test`. |
| Arithmetic | Use `((...))` and `$((...))` for integer comparisons and math. Never use `let`. |
| Sequences | Use brace expansion `{1..5}` or C-style `for ((i = 0; i < n; i++)); do`, never `seq`. |
| Command substitution | Use `$(...)`, never backticks. |
| Parameter expansion | Prefer bash parameter expansion (`${0##*/}`, `${name//[0-9]/}`) over `basename`, `sed`, `awk`, or `echo` pipes. |
| Listing files | Glob directly (`for f in *; do`), never parse `ls`. |
| `__dirname` | Do not try to resolve the executing script's full path; rethink the design (see BashFAQ028). |
| Arrays | Use bash arrays `items=(a b c)` and `"${items[@]}"`, never space- or newline-delimited strings. |
| `read` builtin | Use `IFS=... read -r ...` (and `<<<` or redirection) to split fields and stream lines instead of forking external tools. |
| Line iteration | Use `while IFS=... read -r ...; do ... done < file`, never `for x in $(...)`. |
| External commands | Avoid GNU-specific flags in `awk`, `sed`, `grep`, etc. Prefer portable options or bash builtins. |
| No UUOC | Do not pipe `cat file | cmd`; pass `cmd file` or `cmd < file`. |
| Quoting | Single quotes for literal strings; double quotes when expanding variables or command substitutions. Quote every expansion that can word-split (`"$var"`, `"${arr[@]}"`). Do not substitute `${f}` for `"$f"`; use braces only for disambiguation or expansion ops. |
| Variables | Lowercase names for regular variables; uppercase only for constants or `export`ed env vars. Do not use `let` or `readonly`. Use `declare` only for associative arrays (`declare -A`). |
| Error checking | Check fallible commands explicitly (e.g., `cd /path || exit`). |
| `set -e` | Do not use `set -e` / `errexit`; handle errors explicitly. |
| `eval` | Never use `eval`. |

## Tooling

Basic style checker referenced by the guide: `https://github.com/bahamas10/style-check`.

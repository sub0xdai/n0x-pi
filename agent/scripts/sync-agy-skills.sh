#!/usr/bin/env bash
set -euo pipefail

MANIFEST="/home/m0xu/.pi/agent/skill-profiles.json"
OUTPUT="/home/m0xu/.gemini/config/skills.json"
HOME_PREFIX="/home/m0xu/"
TMP_FILE=""

assert_file() {
  local path="$1"
  if [[ ! -f "$path" ]]; then
    printf 'sync-agy-skills: missing file: %s\n' "$path" >&2
    exit 1
  fi
}

assert_abs_home_path() {
  local path="$1"
  if [[ "$path" != "${HOME_PREFIX}"* ]]; then
    printf 'sync-agy-skills: path outside %s: %s\n' "$HOME_PREFIX" "$path" >&2
    exit 1
  fi
  if [[ "$path" == *"~/"* ]]; then
    printf 'sync-agy-skills: tilde path forbidden: %s\n' "$path" >&2
    exit 1
  fi
}

main() {
  assert_file "$MANIFEST"
  command -v jq >/dev/null 2>&1 || {
    printf 'sync-agy-skills: jq is required\n' >&2
    exit 1
  }

  TMP_FILE="$(mktemp -p /tmp --suffix=.json)"
  trap 'rm -f "$TMP_FILE"' EXIT

  local src_pairs
  src_pairs="$(jq -r '.sources | to_entries[] | "\(.key)\t\(.value)"' "$MANIFEST")"
  while IFS=$'\t' read -r k p; do
    local resolved
    resolved="${p/#\~\//$HOME_PREFIX}"
    resolved="$(realpath -m "$resolved")"
    assert_abs_home_path "$resolved"
    if [[ ! -d "$resolved" ]]; then
      printf 'sync-agy-skills: missing source dir for %s: %s\n' "$k" "$resolved" >&2
      exit 1
    fi
  done <<< "$src_pairs"

  jq --arg home "$HOME_PREFIX" '
    def abs_path:
      if startswith("~/") then $home + .[2:] else . end;
    .sources as $sources |
    .skills as $skills |
    {
      entries: [
        ($sources | to_entries[]) as $src |
        (
          $skills
          | to_entries
          | map(
              select(
                .value.source == $src.key and
                (.value.role == "orchestrator" or .value.role == "both")
              )
              | .key
            )
          | sort
        ) as $selected |
        select(($selected | length) > 0) |
        {
          path: ($src.value | abs_path),
          include_only: $selected
        }
      ]
    }
  ' "$MANIFEST" > "$TMP_FILE"

  if grep -q '~/' "$TMP_FILE"; then
    printf 'sync-agy-skills: output contains tilde path\n' >&2
    exit 1
  fi

  jq -e '.entries | length > 0' "$TMP_FILE" >/dev/null

  mkdir -p "$(dirname "$OUTPUT")"
  mv "$TMP_FILE" "$OUTPUT"
  chmod 0644 "$OUTPUT"

  jq -e '.entries | length > 0' "$OUTPUT" >/dev/null
  if grep -q '~/' "$OUTPUT"; then
    printf 'sync-agy-skills: post-write check found tilde path\n' >&2
    exit 1
  fi

  local walk_bin="/home/m0xu/.gemini/config/plugins/n0x-harness/bin/walk-test"
  if [[ -x "$walk_bin" ]]; then
    "$walk_bin"
  fi
}

main "$@"

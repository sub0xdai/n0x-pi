#!/usr/bin/env bash

HOME_DIR="${HOME%/}"
HOME_PREFIX="${HOME_DIR}/"
MANIFEST="${HOME_DIR}/.pi/agent/skill-profiles.json"
OUTPUT="${HOME_DIR}/.gemini/config/skills.json"
PI_SETTINGS="${HOME_DIR}/.pi/agent/settings.json"
WALK_BIN="${HOME_DIR}/.gemini/config/plugins/n0x-harness/bin/walk-test"
PONYTAIL_PKG='git:github.com/DietrichGebert/ponytail'

tmp_agy=''
tmp_pi=''

cleanup() {
	if [[ -n "$tmp_agy" ]]; then
		rm -f "$tmp_agy"
	fi
	if [[ -n "$tmp_pi" ]]; then
		rm -f "$tmp_pi"
	fi
}

die() {
	printf 'sync-agy-skills: %s\n' "$1" >&2
	exit 1
}

assert_home() {
	if [[ -z "$HOME_DIR" ]]; then
		die 'HOME is empty'
	fi
	if [[ "$HOME_DIR" != /* ]]; then
		die "HOME must be absolute: $HOME_DIR"
	fi
}

assert_file() {
	local path="$1"
	if [[ -z "$path" ]]; then
		die 'empty file path'
	fi
	if [[ ! -f "$path" ]]; then
		die "missing file: $path"
	fi
}

assert_abs_home_path() {
	local path="$1"
	if [[ "$path" != "${HOME_PREFIX}"* ]]; then
		die "path outside ${HOME_PREFIX}: $path"
	fi
	if [[ "$path" == *'~/'* ]]; then
		die "tilde path forbidden: $path"
	fi
	if [[ "$path" == *'$HOME'* ]]; then
		die "unexpanded HOME forbidden: $path"
	fi
}

validate_sources() {
	local src_pairs
	local key
	local raw_path
	local resolved
	src_pairs=$(jq -r \
		'.sources | to_entries[] | "\(.key)\t\(.value)"' \
		"$MANIFEST") || die 'failed to read sources'
	if [[ -z "$src_pairs" ]]; then
		die 'manifest has no sources'
	fi
	while IFS=$'\t' read -r key raw_path; do
		resolved="${raw_path/#\~\//$HOME_PREFIX}"
		resolved="${resolved/#\$HOME\//$HOME_PREFIX}"
		resolved=$(realpath -m "$resolved") || \
			die "realpath failed for $key"
		assert_abs_home_path "$resolved"
		if [[ ! -d "$resolved" ]]; then
			die "missing source dir for ${key}: $resolved"
		fi
	done <<< "$src_pairs"
}

validate_agy_json() {
	local path="$1"
	if grep -qE '~/|\$HOME' "$path"; then
		die "unexpanded home path in $path"
	fi
	if ! jq -e '.entries | length > 0' "$path" >/dev/null; then
		die "empty entries in $path"
	fi
	if ! jq -e '.exclude | type == "array"' "$path" >/dev/null; then
		die "missing exclude array in $path"
	fi
}

sync_agy_skills() {
	local out_dir="${OUTPUT%/*}"
	mkdir -p "$out_dir" || die "mkdir failed: $out_dir"
	tmp_agy=$(mktemp -p "$out_dir" --suffix=.json) || \
		die 'mktemp failed for skills.json'
	jq --arg home "$HOME_PREFIX" '
		def abs_path:
			if startswith("~/") then $home + .[2:]
			elif startswith("$HOME/") then $home + .[6:]
			else . end;
		.sources as $sources |
		.skills as $skills |
		{
			exclude: (
				$skills
				| to_entries
				| map(select(.value.role == "worker") | .key)
				| sort
			),
			entries: [
				($sources | to_entries[]) as $src |
				(
					$skills
					| to_entries
					| map(
						select(
							.value.source == $src.key and
							(.value.role == "orchestrator" or
								.value.role == "both")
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
	' "$MANIFEST" > "$tmp_agy" || die 'jq failed for skills.json'
	validate_agy_json "$tmp_agy"
	mv "$tmp_agy" "$OUTPUT" || die 'failed to write skills.json'
	tmp_agy=''
	chmod 0644 "$OUTPUT" || die 'chmod failed on skills.json'
	validate_agy_json "$OUTPUT"
}

validate_pi_settings() {
	local path="$1"
	if ! jq -e '.skills | type == "array"' "$path" >/dev/null; then
		die "missing skills array in $path"
	fi
	if ! jq -e '.skills[0] == "!~/.agents/skills/**"' \
		"$path" >/dev/null; then
		die "missing agents wildcard exclude in $path"
	fi
}

sync_pi_settings() {
	local pi_dir="${PI_SETTINGS%/*}"
	assert_file "$PI_SETTINGS"
	tmp_pi=$(mktemp -p "$pi_dir" --suffix=.json) || \
		die 'mktemp failed for settings.json'
	jq --slurpfile m "$MANIFEST" --arg pkg "$PONYTAIL_PKG" '
		($m[0].skills | to_entries) as $entries |
		(
			$entries
			| map(
				select(
					.value.source == "agents" and
					(.value.role == "worker" or
						.value.role == "both")
				)
				| "+~/.agents/skills/\(.key)/SKILL.md"
			)
			| sort
		) as $agent_inc |
		(
			$entries
			| map(
				select(
					.value.source == "pi" and
					.value.role == "orchestrator"
				)
				| "-skills/\(.key)/SKILL.md"
			)
			| sort
		) as $pi_exc |
		(
			$entries
			| map(
				select(
					.value.source == "ponytail" and
					.value.role == "orchestrator"
				)
				| "-skills/\(.key)/SKILL.md"
			)
			| sort
		) as $pony_exc |
		.skills = (["!~/.agents/skills/**"] + $agent_inc + $pi_exc) |
		.packages = (
			(.packages // [])
			| map(
				if . == $pkg or (type == "object" and .source == $pkg)
				then
					if ($pony_exc | length) > 0 then
						(if type == "object" then . else {source: $pkg} end)
						+ {skills: $pony_exc}
					else
						if type == "object" then del(.skills) else $pkg end
					end
				else
					.
				end
			)
		)
	' "$PI_SETTINGS" > "$tmp_pi" || die 'jq failed for settings.json'
	validate_pi_settings "$tmp_pi"
	mv "$tmp_pi" "$PI_SETTINGS" || die 'failed to write settings.json'
	tmp_pi=''
	chmod 0644 "$PI_SETTINGS" || die 'chmod failed on settings.json'
	validate_pi_settings "$PI_SETTINGS"
}

main() {
	trap cleanup EXIT
	assert_home
	assert_file "$MANIFEST"
	if ! command -v jq >/dev/null 2>&1; then
		die 'jq is required'
	fi
	validate_sources
	sync_agy_skills
	sync_pi_settings
	if [[ -x "$WALK_BIN" ]]; then
		"$WALK_BIN" || true
	fi
}

main "$@"

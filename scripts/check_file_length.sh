#!/bin/sh
# Code files may have at most 500 lines and test files 1000 (as rack-gateway). Long files are where agents lose
# track of what a change touches; split them instead of raising the limit.
#
# Usage: scripts/check_file_length.sh [files...]   (no arguments: every tracked file)
set -eu

check() {
	file=$1
	case "$file" in
	*.ts | *.js | *.mjs | *.cjs | *.sh) ;;
	*) return 0 ;;
	esac
	[ -f "$file" ] || return 0
	case "$file" in
	test/*) max=1000 ;;
	*) max=500 ;;
	esac
	lines=$(wc -l <"$file" | tr -d ' ')
	if [ "$lines" -gt "$max" ]; then
		echo "$file has $lines lines (at most $max). Split it."
		status=1
	fi
}

status=0
if [ $# -gt 0 ]; then
	for file in "$@"; do check "$file"; done
else
	for file in $(git ls-files); do check "$file"; done
fi
exit $status

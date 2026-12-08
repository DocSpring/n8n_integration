#!/bin/sh
# No comments that switch a linter or the type checker off. Fix the code, or turn a rule off for every file in
# eslint.config.mjs or .oxlintrc.json with a comment saying why.
set -eu

found=$(git grep -n -E 'eslint-disable|oxlint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck' -- \
	'*.ts' '*.js' '*.mjs' ':!scripts/check_lint_suppressions.sh' || true)
if [ -n "$found" ]; then
	echo "Lint or type check suppressions:"
	echo "$found"
	exit 1
fi

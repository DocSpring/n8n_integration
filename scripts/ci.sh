#!/bin/sh
# Everything CI checks: CI runs this script, and so does the pre-push hook (`mise run ci`). There's no format check:
# the pre-commit hook formats with oxfmt.
set -eu
cd "$(dirname "$0")/.."

step() { printf '\n==> %s\n' "$1"; }

step 'Build'
npm run build
step 'Type check'
npx tsc --noEmit
step "ESLint (n8n's community node rules)"
npx eslint nodes credentials package.json
step 'oxlint'
npx oxlint --deny-warnings
step 'Tests, with a coverage floor'
node --test --experimental-test-coverage --test-coverage-include='dist/**/*.js' \
	--test-coverage-lines=97 --test-coverage-branches=82 --test-coverage-functions=95 test/*.test.js
step "n8n's community package scanner"
npm run scan
step 'Smoke test of the packed package'
node scripts/smoke_test.mjs
step 'Dead code and unused dependencies (Knip)'
npx knip
step 'Copy-paste (jscpd)'
npm run duplicates
step 'File lengths'
scripts/check_file_length.sh
step 'Lint suppressions'
scripts/check_lint_suppressions.sh
step 'Spelling (typos)'
typos
step 'Workflows (actionlint, zizmor)'
actionlint
zizmor --offline .github
step 'Secrets (Betterleaks)'
betterleaks git . --config .betterleaks.toml --redact --no-banner
step 'Dependency advisories (npm audit)'
node scripts/check_audit.mjs
step 'Licences'
node scripts/check_licences.mjs

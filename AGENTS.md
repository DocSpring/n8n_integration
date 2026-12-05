# DocSpring's n8n node

The node's design, its naming rules and how it's published are in `DESIGN.md`; read it before changing the node.

## Checks

`mise run ci` (`scripts/ci.sh`) runs what CI runs, and the pre-push hook runs it too. Set up a checkout with
`mise install`, `npm ci` and `lefthook install`. CI (`.github/workflows/ci.yml`) runs on pull requests and on main,
and `publish.yml` calls it before it publishes a tag, so nothing that fails CI reaches npm.

| Check                           | Tool                                                                                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build, types                    | `tsc`, `tsc --noEmit`                                                                                                                                                                                           |
| n8n's own lint rules            | ESLint with `eslint-plugin-n8n-nodes-base` (`eslint.config.mjs`)                                                                                                                                                |
| General lint                    | oxlint, warnings fail                                                                                                                                                                                           |
| Tests, with a coverage floor    | `node --test` on `dist/`: lines 97%, branches 82%, functions 95%. Raise the floor as coverage rises; never lower it                                                                                             |
| n8n's community package scanner | `npm run scan`                                                                                                                                                                                                  |
| The packed package loads        | `scripts/smoke_test.mjs`: packs, installs and loads each node and credential as n8n does                                                                                                                        |
| Dead code, unused dependencies  | Knip (`knip.json`)                                                                                                                                                                                              |
| Copy-paste                      | jscpd (`.jscpd.json`): any clone of 8 lines or more fails                                                                                                                                                       |
| File length                     | `scripts/check_file_length.sh`: 500 lines for code, 1000 for tests. Split the file                                                                                                                              |
| Lint suppressions               | `scripts/check_lint_suppressions.sh`: no `eslint-disable`, `oxlint-disable` or `@ts-` comments. Turn a rule off for every file in the config, with a comment saying why                                         |
| Spelling                        | typos                                                                                                                                                                                                           |
| Workflows                       | actionlint, zizmor (`.github/zizmor.yml`). Actions are pinned to commit SHAs: `pinact run`                                                                                                                      |
| Secrets                         | Betterleaks over the whole history (`.betterleaks.toml` allows the tests' fixture password only)                                                                                                                |
| Dependency advisories           | `scripts/check_audit.mjs`: `npm audit`, minus `audit-ignores.json`. Each ignore has a reason and an expiry at most six months away, and the check fails once an ignore expires or no longer matches an advisory |
| Licences                        | `scripts/check_licences.mjs`: the package's runtime dependencies must be permissive (it has none: n8n supplies `n8n-workflow`)                                                                                  |

There's no format check. The pre-commit hook (`lefthook.yml`) formats staged files with oxfmt (`.oxfmtrc.json`), fixes
spelling and what oxlint can fix, and stages the result. `npm run format` formats everything.

ESLint stays, beside oxlint, only for `eslint-plugin-n8n-nodes-base`: n8n's review of community nodes applies its
rules, and oxlint doesn't have them.

Tool versions are pinned in `mise.toml` and `package.json`, each at least 7 days old when pinned. Dependabot
(`.github/dependabot.yml`) waits 7 days before it proposes a new version.

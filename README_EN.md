# Skill Consolidator

> **Development Preview / read-only diagnostics (v2.1.0).** This version scans, lints and diagnoses local Agent Skills/rules. It does **not** merge, edit or delete any installed skill or configuration on its own.

An Agent Skills linter and conflict analyzer: scans installed skills, rules, commands and instruction files across Claude Code, Codex, Cursor, WorkBuddy, Trae, Windsurf, Cline and Roo/Zoo-compatible layouts, then emits a metadata-only report of:

- same-host, same-scope **name shadowing candidates** (different content) and identical duplicate copies;
- **symlinked canonical copies** (healthy, not conflicts);
- `/command` trigger collisions within the same host + scope (URL paths are ignored; Chinese commands supported);
- **IDF-calibrated description-overlap candidates** with an explicit disclaimer that these are heuristic candidates requiring real trigger evaluation;
- YAML frontmatter errors (folded `>-` blocks and arrays supported) and a separate list of legacy program configs (e.g. `.aider.conf.yml`) that never participate in skill conflict decisions.

## Install

```bash
npx skills add alancouny/skill-consolidator --skill skill-consolidator
```

Or copy the `skill-consolidator/` directory into your agent's skills directory. The old destructive `install_skills.mjs` installer has been removed.

## Usage

```bash
npm ci
node skill-consolidator/scripts/scan_skills.mjs --no-write
node skill-consolidator/scripts/scan_skills.mjs --json --no-write
node skill-consolidator/scripts/scan_skills.mjs --output report.json --json
node skill-consolidator/scripts/scan_skills.mjs --version
```

- Output is printed to stdout; **no file is written unless `--output` is supplied** (and `--no-write` is not set).
- Skill/rule bodies are **never included** in JSON or Markdown. Scanned text is untrusted data and is never executed.
- Exit codes: `0` ok, `1` runtime error, `2` invalid arguments.

## Scope and limitations

- See `skill-consolidator/scripts/lib/scanner.mjs` (`SKILL_BASES`, `RULE_BASES`, `PLUGIN_CACHES`) for the exact paths and comments.
- Out-of-date or unknown layouts can be added with `--extra <dir>`. PRs with official documentation links are welcome.
- Overlap scores are deterministic description-based candidates, not semantic ground truth; complementary skills sharing domain terms must not be auto-merged.

## Development

```bash
npm run validate
npm run smoke
npm test
npm run ensure
```

## License

MIT (see `LICENSE`).

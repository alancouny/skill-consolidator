# Contributing

Skill Consolidator is currently a read-only diagnostics tool (v2.1.x). Safety and correctness come before adding write operations or automatic consolidation.

## Local checks

```bash
npm ci
npm run ensure    # validate + cross-platform smoke + node:test suite
```

All three must pass before a PR is merged. CI runs on Ubuntu, macOS and Windows.

## Rules for pull requests

1. Never add an installer that deletes or overwrites user skill directories without explicit, per-path confirmation and full backups.
2. Never print or return skill/rule bodies in JSON or Markdown. Scanned content is untrusted data.
3. Every new scan target must cite the host's official documentation path and include a fixture test (project + user scope where applicable). Do not reintroduce fixed paths that silently miss flat rule files.
4. Keep `SKILL.md` within the official six top-level Agent Skills fields (name, description, license, compatibility, metadata, allowed-tools). Version lives in `metadata.version` and must equal `package.json.version` and `_meta.json.version`.
5. Arguments must be validated: unknown flags, missing values and invalid thresholds exit with code 2.

## Maintainer release checklist

1. Update versions consistently in `package.json`, `skill-consolidator/SKILL.md` (`metadata.version`), and `skill-consolidator/_meta.json`.
2. Run `npm run ensure` and `npm pack --dry-run`; inspect that the tarball contains `bin/`, `skill-consolidator/`, README, LICENSE, and no tests or local files.
3. Commit, tag `vX.Y.Z`, push tag, create GitHub Release with breaking changes and known limitations.
4. `npm publish --access public`, then verify in a clean temp directory: `npx -y skill-consolidator@X.Y.Z --version` and `--help`.
5. Republish to ClawHub only after verifying the CLI's current version semantics so the page's `Latest` matches the package version. Do not attach new content to an old version label.
6. Do not claim semantic certification or "no conflicts guaranteed"; candidate overlap scores still require real-agent trigger evaluation.

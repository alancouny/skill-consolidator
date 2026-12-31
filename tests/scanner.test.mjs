import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scanWorkspace, renderMarkdown, extractTriggers, parseFrontmatter } from '../skill-consolidator/scripts/lib/scanner.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCANNER = join(ROOT, 'skill-consolidator', 'scripts', 'scan_skills.mjs');

function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function skillText(name, desc, body = 'Body instructions that stay local and must not leak.') {
  return `---\nname: ${name}\ndescription: ${desc}\n---\n# ${name}\n${body}\n`;
}

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'sc-scan-'));
  const home = join(base, 'home');
  const project = join(base, 'project');
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  return { base, home, project };
}

test('discovers flat rules, nested rules, AGENTS.md, CLAUDE.md, Copilot and legacy config without mixing', () => {
  const { base, home, project } = setup();
  try {
    writeFile(join(project, '.cursor/rules/db-migration.md'), '# DB migration rule\nAlways review rollback SQL.\n');
    writeFile(join(project, '.cursor/rules/nested/style.mdc'), '---\ndescription: TypeScript style rule\n---\nUse tabs.\n');
    writeFile(join(project, '.windsurf/rules/wind.md'), '# Windsurf flat rule\n');
    writeFile(join(project, '.claude/rules/security.md'), '# Security rule\n');
    writeFile(join(project, '.claude/commands/deploy.md'), '# Deploy command\n');
    writeFile(join(project, '.clinerules'), '# Cline root rules\n');
    writeFile(join(project, '.roo/rules/roo.md'), '# Roo/Zoo rule\n');
    writeFile(join(project, '.continue/rules/cont.md'), '# Continue rule\n');
    writeFile(join(project, '.github/copilot-instructions.md'), '# Copilot project instructions\n');
    writeFile(join(project, '.github/instructions/python.instructions.md'), '# Python instructions\n');
    writeFile(join(project, 'AGENTS.md'), '# Project AGENTS\n');
    writeFile(join(project, 'sub', 'AGENTS.md'), '# Nested AGENTS\n');
    writeFile(join(project, 'CLAUDE.md'), '# Project CLAUDE\n');
    writeFile(join(project, '.aider.conf.yml'), 'model: gpt-4o\n');
    writeFile(join(project, '.claude/skills/proj-skill/SKILL.md'), skillText('proj-skill', 'Project skill for linting YAML files'));
    writeFile(join(home, '.claude/skills/user-skill/SKILL.md'), skillText('user-skill', 'User skill for rendering charts'));
    writeFile(join(home, '.codex/AGENTS.md'), '# Codex user instructions\n');
    writeFile(join(home, '.claude/CLAUDE.md'), '# Claude user instructions\n');
    writeFile(join(home, '.github/copilot-instructions.md'), '# Copilot user instructions\n');

    const r = scanWorkspace({ cwd: project, home });
    const has = (pred) => r.entries.some(pred);
    assert.ok(has((e) => e.path === '<project>/.cursor/rules/db-migration.md' && e.tool === 'Cursor' && e.kind === 'rule'));
    assert.ok(has((e) => e.path === '<project>/.cursor/rules/nested/style.mdc' && e.kind === 'rule'));
    assert.ok(has((e) => e.path === '<project>/.windsurf/rules/wind.md' && e.tool === 'Windsurf'));
    assert.ok(has((e) => e.path === '<project>/.claude/rules/security.md' && e.tool === 'Claude Code'));
    assert.ok(has((e) => e.path === '<project>/.claude/commands/deploy.md' && e.kind === 'command'));
    assert.ok(has((e) => e.path === '<project>/.clinerules' && e.tool === 'Cline'));
    assert.ok(has((e) => e.path === '<project>/.roo/rules/roo.md' && e.tool === 'Zoo Code (Roo format)'));
    assert.ok(has((e) => e.path === '<project>/.continue/rules/cont.md' && e.tool === 'Continue (legacy)'));
    assert.ok(has((e) => e.path === '<project>/.github/copilot-instructions.md' && e.kind === 'project-instructions'));
    assert.ok(has((e) => e.path === '<project>/.github/instructions/python.instructions.md' && e.kind === 'rule'));
    assert.ok(has((e) => e.path === '<project>/AGENTS.md' && e.kind === 'project-instructions' && e.name === 'AGENTS.md'));
    assert.ok(has((e) => e.path === '<project>/sub/AGENTS.md'));
    assert.ok(has((e) => e.path === '<project>/CLAUDE.md' && e.tool === 'Claude Code'));
    assert.ok(has((e) => e.path === '~/.codex/AGENTS.md' && e.scope === 'user'));
    assert.ok(has((e) => e.scope === 'user' && e.path === '~/.github/copilot-instructions.md'), 'user-level copilot path must resolve under HOME, not cwd');
    assert.ok(has((e) => e.path === '<project>/.claude/skills/proj-skill/SKILL.md' && e.scope === 'project'));
    assert.ok(has((e) => e.path === '~/.claude/skills/user-skill/SKILL.md' && e.scope === 'user'));

    // 5 files that the old scanner missed must all be present.
    for (const p of ['<project>/.cursor/rules/db-migration.md', '<project>/.cursor/rules/nested/style.mdc',
      '<project>/.windsurf/rules/wind.md', '<project>/AGENTS.md', '<project>/CLAUDE.md']) {
      assert.ok(r.entries.some((e) => e.path === p), `missing ${p}`);
    }
    // Legacy program config must not enter conflict-eligible entities.
    assert.equal(r.legacyConfigs.length, 1);
    assert.equal(r.legacyConfigs[0].tool, 'Aider (legacy config)');
    assert.equal(r.entries.some((e) => e.kind === 'legacy-config'), false);
    assert.equal(r.parseErrors.length, 0);
    // No absolute home/cwd paths leak in redacted metadata or report.
    const blob = JSON.stringify(r) + renderMarkdown(r, 'test');
    assert.equal(blob.includes(home), false);
    assert.equal(blob.includes(project), false);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('YAML folded description is parsed and overlap detection finds true pair without background false positives', () => {
  const { base, home, project } = setup();
  try {
    const entries = {
      'invoice-reconciler': '---\nname: invoice-reconciler\ndescription: >-\n  Reconcile monthly bank statements and ledger transactions\n  to identify accounting discrepancies for finance teams\n---\nBody one\n',
      'ledger-checker': skillText('ledger-checker', 'Compare monthly bank statements with ledger entries and flag accounting discrepancies in finance reports'),
      bg1: skillText('bg1', 'Use this skill when working with files and tasks to produce structured output for the project'),
      bg2: skillText('bg2', 'Use this skill when working with files and tasks to produce structured output for the project'),
      bg3: skillText('bg3', 'Use this skill when working with files and tasks to produce structured output for the project'),
      bg4: skillText('bg4', 'Use this skill when working with files and tasks to produce structured output for the project'),
      bg5: skillText('bg5', 'Use this skill when working with files and tasks to produce structured output for the project'),
      bg6: skillText('bg6', 'Use this skill when working with files and tasks to produce structured output for the project'),
    };
    for (const [name, text] of Object.entries(entries)) {
      writeFile(join(home, '.claude/skills', name, 'SKILL.md'), text);
    }
    const r = scanWorkspace({ cwd: project, home });
    const folded = r.entries.find((e) => e.name === 'invoice-reconciler');
    assert.match(folded.description, /Reconcile monthly bank statements/);
    assert.notEqual(folded.description, '>-');
    const pairs = r.conflicts.overlapCandidates.map((o) => [o.a.name, o.b.name].sort().join('|'));
    assert.ok(pairs.includes('invoice-reconciler|ledger-checker'), `expected real pair, got ${pairs}`);
    const genericPairs = pairs.filter((p) => /^bg\d+\|bg\d+$/.test(p));
    assert.deepEqual(genericPairs, []);
    const pair = r.conflicts.overlapCandidates.find((o) => [o.a.name, o.b.name].sort().join('|') === 'invoice-reconciler|ledger-checker');
    assert.ok(pair.score >= 0.35);
    assert.ok(pair.sharedTerms.includes('bank'));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('URL path segments are not slash-command triggers; Chinese commands are detected', () => {
  const { base, home, project } = setup();
  try {
    writeFile(join(home, '.claude/skills/url-a/SKILL.md'), skillText('url-a', 'Fetch metadata from https://alpha.example.com/api/v1 endpoint'));
    writeFile(join(home, '.claude/skills/url-b/SKILL.md'), skillText('url-b', 'Read reference from https://beta.other.org/api/ref pages'));
    let r = scanWorkspace({ cwd: project, home });
    assert.equal(r.conflicts.triggerConflicts.some((t) => t.command === '/api'), false);
    assert.deepEqual(r.entries.find((e) => e.name === 'url-a').triggers, []);
    assert.deepEqual(extractTriggers('See /api/v1 and file /README.md; invoke /review now'), ['/review']);
    assert.deepEqual(extractTriggers('输入 /吸星大法 请整理'), ['/吸星大法']);

    writeFile(join(home, '.claude/skills/zh-one/SKILL.md'), skillText('zh-one', '整理本地技能时使用。当用户输入 /吸星大法 时调用本技能'));
    writeFile(join(home, '.claude/skills/zh-two/SKILL.md'), skillText('zh-two', '另一个整理技能。当用户输入 /吸星大法 时也调用本技能'));
    r = scanWorkspace({ cwd: project, home });
    const zh = r.conflicts.triggerConflicts.find((t) => t.command === '/吸星大法');
    assert.ok(zh, 'Chinese slash trigger conflict should be reported');
    assert.equal(zh.tool, 'Claude Code');
    assert.equal(zh.scope, 'user');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('symlinked canonical copies are healthy; same-host name shadowing and cross-host names are separated', () => {
  const { base, home, project } = setup();
  try {
    const canonical = join(home, '.agents/skills/linked-skill');
    writeFile(join(canonical, 'SKILL.md'), skillText('linked-skill', 'Canonical skill stored once and linked to other hosts'));
    mkdirSync(join(home, '.claude/skills'), { recursive: true });
    try {
      symlinkSync(canonical, join(home, '.claude/skills/linked-skill'), 'dir');
    } catch (err) {
      if (process.platform === 'win32') return; // symlink privileges unavailable on some Windows runners
      throw err;
    }
    writeFile(join(project, '.claude/skills/a/SKILL.md'), skillText('same-scope-name', 'First variant for testing shadow detection'));
    writeFile(join(project, '.claude/skills/b/SKILL.md'), skillText('same-scope-name', 'Second different variant for testing shadow detection'));
    writeFile(join(project, '.cursor/skills/cross/SKILL.md'), skillText('same-scope-name', 'Other host variant with the same name'));
    writeFile(join(project, '.claude/skills/dup1/SKILL.md'), skillText('dup-skill', 'Identical duplicate skill text for dedupe detection'));
    writeFile(join(project, '.claude/skills/dup2/SKILL.md'), skillText('dup-skill', 'Identical duplicate skill text for dedupe detection'));

    const r = scanWorkspace({ cwd: project, home });
    const linked = r.entries.filter((e) => e.name === 'linked-skill');
    assert.equal(linked.length, 2, 'both placements should be visible');
    assert.equal(r.healthyLinks.length, 1);
    assert.equal(r.summary.linkedCopies, 1);
    assert.equal(r.conflicts.nameShadowing.some((c) => c.name === 'linked-skill'), false);
    assert.equal(r.conflicts.overlapCandidates.some((o) => o.a.name === 'linked-skill' && o.b.name === 'linked-skill'), false);

    const shadow = r.conflicts.nameShadowing.filter((c) => c.name === 'same-scope-name');
    assert.equal(shadow.length, 1);
    assert.equal(shadow[0].tool, 'Claude Code');
    assert.equal(shadow[0].variants.length, 2);
    const cross = r.conflicts.crossHostSameName.find((c) => c.name === 'same-scope-name');
    assert.ok(cross);
    assert.deepEqual([...cross.tools].sort(), ['Claude Code', 'Cursor']);
    assert.ok(r.conflicts.duplicateCopies.some((c) => c.name === 'dup-skill' && c.variants.length === 2));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('bodies never leak to JSON/Markdown, parse errors are reported, plugin cache is metadata-only', () => {
  const { base, home, project } = setup();
  try {
    const marker = 'TOPSECRET_BODY_MARKER_12345';
    writeFile(join(home, '.claude/skills/secret-holder/SKILL.md'), skillText('secret-holder', 'Skill description with harmless metadata only', `# Body\n${marker}`));
    writeFile(join(home, '.workbuddy/plugins/cache/plugin-x/skills/cache-skill/SKILL.md'), skillText('cache-skill', 'Cached plugin skill with harmless description', marker));
    writeFile(join(home, '.claude/skills/broken-yaml/SKILL.md'), '---\nname: broken\ndescription: [unterminated\n---\nbody\n');
    const r = scanWorkspace({ cwd: project, home });
    const jsonBlob = JSON.stringify(r);
    const md = renderMarkdown(r, 'test');
    assert.equal(jsonBlob.includes(marker), false, 'body marker leaked into JSON');
    assert.equal(md.includes(marker), false, 'body marker leaked into Markdown');
    for (const e of r.entries) assert.equal('body' in e, false);
    assert.ok(r.entries.find((e) => e.name === 'secret-holder').bodySha256.length === 64);
    assert.ok(r.entries.some((e) => e.name === 'cache-skill' && e.priority === 'P3' && e.tool === 'WorkBuddy plugin cache'));
    assert.ok(r.parseErrors.some((e) => e.error.toLowerCase().includes('yaml') || e.error.includes('unterminated')));
    // Markdown table escaping for pipes/newlines
    assert.equal(md.includes('\n| secret-holder | skill |'), true);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('scanner scales to 1000 skills with inverted-index candidate generation', () => {
  const { base, home, project } = setup();
  try {
    for (let i = 0; i < 1000; i++) {
      writeFile(join(home, '.claude/skills', `skill-${i}`, 'SKILL.md'),
        skillText(`skill-${i}`, `Use this skill when working with files and tasks to produce structured output for domain${i} using unique token${i}`));
    }
    const t0 = performance.now();
    const r = scanWorkspace({ cwd: project, home });
    const ms = performance.now() - t0;
    assert.equal(r.summary.total, 1000);
    assert.ok(ms < 2500, `expected 1000-skill scan < 2500ms, got ${Math.round(ms)}ms`);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('CLI: --json --no-write, unknown args, --output value and default no-write behaviour', () => {
  const { base, home, project } = setup();
  try {
    writeFile(join(home, '.claude/skills/cli-skill/SKILL.md'), skillText('cli-skill', 'CLI test skill description for safe scanning', 'clisecretbody'));
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const run = (...args) => spawnSync(process.execPath, [SCANNER, ...args], { cwd: project, encoding: 'utf8', env });

    const p1 = run('--json', '--no-write');
    assert.equal(p1.status, 0, p1.stderr);
    const parsed = JSON.parse(p1.stdout);
    assert.equal(parsed.summary.total, 1);
    assert.equal(p1.stdout.includes('clisecretbody'), false);
    assert.deepEqual(readdirSync(project).filter((f) => f.includes('report')), [], 'default must not write report to cwd');

    const p2 = run('--bogus-flag');
    assert.equal(p2.status, 2);
    const p3 = run('--output');
    assert.equal(p3.status, 2);
    const p4 = run('--threshold', '2');
    assert.equal(p4.status, 2);

    const out = join(base, 'out', 'report.json');
    const p5 = run('--json', '--output', out);
    assert.equal(p5.status, 0, p5.stderr);
    assert.equal(JSON.parse(spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(JSON.parse(require('fs').readFileSync(${JSON.stringify(out)},'utf8'))))`], { encoding: 'utf8' }).stdout).summary.total, 1);

    const p6 = run('--version');
    assert.equal(p6.status, 0);
    assert.equal(p6.stdout.trim(), '2.1.0');
    const p7 = run('--help');
    assert.equal(p7.status, 0);
    assert.match(p7.stdout, /--no-write/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

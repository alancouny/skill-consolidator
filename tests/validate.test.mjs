import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, symlinkSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatterYaml, validateSkillDir, validateProject } from '../scripts/validate.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

function skill(base, name, fm, body = '# skill\n', extra = {}) {
  const dir = join(base, 'skills', name);
  mkdirSync(dirname(join(dir, 'SKILL.md')), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\n${fm}\n---\n${body}`);
  for (const [rel, content] of Object.entries(extra)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  return dir;
}

function tmp() {
  return mkdtempSync(join(tmpdir(), 'sc-validate-'));
}

const VALID_FM = [
  'name: demo-skill',
  'description: >-',
  '  Analyse quarterly reports and flag anomalies.',
  '  Use when the user asks for financial report checks.',
  'license: MIT',
  'compatibility: "Requires Node.js >= 20 and local read access"',
  'metadata:',
  '  author: alancouny',
  '  version: "1.0.0"',
].join('\n');

test('parseFrontmatterYaml resolves folded YAML into a real description', () => {
  const parsed = parseFrontmatterYaml(`---\n${VALID_FM}\n---\n# Body\n`);
  assert.equal(parsed.error, null);
  assert.match(parsed.fm.description, /Analyse quarterly reports/);
  assert.notEqual(parsed.fm.description, '>-');
  assert.equal(parsed.fm.metadata.version, '1.0.0');
});

test('valid strict skill passes with folded description and metadata string map', () => {
  const base = tmp();
  try {
    const dir = skill(base, 'demo-skill', VALID_FM);
    const res = validateSkillDir(dir, { profile: 'strict' });
    assert.deepEqual(res.errors, []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('strict profile rejects top-level version and agent_created (legacy profile warns only)', () => {
  const base = tmp();
  try {
    const dir = skill(base, 'demo-skill', `version: "1.0.0"\nagent_created: true\n${VALID_FM}`);
    const strict = validateSkillDir(dir, { profile: 'strict' });
    assert.ok(strict.errors.some((e) => e.includes("'version'")));
    assert.ok(strict.errors.some((e) => e.includes("'agent_created'")));
    const legacy = validateSkillDir(dir, { profile: 'legacy-clawhub' });
    assert.equal(legacy.errors.length, 0);
    assert.ok(legacy.warnings.length >= 2);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('rejects non-string metadata, object compatibility, comma allowed-tools and bad names', () => {
  const base = tmp();
  try {
    const d1 = skill(base, 'demo-skill', 'name: demo-skill\ndescription: Use this when analysing records with care and precision\nmetadata:\n  version: 1.0\ncompatibility:\n  agents: [a, b]\nallowed-tools: Bash, Read, Write');
    const res = validateSkillDir(d1, { profile: 'strict' });
    assert.ok(res.errors.some((e) => e.includes('metadata.version 必须是字符串')));
    assert.ok(res.errors.some((e) => e.includes('compatibility 必须是字符串')));
    assert.ok(res.errors.some((e) => e.includes('allowed-tools 必须用空格分隔')));
    assert.ok(res.warnings.some((w) => w.includes('预批准')));

    const d2 = skill(base, 'expected-dir', 'name: Wrong--Name\ndescription: Use this when testing invalid name constraints for skills');
    const res2 = validateSkillDir(d2, { profile: 'strict' });
    assert.ok(res2.errors.some((e) => e.includes('kebab-case')));
    assert.ok(res2.errors.some((e) => e.includes('必须与目录名')));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('rejects description over 1024 chars and non-script entries in scripts/ are ignored', () => {
  const base = tmp();
  try {
    const longDesc = 'x'.repeat(1025);
    const dir = skill(base, 'demo-skill', `name: demo-skill\ndescription: ${longDesc}`, '# body\n', {
      'scripts/README.json': '{"note":"not executable"}',
      'scripts/lib/mod.mjs': 'export const x = 1;\n',
      'scripts/tool.mjs': '#!/usr/bin/env node\nconsole.log(1);\n',
    });
    const res = validateSkillDir(dir, { profile: 'strict' });
    assert.ok(res.errors.some((e) => e.includes('超过 1024')));
    assert.ok(!res.errors.some((e) => e.includes('README.json')), 'non-script file must not error');
    assert.ok(!res.errors.some((e) => e.includes('lib/mod.mjs')), 'module inside lib/ is not an entrypoint');
    assert.ok(!res.errors.some((e) => e.includes('tool.mjs')));

    const broken = skill(base, 'broken-entry', 'name: broken-entry\ndescription: Use this when verifying missing shebang errors in scripts', '# body\n', {
      'scripts/run.mjs': 'console.log("missing shebang");\n',
    });
    const res2 = validateSkillDir(broken, { profile: 'strict' });
    assert.ok(res2.errors.some((e) => e.includes('run.mjs 缺少 shebang')));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('skill name must match parent directory and description must exist', () => {
  const base = tmp();
  try {
    const dir = join(base, 'skills', 'other-dir');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), '---\nname: demo-skill\n---\nbody\n');
    const res = validateSkillDir(dir, { profile: 'strict' });
    assert.ok(res.errors.some((e) => e.includes('description')));
    assert.ok(res.errors.some((e) => e.includes('必须与目录名')));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('repository project passes strict validation and versions are consistent', () => {
  const result = validateProject(ROOT, ['skill-consolidator']);
  assert.deepEqual(result.errors, []);
  const skillText = readFileSync(join(ROOT, 'skill-consolidator', 'SKILL.md'), 'utf8');
  const { fm } = parseFrontmatterYaml(skillText);
  const meta = JSON.parse(readFileSync(join(ROOT, 'skill-consolidator', '_meta.json'), 'utf8'));
  assert.equal(fm.metadata.version, PKG.version);
  assert.equal(meta.version, PKG.version);
  assert.equal(PKG.version, '2.1.0');
  assert.equal(Object.keys(fm).sort().join(','), 'compatibility,description,license,metadata,name');
});

test('destructive self-installer is gone and package has safe bin/scripts', () => {
  assert.equal(existsSync(join(ROOT, 'skill-consolidator', 'scripts', 'install_skills.mjs')), false);
  assert.equal(Object.values(PKG.scripts).some((s) => s.includes('install_skills')), false);
  assert.ok(PKG.bin && PKG.bin['skill-consolidator']);
  const binPath = join(ROOT, PKG.bin['skill-consolidator']);
  assert.ok(existsSync(binPath));
  assert.ok(readFileSync(binPath, 'utf8').startsWith('#!'));
  assert.equal(PKG.dependencies.yaml !== undefined, true);
});

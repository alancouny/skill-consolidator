#!/usr/bin/env node
/**
 * Validate SKILL.md frontmatter and package metadata.
 *
 * Default profile is strict: only the six Agent Skills top-level fields are
 * accepted (name, description, license, compatibility, metadata, allowed-tools).
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const STRICT_FIELDS = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
const CLAUDE_EXTRA_FIELDS = new Set([
  'when-to-use', 'argument-hint', 'disable-model-invocation', 'user-invocable', 'model', 'effort',
  'context', 'hooks', 'agent',
]);
const EXEC_EXTS = new Set(['.mjs', '.js', '.cjs', '.sh', '.py']);
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Parse YAML frontmatter using a real YAML parser (supports folded/literal/arrays). */
export function parseFrontmatterYaml(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return { fm: null, body: text, error: 'missing YAML frontmatter delimited by ---' };
  try {
    const fm = parseYaml(m[1]);
    if (!fm || typeof fm !== 'object' || Array.isArray(fm)) {
      return { fm: null, body: text.slice(m[0].length), error: 'frontmatter must be a YAML mapping' };
    }
    return { fm, body: text.slice(m[0].length), error: null };
  } catch (err) {
    return { fm: null, body: text.slice(m[0].length), error: `YAML parse error: ${err.message}` };
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Validate one skill directory. */
export function validateSkillDir(skillRoot, opts = {}) {
  const profile = opts.profile || 'strict';
  const dirName = basename(skillRoot);
  const errors = [];
  const warnings = [];
  const infos = [];
  const skillFile = join(skillRoot, 'SKILL.md');
  if (!existsSync(skillFile)) return { errors: [`${dirName}/SKILL.md 不存在`], warnings, infos };

  const text = readFileSync(skillFile, 'utf8');
  const { fm, error } = parseFrontmatterYaml(text);
  if (error) return { errors: [`${dirName}/SKILL.md: ${error}`], warnings, infos };

  for (const key of Object.keys(fm)) {
    if (STRICT_FIELDS.has(key)) continue;
    if (profile === 'claude-code' && CLAUDE_EXTRA_FIELDS.has(key)) {
      warnings.push(`${dirName}/SKILL.md: 字段 '${key}' 仅 Claude Code 扩展支持，上传 claude.ai / Skills API 时可能不兼容`);
      continue;
    }
    if (profile === 'legacy-clawhub' && (key === 'version' || key === 'agent_created')) {
      warnings.push(`${dirName}/SKILL.md: 顶层字段 '${key}' 为旧版兼容项，严格 Agent Skills 规范不接受`);
      continue;
    }
    errors.push(`${dirName}/SKILL.md: 不允许的顶层 frontmatter 字段 '${key}'`);
  }

  if (typeof fm.name !== 'string' || !fm.name) {
    errors.push(`${dirName}/SKILL.md: 缺少字符串字段 'name'`);
  } else {
    if (fm.name.length > 64) errors.push(`${dirName}/SKILL.md: name 超过 64 字符`);
    if (!NAME_RE.test(fm.name)) errors.push(`${dirName}/SKILL.md: name '${fm.name}' 必须是小写字母/数字/单连字符 kebab-case`);
    if (fm.name !== dirName) errors.push(`${dirName}/SKILL.md: name '${fm.name}' 必须与目录名 '${dirName}' 一致`);
  }

  if (typeof fm.description !== 'string' || !fm.description.trim()) {
    errors.push(`${dirName}/SKILL.md: 缺少非空字符串字段 'description'`);
  } else {
    if (fm.description.length > 1024) errors.push(`${dirName}/SKILL.md: description 超过 1024 字符 (${fm.description.length})`);
    if (fm.description.length < 40) warnings.push(`${dirName}/SKILL.md: description 少于 40 字符，可能难以触发`);
    if (!/when|use only|invoke|explicitly|何时|当用户/i.test(fm.description)) {
      warnings.push(`${dirName}/SKILL.md: description 建议明确说明“何时使用”`);
    }
  }

  if (fm.license !== undefined && typeof fm.license !== 'string') {
    errors.push(`${dirName}/SKILL.md: license 必须是字符串`);
  }
  if (fm.compatibility !== undefined) {
    if (typeof fm.compatibility !== 'string') errors.push(`${dirName}/SKILL.md: compatibility 必须是字符串（≤500 字符），不能是对象/数组`);
    else if (fm.compatibility.length > 500) errors.push(`${dirName}/SKILL.md: compatibility 超过 500 字符`);
  }
  if (fm.metadata !== undefined) {
    if (!isPlainObject(fm.metadata)) errors.push(`${dirName}/SKILL.md: metadata 必须是 string -> string 映射`);
    else {
      for (const [k, v] of Object.entries(fm.metadata)) {
        if (typeof v !== 'string') errors.push(`${dirName}/SKILL.md: metadata.${k} 必须是字符串（当前 ${typeof v}，请加引号）`);
      }
    }
  }
  if (fm['allowed-tools'] !== undefined) {
    if (typeof fm['allowed-tools'] !== 'string' || !fm['allowed-tools'].trim()) {
      errors.push(`${dirName}/SKILL.md: allowed-tools 必须是空格分隔字符串`);
    } else {
      if (fm['allowed-tools'].includes(',')) errors.push(`${dirName}/SKILL.md: allowed-tools 必须用空格分隔，不能使用逗号`);
      if (/\b(Write|Edit)\b/.test(fm['allowed-tools']) || /\bBash\b(?!\()/.test(fm['allowed-tools'])) {
        warnings.push(`${dirName}/SKILL.md: allowed-tools 预批准了宽泛的 Bash/Write/Edit（在 Claude Code 中这是预批准而非权限上限）`);
      }
    }
  }

  const scriptsDir = join(skillRoot, 'scripts');
  if (!existsSync(scriptsDir)) return { errors, warnings, infos };
  for (const name of readdirSync(scriptsDir)) {
    const p = join(scriptsDir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (!st.isFile() || !EXEC_EXTS.has(extname(name).toLowerCase())) continue;
    const content = readFileSync(p, 'utf8');
    if (!content.trim().startsWith('#!')) errors.push(`${dirName}/scripts/${name} 缺少 shebang 行`);
  }
  return { errors, warnings, infos };
}

export function validateProject(root, skillDirs) {
  const errors = [];
  const warnings = [];
  const infos = [];
  const pkgFile = join(root, 'package.json');
  let pkg = null;
  if (!existsSync(pkgFile)) errors.push('package.json 不存在');
  else {
    try { pkg = JSON.parse(readFileSync(pkgFile, 'utf8')); } catch (e) { errors.push(`package.json 不是合法 JSON: ${e.message}`); }
  }
  if (pkg) {
    for (const f of ['name', 'version', 'license']) if (!pkg[f]) errors.push(`package.json 缺少字段 '${f}'`);
    if (!pkg.bin || typeof pkg.bin !== 'object' || !pkg.bin['skill-consolidator']) {
      errors.push('package.json 缺少 bin.skill-consolidator 入口');
    } else {
      const binPath = join(root, pkg.bin['skill-consolidator']);
      if (!existsSync(binPath)) errors.push(`bin 入口不存在: ${pkg.bin['skill-consolidator']}`);
      else if (!readFileSync(binPath, 'utf8').trim().startsWith('#!')) errors.push('bin 入口缺少 shebang');
    }
    if (pkg.scripts && Object.values(pkg.scripts).some((v) => String(v).includes('install_skills'))) {
      errors.push('package.json scripts 仍引用已移除的危险安装器 install_skills.mjs');
    }
    if (pkg.engines?.node && !/>=?\s*(2\d)/.test(pkg.engines.node)) {
      warnings.push(`package.json engines.node='${pkg.engines.node}' 低于推荐 Node >=20`);
    }
  }

  for (const dir of skillDirs) {
    const skillRoot = join(root, dir);
    if (!existsSync(join(skillRoot, 'SKILL.md'))) { errors.push(`${dir}/SKILL.md 不存在`); continue; }
    const text = readFileSync(join(skillRoot, 'SKILL.md'), 'utf8');
    const { fm, error } = parseFrontmatterYaml(text);
    if (error) { errors.push(`${dir}/SKILL.md: ${error}`); continue; }
    const res = validateSkillDir(skillRoot, { profile: 'strict' });
    errors.push(...res.errors);
    warnings.push(...res.warnings);
    infos.push(...res.infos);

    if (pkg && fm.metadata && typeof fm.metadata === 'object' && fm.metadata.version !== pkg.version) {
      errors.push(`${dir}/SKILL.md: metadata.version '${fm.metadata?.version}' 与 package.json.version '${pkg.version}' 不一致`);
    }
    const metaFile = join(skillRoot, '_meta.json');
    if (!existsSync(metaFile)) errors.push(`${dir}/_meta.json 不存在`);
    else {
      try {
        const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
        for (const f of ['ownerId', 'slug', 'version', 'description']) if (!meta[f]) errors.push(`${dir}/_meta.json 缺少字段 '${f}'`);
        if (meta.slug && meta.slug !== dir) errors.push(`${dir}/_meta.json 的 slug '${meta.slug}' 必须与目录名一致`);
        if (pkg && meta.version !== pkg.version) {
          errors.push(`${dir}/_meta.json: version '${meta.version}' 与 package.json.version '${pkg.version}' 不一致`);
        }
      } catch (e) {
        errors.push(`${dir}/_meta.json 不是合法 JSON: ${e.message}`);
      }
    }
  }
  return { errors, warnings, infos };
}

function main(argv) {
  const getArg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(getArg('--root') ?? join(SCRIPT_DIR, '..'));
  const profile = getArg('--profile') ?? 'strict';
  const skillDirs = (getArg('--skills') ?? 'skill-consolidator').split(',').map((s) => s.trim()).filter(Boolean);
  console.log(`[skill-consolidator] root=${root} profile=${profile}`);
  const result = validateProject(root, skillDirs);
  for (const w of result.warnings) console.warn(`  ! ${w}`);
  if (result.errors.length) {
    console.error(`\n✗ 校验失败，共 ${result.errors.length} 个问题:`);
    for (const e of result.errors) console.error(`  - ${e}`);
    return 1;
  }
  console.log(`  ✓ SKILL.md / _meta.json / package.json / bin 校验通过 (${skillDirs.join(', ')})`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}

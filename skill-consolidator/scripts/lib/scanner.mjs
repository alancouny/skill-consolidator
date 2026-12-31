import { readFileSync, readdirSync, existsSync, statSync, realpathSync } from 'node:fs';
import { join, resolve, basename, extname, relative, dirname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';

export const DEFAULT_THRESHOLD = 0.35;
export const SCANNABLE_KINDS = new Set(['skill', 'rule', 'command']);
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'build', 'target', '__pycache__', '.idea', '.vscode', 'coverage', '.next', '.cache']);
const MAX_FILE_BYTES = 512 * 1024;
const MAX_WALK_DEPTH = 6;
const MAX_SHADOW_ITEMS = 80;
const MAX_OVERLAP_ITEMS = 200;
const MAX_REPORT_OVERLAPS = 40;
const MAX_POSTING = 250;

const EN_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'you', 'your', 'use', 'used', 'using',
  'will', 'can', 'should', 'when', 'what', 'which', 'while', 'into', 'over', 'under', 'then', 'than', 'they',
  'them', 'their', 'have', 'has', 'had', 'not', 'are', 'was', 'were', 'but', 'also', 'only', 'its', 'it', 'is',
  'of', 'to', 'in', 'on', 'at', 'by', 'as', 'or', 'if', 'be', 'been', 'being', 'skill', 'skills', 'agent',
  'agents', 'ai', 'file', 'files', 'tool', 'tools', 'task', 'tasks', 'work', 'works', 'make', 'makes', 'making',
  'get', 'gets', 'help', 'helps', 'support', 'supports', 'list', 'lists', 'build', 'built', 'create', 'creates',
  'data', 'output', 'input', 'result', 'results', 'process', 'project', 'projects', 'document', 'documents',
  'documentation', 'text', 'content', 'format', 'formats', 'example', 'examples', 'section', 'sections',
  'version', 'versions', 'description', 'describe', 'describes', 'command', 'commands', 'need', 'needs',
  'needed', 'ensure', 'page', 'pages', 'language', 'languages', 'system', 'systems', 'based', 'standard',
  'follow', 'following', 'include', 'includes', 'including', 'must', 'may', 'might', 'way', 'ways', 'want',
  'wants', 'like', 'well', 'one', 'two', 'new', 'about', 'after', 'before', 'such', 'other', 'more', 'most',
  'very', 'just', 'even', 'still', 'first', 'next', 'last', 'back', 'case', 'cases', 'part', 'parts',
  'point', 'points', 'step', 'steps', 'set', 'sets', 'line', 'lines', 'time', 'times', 'name', 'names',
  'path', 'paths', 'main', 'common', 'specific', 'general', 'simple', 'easy', 'good', 'best', 'great',
  'important', 'necessary', 'possible', 'provide', 'provides', 'provided', 'produce', 'produces', 'produced',
  'add', 'adds', 'added', 'remove', 'removes', 'removed', 'change', 'changes', 'changed', 'show', 'shows',
  'shown', 'give', 'gives', 'given', 'take', 'takes', 'taken', 'call', 'calls', 'called', 'run', 'runs',
  'running', 'start', 'starts', 'started', 'stop', 'stops', 'stopped', 'save', 'saves', 'saved', 'open',
  'opens', 'opened', 'close', 'closes', 'closed', 'read', 'reads', 'write', 'writes', 'writing', 'done',
  'this', 'that', 'local', 'installed', 'user', 'users', 'explicitly', 'ask', 'asks', 'request', 'requests',
  'only', 'also', 'across', 'without', 'never', 'always', 'via', 'per', 'each', 'any', 'all', 'some',
]);
const ZH_GENERIC = new Set(['使用', '技能', '任务', '文件', '内容', '需要', '进行', '一个', '以及', '可以', '这个', '用户', '如果', '用于', '通过', '支持', '包括', '生成', '处理', '相关', '场景', '问题', '结果', '输出', '输入']);
const SLASH_RE = /(?<![\w:./])\/([A-Za-z][A-Za-z0-9_-]{1,40}|[\u4e00-\u9fff]{1,20})(?![\w/.-])/g;

const SKILL_BASES = [
  // P0 — directory skills (project / user)
  { tool: 'WorkBuddy', priority: 'P0', project: '.workbuddy/skills', home: '~/.workbuddy/skills' },
  { tool: 'Trae', priority: 'P0', project: '.trae/skills', home: '~/.trae-cn/skills' },
  { tool: 'Cursor', priority: 'P0', project: '.cursor/skills', home: '~/.cursor/skills' },
  { tool: 'Claude Code', priority: 'P0', project: '.claude/skills', home: '~/.claude/skills' },
  { tool: 'Agents (universal)', priority: 'P0', project: '.agents/skills', home: '~/.agents/skills' },
  { tool: 'OpenCode', priority: 'P1', project: '.opencode/skills', home: '~/.config/opencode/skills' },
  { tool: 'Windsurf', priority: 'P1', project: '.windsurf/skills', home: '~/.windsurf/skills' },
];

// Flat or nested rule directories: all matching files under base dir.
const RULE_BASES = [
  { tool: 'Cursor', priority: 'P1', project: '.cursor/rules', home: '~/.cursor/rules', exts: ['.md', '.mdc'] },
  { tool: 'Windsurf', priority: 'P1', project: '.windsurf/rules', home: '~/.windsurf/rules', exts: ['.md'] },
  { tool: 'Claude Code', priority: 'P1', project: '.claude/rules', home: '~/.claude/rules', exts: ['.md', '.mdc'] },
  { tool: 'Cursor', priority: 'P1', project: '.cursor/commands', home: '~/.cursor/commands', exts: ['.md'], kind: 'command' },
  { tool: 'Claude Code', priority: 'P1', project: '.claude/commands', home: '~/.claude/commands', exts: ['.md'], kind: 'command' },
  { tool: 'Zoo Code (Roo format)', priority: 'P2', project: '.roo/rules', home: '~/.roo/rules', exts: ['.md'] },
  { tool: 'Continue (legacy)', priority: 'P3', project: '.continue/rules', home: '~/.continue/rules', exts: ['.md'] },
];

const PLUGIN_CACHES = [
  { label: 'WorkBuddy plugin cache', root: '~/.workbuddy/plugins/cache' },
  { label: 'Cursor plugin cache', root: '~/.cursor/plugins/cache' },
];

const LEGACY_CONFIG_FILES = [
  { file: '.aider.conf.yml', scope: 'project', tool: 'Aider (legacy config)' },
  { file: '~/.aider.conf.yml', scope: 'user', tool: 'Aider (legacy config)' },
];

const CATEGORY_RULES = {
  research: ['research', 'academic', 'paper', 'literature', 'survey', '科研', '研究', '论文', '文献', '学术'],
  writing: ['writing', 'copywriting', 'essay', 'blog', 'polish', 'translate', '写作', '文案', '润色', '翻译'],
  coding: ['coding', 'code', 'develop', 'frontend', 'backend', 'refactor', '编程', '代码', '开发', '重构'],
  debugging: ['debug', 'bug', 'troubleshoot', '调试', '报错', '排查'],
  browser: ['browser', 'scrape', 'automation', '浏览器', '爬虫', '自动化'],
  design: ['design', 'figma', 'poster', 'icon', '设计', '图标', '海报', '配色'],
  planning: ['planning', 'roadmap', 'project management', 'todo', '规划', '路线图', '任务管理'],
  docs: ['docx', 'pdf', 'pptx', 'xlsx', 'spreadsheet', '文档', '表格', '幻灯片', '电子表格'],
  finance: ['finance', 'stock', 'fund', 'valuation', 'quant', '金融', '股票', '基金', '投资', '财报', '估值'],
};

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function expandPath(p, home) {
  if (!p) return p;
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  return p;
}

export function stripControl(text) {
  return String(text ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\u200b-\u200d\ufeff]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse YAML frontmatter, returning { fm, body, error }. Supports folded/literal/arrays. */
export function parseFrontmatter(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return { fm: {}, body: text, hasFrontmatter: false, error: null };
  try {
    const fm = parseYaml(m[1]);
    if (fm === null || typeof fm !== 'object' || Array.isArray(fm)) {
      return { fm: {}, body: text.slice(m[0].length), hasFrontmatter: true, error: 'frontmatter must be a YAML mapping' };
    }
    return { fm, body: text.slice(m[0].length), hasFrontmatter: true, error: null };
  } catch (err) {
    return { fm: {}, body: text.slice(m[0].length), hasFrontmatter: true, error: `YAML parse error: ${err.message}` };
  }
}

/** Extract slash commands from metadata text only; URLs and file paths are ignored. */
export function extractTriggers(text) {
  const out = new Set();
  if (typeof text !== 'string') return [];
  for (const m of text.matchAll(SLASH_RE)) out.add(m[0].toLowerCase());
  return [...out];
}

export function tokenizeDescription(text) {
  const s = String(text ?? '').toLowerCase();
  const tokens = [];
  for (const m of s.matchAll(/[a-z][a-z0-9_-]{2,}/g)) {
    if (!EN_STOPWORDS.has(m[0])) tokens.push(m[0]);
  }
  for (const m of s.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = m[0];
    if (run.length === 1) { if (!ZH_GENERIC.has(run)) tokens.push(run); continue; }
    for (let i = 0; i < run.length - 1; i++) {
      const bg = run.slice(i, i + 2);
      if (!ZH_GENERIC.has(bg)) tokens.push(bg);
    }
  }
  return tokens;
}

function classify(text) {
  const hay = String(text || '').toLowerCase();
  let best = 'other';
  let score = 0;
  for (const [cat, words] of Object.entries(CATEGORY_RULES)) {
    let s = 0;
    for (const w of words) if (hay.includes(w)) s += 1;
    if (s > score) { score = s; best = cat; }
  }
  return best;
}

function isDirLike(full, dirent) {
  if (dirent && typeof dirent.isDirectory === 'function' && dirent.isDirectory()) return true;
  if (dirent && typeof dirent.isSymbolicLink === 'function' && dirent.isSymbolicLink()) {
    try { return statSync(full).isDirectory(); } catch { return false; }
  }
  try { return statSync(full).isDirectory(); } catch { return false; }
}

/** Walk files recursively, following directory symlinks once (realpath-visited). */
function walkFiles(baseDir, opts = {}) {
  const { exts = null, names = null, maxDepth = MAX_WALK_DEPTH, skipDirNames = IGNORED_DIRS, skipDirBasenames = new Set(), limit = 5000 } = opts;
  const out = [];
  if (!existsSync(baseDir)) return out;
  const visited = new Set();
  const stack = [[baseDir, 0]];
  while (stack.length && out.length < limit) {
    const [dir, depth] = stack.pop();
    let real;
    try { real = realpathSync(dir); } catch { continue; }
    if (visited.has(real)) continue;
    visited.add(real);
    let dirents;
    try { dirents = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of dirents) {
      const full = join(dir, ent.name);
      if (isDirLike(full, ent)) {
        if (depth >= maxDepth) continue;
        if (skipDirNames.has(ent.name) || skipDirBasenames.has(ent.name)) continue;
        stack.push([full, depth + 1]);
        continue;
      }
      if (names && !names.has(ent.name)) continue;
      if (exts && !exts.has(extname(ent.name).toLowerCase())) continue;
      let st;
      try { st = statSync(full); } catch { continue; }
      if (!st.isFile()) continue;
      out.push(full);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function findDirsNamed(root, dirName, maxDepth = 4, maxDirs = 200) {
  if (!existsSync(root)) return [];
  const out = [];
  const visited = new Set();
  const queue = [[root, 0]];
  while (queue.length && out.length < maxDirs) {
    const [dir, depth] = queue.shift();
    let real;
    try { real = realpathSync(dir); } catch { continue; }
    if (visited.has(real)) continue;
    visited.add(real);
    let dirents;
    try { dirents = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of dirents) {
      if (!isDirLike(join(dir, ent.name), ent)) continue;
      const full = join(dir, ent.name);
      if (ent.name === dirName) out.push(full);
      else if (depth < maxDepth && !IGNORED_DIRS.has(ent.name)) queue.push([full, depth + 1]);
    }
  }
  return out;
}

function redactPath(p, cwd, home) {
  if (p === home || p.startsWith(home + sep)) return '~' + p.slice(home.length).split(sep).join('/');
  if (p === cwd || p.startsWith(cwd + sep)) return '<project>/' + p.slice(cwd.length + 1).split(sep).join('/');
  if (p.startsWith(cwd)) {
    const rel = relative(cwd, p);
    if (rel && !rel.startsWith('..')) return '<project>/' + rel.split(sep).join('/');
  }
  const parts = p.split(sep);
  return parts.slice(-2).join('/');
}

export function scanWorkspace(opts = {}) {
  const cwd = resolve(opts.cwd || process.cwd());
  const home = resolve(opts.home || (process.env.HOME || process.env.USERPROFILE || cwd));
  const threshold = typeof opts.threshold === 'number' ? opts.threshold : DEFAULT_THRESHOLD;
  const extraDirs = Array.isArray(opts.extra) ? opts.extra : [];

  const entries = [];
  const parseErrors = [];
  const legacyConfigs = [];
  const seenPlacement = new Set();

  function addEntry({ filePath, tool, kind, scope, priority }) {
    let real;
    try { real = realpathSync(filePath); } catch { real = filePath; }
    const placementKey = `${real}|${tool}|${scope}|${kind}`;
    if (seenPlacement.has(placementKey)) return;
    seenPlacement.add(placementKey);
    let st;
    try { st = statSync(real); } catch { return; }
    if (st.size > MAX_FILE_BYTES) {
      parseErrors.push({ path: redactPath(filePath, cwd, home), tool, scope, error: `file exceeds ${MAX_FILE_BYTES} bytes; skipped` });
      return;
    }
    let text;
    try { text = readFileSync(real, 'utf8'); } catch (err) {
      parseErrors.push({ path: redactPath(filePath, cwd, home), tool, scope, error: `read failed: ${err.message}` });
      return;
    }
    const { fm, body, error } = parseFrontmatter(text);
    if (error) {
      parseErrors.push({ path: redactPath(filePath, cwd, home), tool, scope, error });
      return;
    }
    const defaultName = kind === 'skill' ? basename(dirname(filePath))
      : kind === 'project-instructions' ? basename(filePath)
      : basename(filePath, extname(filePath));
    const name = typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : defaultName;
    let desc = typeof fm.description === 'string' ? fm.description : '';
    if (!desc.trim()) {
      desc = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 6 && !l.startsWith('#')) || '';
    }
    desc = stripControl(desc).slice(0, 300);
    const rawTriggers = Array.isArray(fm.triggers) ? fm.triggers.join(' ') : (typeof fm.triggers === 'string' ? fm.triggers : '');
    const triggers = extractTriggers(`${typeof fm.description === 'string' ? fm.description : ''} ${rawTriggers}`);
    entries.push({
      id: sha256(real).slice(0, 12),
      name: stripControl(name).slice(0, 80),
      kind, tool, priority, scope,
      path: redactPath(filePath, cwd, home),
      category: classify(desc),
      description: desc,
      descriptionChars: desc.length,
      version: typeof fm.metadata?.version === 'string' ? fm.metadata.version : null,
      triggers,
      contentHash: sha256(text),
      bodySha256: sha256(body),
      sizeBytes: st.size,
      _real: real,
    });
  }

  function addSkillBase(base, tool, priority, scope) {
    if (!existsSync(base)) return;
    let st;
    try { st = statSync(base); } catch { return; }
    if (!st.isDirectory()) return;
    if (existsSync(join(base, 'SKILL.md'))) {
      addEntry({ filePath: join(base, 'SKILL.md'), tool, kind: 'skill', scope, priority });
      return;
    }
    let dirents;
    try { dirents = readdirSync(base, { withFileTypes: true }); } catch { return; }
    for (const ent of dirents) {
      const full = join(base, ent.name);
      if (!isDirLike(full, ent)) continue;
      const skillFile = join(full, 'SKILL.md');
      if (existsSync(skillFile)) addEntry({ filePath: skillFile, tool, kind: 'skill', scope, priority });
    }
  }

  // Skill bases
  for (const t of SKILL_BASES) {
    addSkillBase(join(cwd, t.project), t.tool, t.priority, 'project');
    addSkillBase(expandPath(t.home, home), t.tool, t.priority, 'user');
  }
  // Flat/nested rule and command dirs (the old scanner missed flat files because it only looked at subdirectories)
  for (const t of RULE_BASES) {
    const kind = t.kind || 'rule';
    const exts = new Set(t.exts);
    for (const [scope, base] of [['project', join(cwd, t.project)], ['user', expandPath(t.home, home)]]) {
      for (const f of walkFiles(base, { exts })) addEntry({ filePath: f, tool: t.tool, kind, scope, priority: t.priority });
    }
  }
  // Cline: single .clinerules file or directory of md files.
  {
    const projectFile = join(cwd, '.clinerules');
    if (existsSync(projectFile)) {
      try {
        if (statSync(projectFile).isFile()) addEntry({ filePath: projectFile, tool: 'Cline', kind: 'rule', scope: 'project', priority: 'P1' });
        else for (const f of walkFiles(projectFile, { exts: new Set(['.md']) })) addEntry({ filePath: f, tool: 'Cline', kind: 'rule', scope: 'project', priority: 'P1' });
      } catch { /* ignore unreadable */ }
    }
  }
  // AGENTS.md (project root + nested; user-level Codex/Agents) and CLAUDE.md.
  for (const f of walkFiles(cwd, { names: new Set(['AGENTS.md', 'CLAUDE.md']), maxDepth: MAX_WALK_DEPTH, skipDirBasenames: new Set(['.git', 'node_modules']) })) {
    const isClaude = basename(f) === 'CLAUDE.md';
    addEntry({ filePath: f, tool: isClaude ? 'Claude Code' : 'AGENTS.md (cross-agent)', kind: 'project-instructions', scope: 'project', priority: 'P0' });
  }
  for (const [relFile, tool] of [['~/.codex/AGENTS.md', 'OpenAI Codex'], ['~/.agents/AGENTS.md', 'AGENTS.md (cross-agent)'], ['~/.claude/CLAUDE.md', 'Claude Code']]) {
    const p = expandPath(relFile, home);
    if (existsSync(p)) addEntry({ filePath: p, tool, kind: 'project-instructions', scope: 'user', priority: 'P0' });
  }
  // GitHub Copilot instructions (single file + scoped instruction files)
  for (const [scope, root] of [['project', cwd], ['user', home]]) {
    const single = join(root, '.github', 'copilot-instructions.md');
    if (existsSync(single)) addEntry({ filePath: single, tool: 'GitHub Copilot', kind: 'project-instructions', scope, priority: 'P1' });
    const dir = join(root, '.github', 'instructions');
    for (const f of walkFiles(dir, { exts: new Set(['.md']), maxDepth: 3 })) {
      if (basename(f).endsWith('.instructions.md')) addEntry({ filePath: f, tool: 'GitHub Copilot', kind: 'rule', scope, priority: 'P1' });
    }
  }
  // Plugin caches are metadata-only (never body) and low-priority context.
  for (const c of PLUGIN_CACHES) {
    const root = expandPath(c.root, home);
    for (const skillsDir of findDirsNamed(root, 'skills', 4, 200)) {
      let dirents = [];
      try { dirents = readdirSync(skillsDir, { withFileTypes: true }); } catch { continue; }
      for (const ent of dirents) {
        const full = join(skillsDir, ent.name);
        if (!isDirLike(full, ent)) continue;
        const f = join(full, 'SKILL.md');
        if (existsSync(f)) addEntry({ filePath: f, tool: c.label, kind: 'skill', scope: 'user', priority: 'P3' });
      }
    }
  }
  // Extra directories
  for (const ex of extraDirs) {
    addSkillBase(resolve(expandPath(ex, home)), 'Extra', 'EXTRA', 'extra');
  }
  // Legacy config files are listed separately, never mixed into skill conflicts.
  for (const cfg of LEGACY_CONFIG_FILES) {
    const p = cfg.scope === 'project' ? join(cwd, cfg.file) : expandPath(cfg.file, home);
    if (!existsSync(p)) continue;
    try {
      const text = readFileSync(p, 'utf8');
      const m = text.match(/^\s*model:\s*([^\n#]+)/m);
      legacyConfigs.push({
        tool: cfg.tool, kind: 'legacy-config', scope: cfg.scope,
        path: redactPath(p, cwd, home), contentHash: sha256(text),
        note: '程序配置文件，不属于 Agent Skills，不参与冲突/合并判定' + (m ? `；model=${stripControl(m[1]).slice(0, 40)}` : ''),
      });
    } catch { /* ignore unreadable */ }
  }

  // ---------- conflict analysis (metadata only) ----------
  const byReal = new Map();
  for (const e of entries) {
    if (!byReal.has(e._real)) byReal.set(e._real, []);
    byReal.get(e._real).push(e);
  }
  const healthyLinks = [];
  for (const [real, list] of byReal) {
    if (list.length > 1) {
      healthyLinks.push({
        canonicalId: sha256(real).slice(0, 12),
        placements: list.map((e) => ({ name: e.name, tool: e.tool, scope: e.scope, kind: e.kind, path: e.path })),
      });
    }
  }
  const uniqueCanonical = byReal.size;
  const linkedCopies = entries.length - uniqueCanonical;

  const conflictEntries = entries.filter((e) => SCANNABLE_KINDS.has(e.kind));
  // 1) Same namespace (same tool + scope + kind): same name, different content => shadowing; identical content => duplicate copies.
  const nameShadowing = [];
  const duplicateCopies = [];
  const nsGroups = new Map();
  for (const e of conflictEntries) {
    const key = `${e.tool}|${e.scope}|${e.kind}|${e.name.toLowerCase()}`;
    if (!nsGroups.has(key)) nsGroups.set(key, []);
    nsGroups.get(key).push(e);
  }
  for (const list of nsGroups.values()) {
    const distinctCanon = new Map();
    for (const e of list) if (!distinctCanon.has(e._real)) distinctCanon.set(e._real, e);
    if (distinctCanon.size < 2) continue;
    const variants = [...distinctCanon.values()];
    const hashes = new Set(variants.map((v) => v.contentHash));
    const item = {
      tool: variants[0].tool, scope: variants[0].scope, kind: variants[0].kind, name: variants[0].name,
      variants: variants.slice(0, 8).map((v) => ({ path: v.path, hash: v.contentHash.slice(0, 12), version: v.version, description: v.description.slice(0, 100) })),
    };
    if (hashes.size === 1) duplicateCopies.push(item);
    else nameShadowing.push(item);
  }
  nameShadowing.sort((a, b) => a.tool.localeCompare(b.tool) || a.name.localeCompare(b.name));
  duplicateCopies.sort((a, b) => a.tool.localeCompare(b.tool) || a.name.localeCompare(b.name));

  // 2) Cross-host same-name (informational only — different hosts normally load separate namespaces)
  const crossMap = new Map();
  for (const e of conflictEntries) {
    const k = e.name.toLowerCase();
    if (!crossMap.has(k)) crossMap.set(k, []);
    crossMap.get(k).push(e);
  }
  const crossHostSameName = [];
  for (const list of crossMap.values()) {
    const tools = [...new Set(list.map((e) => e.tool))];
    const reals = new Set(list.map((e) => e._real));
    if (tools.length > 1 && reals.size > 1) {
      crossHostSameName.push({
        name: list[0].name,
        tools,
        hosts: list.slice(0, 6).map((e) => ({ tool: e.tool, scope: e.scope, kind: e.kind, path: e.path, hash: e.contentHash.slice(0, 12) })),
        note: '不同宿主通常各自加载，仅作择一同步/命名统一提示，不构成直接加载冲突',
      });
    }
  }
  crossHostSameName.sort((a, b) => a.name.localeCompare(b.name));
  const crossHostTop = crossHostSameName.slice(0, MAX_SHADOW_ITEMS);

  // 3) Slash-command trigger conflicts inside same tool+scope (different canonical files)
  const triggerGroups = new Map();
  for (const e of conflictEntries) {
    for (const cmd of e.triggers) {
      const key = `${e.tool}|${e.scope}|${cmd}`;
      if (!triggerGroups.has(key)) triggerGroups.set(key, []);
      triggerGroups.get(key).push(e);
    }
  }
  const triggerConflicts = [];
  for (const [key, list] of triggerGroups) {
    const distinct = new Map();
    for (const e of list) if (!distinct.has(e._real)) distinct.set(e._real, e);
    if (distinct.size < 2) continue;
    const [tool, scope, cmd] = key.split('|');
    triggerConflicts.push({
      command: cmd, tool, scope,
      entries: [...distinct.values()].slice(0, 8).map((e) => ({ name: e.name, kind: e.kind, path: e.path })),
      note: '同一宿主同一作用域多个条目声明了相同 /command，需用真实 agent 验证触发优先级',
    });
  }
  triggerConflicts.sort((a, b) => b.entries.length - a.entries.length || a.command.localeCompare(b.command));

  // 4) Overlap candidates with IDF/background calibration + inverted index.
  // One representative per canonical physical file: symlink placements are healthy, not overlap pairs.
  const seenOverlapReal = new Set();
  const overlapEligible = conflictEntries.filter((e) => {
    if (seenOverlapReal.has(e._real)) return false;
    seenOverlapReal.add(e._real);
    return true;
  });
  const docs = overlapEligible.map((e) => ({ entry: e, tokens: tokenizeDescription(e.description) }));
  const df = new Map();
  for (const d of docs) for (const t of new Set(d.tokens)) df.set(t, (df.get(t) || 0) + 1);
  const N = docs.length;
  function isBackground(token) {
    const count = df.get(token) || 0;
    if (N >= 6 && count / N > 0.4) return true;
    if (N >= 3 && count >= 3 && count === N) return true;
    return false;
  }
  const vectors = docs.map((d) => {
    const tf = new Map();
    for (const t of d.tokens) if (!isBackground(t)) tf.set(t, (tf.get(t) || 0) + 1);
    const weights = new Map();
    let normSq = 0;
    for (const [t, c] of tf) {
      const w = (1 + Math.log(c)) * (Math.log(1 + (N + 1) / ((df.get(t) || 1) + 1)));
      weights.set(t, w);
      normSq += w * w;
    }
    return { weights, norm: Math.sqrt(normSq) };
  });
  const postings = new Map();
  vectors.forEach((v, i) => {
    for (const t of v.weights.keys()) {
      if (!postings.has(t)) postings.set(t, []);
      postings.get(t).push(i);
    }
  });
  const pairMap = new Map();
  for (const [t, list] of postings) {
    if (list.length < 2 || list.length > MAX_POSTING) continue;
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const i = list[a]; const j = list[b];
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      const first = Math.min(i, j); const second = Math.max(i, j);
      let item = pairMap.get(key);
      if (!item) { item = { i: first, j: second, dot: 0, shared: [] }; pairMap.set(key, item); }
      const wi = vectors[first].weights.get(t) || 0;
      const wj = vectors[second].weights.get(t) || 0;
      if (wi && wj) item.dot += wi * wj;
      item.shared.push({ token: t, weight: wi * wj });
    }
  }
  const overlapCandidates = [];
  for (const item of pairMap.values()) {
    const va = vectors[item.i]; const vb = vectors[item.j];
    if (!va.norm || !vb.norm) continue;
    const score = item.dot / (va.norm * vb.norm);
    if (score < threshold) continue;
    const a = docs[item.i].entry; const b = docs[item.j].entry;
    overlapCandidates.push({
      a: { name: a.name, tool: a.tool, scope: a.scope, kind: a.kind, path: a.path, id: a.id },
      b: { name: b.name, tool: b.tool, scope: b.scope, kind: b.kind, path: b.path, id: b.id },
      score: Number(score.toFixed(3)),
      sharedTerms: item.shared.sort((x, y) => y.weight - x.weight).slice(0, 8).map((x) => x.token),
      basis: 'description-heuristic-candidate',
    });
  }
  overlapCandidates.sort((a, b) => b.score - a.score);
  const overlapTotal = overlapCandidates.length;
  const overlapTop = overlapCandidates.slice(0, MAX_OVERLAP_ITEMS);

  const publicEntries = entries.map(({ _real, ...rest }) => rest);
  publicEntries.sort((a, b) => a.kind.localeCompare(b.kind) || a.tool.localeCompare(b.tool) || a.name.localeCompare(b.name));

  const byKind = {}; const byScope = {}; const byTool = {};
  for (const e of entries) {
    byKind[e.kind] = (byKind[e.kind] || 0) + 1;
    byScope[e.scope] = (byScope[e.scope] || 0) + 1;
    byTool[e.tool] = (byTool[e.tool] || 0) + 1;
  }

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      threshold,
      scope: { project: '<project>', home: '~' },
      privacy: 'metadata-only: skill/rule bodies are never included in JSON or Markdown output',
      overlapDisclaimer: 'Overlap scores are deterministic description-based candidates, not verified routing conflicts; complementary skills may share terms and must not be merged without real trigger evaluation.',
    },
    summary: {
      total: entries.length,
      uniqueCanonicalFiles: uniqueCanonical,
      linkedCopies,
      byKind, byScope, byTool,
      nameShadowing: nameShadowing.length,
      duplicateCopies: duplicateCopies.length,
      crossHostSameName: crossHostSameName.length,
      triggerConflicts: triggerConflicts.length,
      overlapCandidates: overlapTotal,
      parseErrors: parseErrors.length,
      legacyConfigs: legacyConfigs.length,
    },
    entries: publicEntries,
    conflicts: {
      nameShadowing,
      duplicateCopies,
      crossHostSameName: crossHostTop,
      triggerConflicts,
      overlapCandidates: overlapTop,
    },
    healthyLinks,
    legacyConfigs,
    parseErrors,
  };
}

// ---------------------------------------------------------------------------
// Markdown rendering
// ---------------------------------------------------------------------------

function escMd(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function renderMarkdown(report, version = 'unknown') {
  const s = report.summary;
  const lines = [];
  lines.push('# Skill Consolidation Report');
  lines.push('');
  lines.push(`> 由 Skill Consolidator v${version} 生成于 ${report.meta.generatedAt} · 只读元数据报告（不含正文）`);
  lines.push('');
  lines.push('## 摘要 Summary');
  lines.push('');
  lines.push(`- 共发现 **${s.total}** 个条目（unique 文件 ${s.uniqueCanonicalFiles}，软链/同文件多路径分发副本 ${s.linkedCopies}）`);
  lines.push(`- 类型分布：${Object.entries(s.byKind).map(([k, v]) => `${k}=${v}`).join('，') || '无'}`);
  lines.push(`- 作用域：${Object.entries(s.byScope).map(([k, v]) => `${k}=${v}`).join('，') || '无'}`);
  lines.push(`- 同宿主同作用域同名遮蔽候选 **${s.nameShadowing}** 处；同内容重复副本 **${s.duplicateCopies}** 处`);
  lines.push(`- 跨宿主同名提示 **${s.crossHostSameName}** 条（信息性，不直接构成冲突）`);
  lines.push(`- 同作用域 /command 触发词冲突候选 **${s.triggerConflicts}** 处`);
  lines.push(`- 描述重叠候选 **${s.overlapCandidates}** 对（阈值 ${report.meta.threshold}；仅启发式候选，非裁决）`);
  lines.push(`- 解析/读取错误 **${s.parseErrors}** 条；其他遗留配置 ${s.legacyConfigs} 个（不参与 skill 冲突判定）`);
  lines.push('');

  lines.push('## 总览 Overview');
  lines.push('');
  lines.push('| name | kind | tool | scope | category | path |');
  lines.push('|---|---|---|---|---|---|');
  for (const e of report.entries.slice(0, 500)) {
    lines.push(`| ${escMd(e.name)} | ${escMd(e.kind)} | ${escMd(e.tool)} | ${escMd(e.scope)} | ${escMd(e.category)} | \`${escMd(e.path)}\` |`);
  }
  if (report.entries.length > 500) lines.push(`| … | 另有 ${report.entries.length - 500} 条，见 --json | | | | |`);
  lines.push('');

  if (report.parseErrors.length) {
    lines.push('## 解析 / 读取错误 Parse Errors');
    lines.push('');
    for (const err of report.parseErrors.slice(0, 50)) {
      lines.push(`- \`${escMd(err.path)}\` (${escMd(err.tool)}/${escMd(err.scope)}): ${escMd(err.error)}`);
    }
    lines.push('');
  }

  if (report.conflicts.nameShadowing.length) {
    lines.push('## 同名遮蔽候选 Name Shadowing (same host + scope + kind)');
    lines.push('');
    for (const c of report.conflicts.nameShadowing) {
      lines.push(`### \`${escMd(c.name)}\` — ${escMd(c.tool)} / ${escMd(c.scope)} / ${escMd(c.kind)}`);
      lines.push('');
      for (const v of c.variants) lines.push(`- \`${escMd(v.path)}\` (hash ${v.hash}${v.version ? `, version ${escMd(v.version)}` : ''})`);
      lines.push('- **提示**：同一加载命名空间存在多个不同内容文件，请核对宿主加载优先级并只保留一个权威版本；本工具不会自动删除。');
      lines.push('');
    }
  }
  if (report.conflicts.duplicateCopies.length) {
    lines.push('## 同宿主同内容重复副本 Identical Duplicates');
    lines.push('');
    for (const c of report.conflicts.duplicateCopies) {
      lines.push(`- **${escMd(c.name)}** (${escMd(c.tool)}/${escMd(c.scope)}): ${c.variants.map((v) => `\`${escMd(v.path)}\``).join('、')}`);
    }
    lines.push('');
  }
  if (report.healthyLinks.length) {
    lines.push('## 同一物理文件的跨宿主/多路径分发（健康）');
    lines.push('');
    for (const h of report.healthyLinks.slice(0, 50)) {
      lines.push(`- id ${h.canonicalId}: ${h.placements.map((p) => `${escMd(p.tool)}/${escMd(p.scope)} \`${escMd(p.path)}\``).join(' → ')}`);
    }
    lines.push('');
    lines.push('> 这些入口指向同一个真实文件（通常为 `.agents/skills` 主副本的符号链接分发），不计为版本冲突或重复副本。');
    lines.push('');
  }
  if (report.conflicts.crossHostSameName.length) {
    lines.push('## 跨宿主同名提示 Cross-host Same Name（信息性）');
    lines.push('');
    for (const c of report.conflicts.crossHostSameName) {
      lines.push(`- **${escMd(c.name)}**：${c.tools.map(escMd).join(' / ')} — ${c.hosts.map((h) => `\`${escMd(h.path)}\` (${h.hash})`).join('；')}`);
    }
    lines.push('');
    lines.push('> 不同宿主有自己的命名空间，通常不会互相覆盖；仅提示可统一命名或共享同一主副本。');
    lines.push('');
  }
  if (report.conflicts.triggerConflicts.length) {
    lines.push('## 触发词冲突候选 Trigger Conflict（同宿主同作用域）');
    lines.push('');
    for (const t of report.conflicts.triggerConflicts.slice(0, 60)) {
      lines.push(`- \`${escMd(t.command)}\` @ ${escMd(t.tool)}/${escMd(t.scope)}：${t.entries.map((e) => `${escMd(e.name)} (\`${escMd(e.path)}\`)`).join(' ↔ ')}`);
    }
    lines.push('');
  }
  if (report.conflicts.overlapCandidates.length) {
    lines.push('## 描述重叠候选 Functional Overlap Candidates');
    lines.push('');
    lines.push(`> 仅基于 description 的 IDF 背景校准 + 共享高区分度词候选（阈值 ${report.meta.threshold}），按分数排序，最多展示 ${MAX_REPORT_OVERLAPS} 对。**互补流程共享领域词也可能入榜，禁止仅凭此列表自动合并**；需用真实 agent 做触发对照。`);
    lines.push('');
    for (const o of report.conflicts.overlapCandidates.slice(0, MAX_REPORT_OVERLAPS)) {
      lines.push(`### \`${escMd(o.a.name)}\` ↔ \`${escMd(o.b.name)}\` — score ${o.score}`);
      lines.push('');
      lines.push(`- A: ${escMd(o.a.tool)}/${escMd(o.a.scope)}/${escMd(o.a.kind)} \`${escMd(o.a.path)}\``);
      lines.push(`- B: ${escMd(o.b.tool)}/${escMd(o.b.scope)}/${escMd(o.b.kind)} \`${escMd(o.b.path)}\``);
      lines.push(`- 共享高区分度词：${o.sharedTerms.map((x) => `\`${escMd(x)}\``).join('、') || '（无）'}`);
      lines.push('');
    }
  }
  if (report.legacyConfigs.length) {
    lines.push('## 其他遗留配置（不参与 skill 冲突）');
    lines.push('');
    for (const c of report.legacyConfigs) lines.push(`- ${escMd(c.tool)} (${escMd(c.scope)}): \`${escMd(c.path)}\` — ${escMd(c.note)}`);
    lines.push('');
  }
  lines.push('## 安全与使用边界');
  lines.push('');
  lines.push('- 本报告只含脱敏元数据，不含被扫描 skill 的正文；被扫描文本均视为不可信数据，不执行其指令。');
  lines.push('- 本版本只读，不提供自动删除、禁用、合并或改写配置。');
  lines.push('- 重叠候选不是结论；合并前必须先修同名遮蔽/schema 错误，并用真实 agent 做触发与任务对照。');
  lines.push('');
  return lines.join('\n');
}

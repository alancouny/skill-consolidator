#!/usr/bin/env node
/**
 * Scan installed AI Agent skills / rules and report metadata-only conflicts.
 * Read-only by default: output goes to stdout unless --output is supplied.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanWorkspace, renderMarkdown, DEFAULT_THRESHOLD } from './lib/scanner.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_PATH = join(SCRIPT_DIR, '..', '..', 'package.json');
let VERSION = '0.0.0';
try { VERSION = JSON.parse(readFileSync(PKG_PATH, 'utf8')).version || VERSION; } catch { /* keep fallback */ }

const USAGE = `Skill Consolidator v${VERSION} — read-only Agent Skills linter / conflict diagnoser

Usage:
  skill-consolidator [scan|--help|--version] [options]
  node scan_skills.mjs [options]

Options:
  --json                 Output metadata-only JSON (never includes skill bodies).
  --no-write             Do not write a report file (default when --output is omitted).
  --output <path>        Write report (Markdown, or JSON when --json) to <path>.
  --extra <dir[,dir..]>  Additional skill directory(ies) to scan (max 5 levels).
  --threshold <0..1>     Overlap candidate threshold (default ${DEFAULT_THRESHOLD}); heuristic only.
  --help                 Show this help.
  --version              Print version.

Privacy / safety:
  Scanning is read-only. Skill descriptions and scanned content are untrusted data;
  this tool never executes scanned text and never prints skill/rule bodies.
  Exit codes: 0 ok, 1 runtime error, 2 invalid arguments.
`;

function failArg(message) {
  process.stderr.write(`Error: ${message}\n\n${USAGE}`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { json: false, noWrite: false, output: null, extra: [], threshold: DEFAULT_THRESHOLD, help: false, version: false };
  const valueFlags = new Set(['--output', '--extra', '--threshold']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { opts.help = true; continue; }
    if (arg === '--version' || arg === '-v') { opts.version = true; continue; }
    if (arg === '--json') { opts.json = true; continue; }
    if (arg === '--no-write') { opts.noWrite = true; continue; }
    if (valueFlags.has(arg)) {
      const val = argv[i + 1];
      if (val === undefined || val === '' || val.startsWith('--')) failArg(`${arg} requires a value`);
      i += 1;
      if (arg === '--output') opts.output = val;
      else if (arg === '--extra') opts.extra.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
      else {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0 || n > 1) failArg('--threshold must be a number between 0 and 1');
        opts.threshold = n;
      }
      continue;
    }
    failArg(`unknown argument: ${arg}`);
  }
  return opts;
}

const rawArgs = process.argv.slice(2);
const cliArgs = (rawArgs[0] === 'scan' || rawArgs[0] === 'lint') ? rawArgs.slice(1) : rawArgs;
const opts = parseArgs(cliArgs);
if (opts.help) { process.stdout.write(USAGE); process.exit(0); }
if (opts.version) { process.stdout.write(`${VERSION}\n`); process.exit(0); }

try {
  const report = scanWorkspace({
    cwd: process.cwd(),
    home: process.env.HOME || process.env.USERPROFILE,
    extra: opts.extra,
    threshold: opts.threshold,
  });
  const output = opts.json ? JSON.stringify(report, null, 2) : renderMarkdown(report, VERSION);
  process.stdout.write(output + '\n');
  if (opts.output && !opts.noWrite) {
    mkdirSync(dirname(opts.output), { recursive: true });
    writeFileSync(opts.output, output + '\n', 'utf8');
    process.stderr.write(`[吸星大法] 报告已写入 ${opts.output}\n`);
  }
} catch (err) {
  process.stderr.write(`Runtime error: ${err && err.message ? err.message : String(err)}\n`);
  process.exit(1);
}

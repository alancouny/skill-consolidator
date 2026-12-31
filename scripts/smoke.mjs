#!/usr/bin/env node
/**
 * Cross-platform smoke test for the scanner.
 * Uses an isolated temporary HOME so local skills never affect CI results.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const scanner = join(root, 'skill-consolidator', 'scripts', 'scan_skills.mjs');
const fakeHome = mkdtempSync(join(tmpdir(), 'sc-smoke-'));

try {
  const result = spawnSync(process.execPath, [scanner, '--json', '--no-write'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
  });
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout || `scanner exited with ${result.status}`);
    process.exit(1);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    console.error('scanner did not return valid JSON');
    process.exit(1);
  }
  if (!parsed.summary || typeof parsed.summary.total !== 'number') {
    console.error('scanner JSON missing numeric summary.total');
    process.exit(1);
  }
  console.log(`smoke OK: ${parsed.summary.total} entries scanned`);
} finally {
  rmSync(fakeHome, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/prebuild-clean.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'inrcy-prebuild-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'tsconfig.tsbuildinfo'), 'stale');
  return cwd;
}

function clean(cwd, keep) {
  const env = { ...process.env };
  if (keep === undefined) delete env.INRCY_KEEP_NEXT_CACHE;
  else env.INRCY_KEEP_NEXT_CACHE = keep;
  execFileSync(process.execPath, [script], { cwd, env });
}

test('prebuild removes the entire previous build by default', t => {
  const cwd = fixture(t);
  mkdirSync(join(cwd, '.next/cache'), { recursive: true });
  clean(cwd);
  assert.deepEqual(readdirSync(cwd), []);
});

test('CI opt-in preserves only the restored cache and its contents', t => {
  const cwd = fixture(t);
  mkdirSync(join(cwd, '.next/cache'), { recursive: true });
  writeFileSync(join(cwd, '.next/cache/entry'), 'warm');
  mkdirSync(join(cwd, '.next/server'));
  writeFileSync(join(cwd, '.next/BUILD_ID'), 'stale');
  clean(cwd, '1');
  assert.deepEqual(readdirSync(cwd), ['.next']);
  assert.deepEqual(readdirSync(join(cwd, '.next')), ['cache']);
  assert.equal(readFileSync(join(cwd, '.next/cache/entry'), 'utf8'), 'warm');
});

test('a regular file named cache is removed even with the CI opt-in', t => {
  const cwd = fixture(t);
  mkdirSync(join(cwd, '.next'));
  writeFileSync(join(cwd, '.next/cache'), 'stale');
  clean(cwd, '1');
  assert.deepEqual(readdirSync(cwd), []);
});

for (const link of ['.next', '.next/cache']) {
  test(`CI cleanup unlinks ${link} without touching its target`, t => {
    const cwd = fixture(t);
    const target = join(cwd, 'untouched');
    mkdirSync(join(target, 'cache'), { recursive: true });
    writeFileSync(join(target, 'marker'), 'safe');
    if (link === '.next/cache') mkdirSync(join(cwd, '.next'));
    symlinkSync(target, join(cwd, link), process.platform === 'win32' ? 'junction' : 'dir');
    clean(cwd, '1');
    assert.deepEqual(readdirSync(cwd), ['untouched']);
    assert.equal(readFileSync(join(target, 'marker'), 'utf8'), 'safe');
  });
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/view-velocity.js', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function run(args, env = {}) {
  const cleanEnv = { ...process.env, ...env };
  delete cleanEnv.YOUTUBE_API_KEY;
  if (env.YOUTUBE_API_KEY) cleanEnv.YOUTUBE_API_KEY = env.YOUTUBE_API_KEY;
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: cleanEnv });
}

test('--help prints usage', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage/);
  assert.match(r.stdout, /--days/);
});

test('--version prints the package version', () => {
  const r = run(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), pkg.version);
});

test('missing search terms is a usage error', () => {
  const r = run([], { YOUTUBE_API_KEY: 'k' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /search terms/);
});

test('missing API key is a usage error', () => {
  const r = run(['lofi']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /YOUTUBE_API_KEY/);
});

test('bad option values are usage errors', () => {
  assert.equal(run(['lofi', '--max', '80'], { YOUTUBE_API_KEY: 'k' }).status, 2);
  assert.equal(run(['lofi', '--days', '0'], { YOUTUBE_API_KEY: 'k' }).status, 2);
  assert.equal(run(['lofi', '--sort', 'magic'], { YOUTUBE_API_KEY: 'k' }).status, 2);
  assert.equal(run(['lofi', '--nope'], { YOUTUBE_API_KEY: 'k' }).status, 2);
});

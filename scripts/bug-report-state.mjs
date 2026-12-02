#!/usr/bin/env node
// Decodes the saved-game snapshot from a player bug report (the first
// comment on a "[Bug report]" issue) into JSON: { config, state, table },
// the same shape the app keeps in localStorage (src/ui/savedGame.ts).
//
//   node scripts/bug-report-state.mjs comment.txt > state.json
//
// The file may hold the whole comment or just the base64 text. A state from an older build is brought to today's
// shape on the way out (scripts/set-prep/migrate-json.ts, migrateState; --raw skips it).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const raw = process.argv.includes('--raw');
const file = process.argv.slice(2).find(a => a !== '--raw');
if (!file) {
  console.error('Usage: node scripts/bug-report-state.mjs <file with the snapshot comment>');
  process.exit(1);
}
const text = readFileSync(file, 'utf8');
const base64 = text
  .split('\n')
  .filter(line => /^[A-Za-z0-9+/=]+$/.test(line.trim()))
  .join('');
const json = gunzipSync(Buffer.from(base64, 'base64')).toString('utf8');
if (raw) process.stdout.write(JSON.stringify(JSON.parse(json), null, 2) + '\n');
else {
  const migrate = new URL('./set-prep/migrate-json.ts', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'bug-report-'));
  const tmp = join(dir, 'state.json');
  writeFileSync(tmp, json);
  try {
    process.stdout.write(execFileSync('npx', ['vite-node', migrate, tmp], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

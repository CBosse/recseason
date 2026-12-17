import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

async function copiedFiles() {
  const copied = new Set();
  for (const line of (await readFile(join(root, 'Dockerfile'), 'utf8')).split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] !== 'COPY') continue;
    for (const source of parts.slice(1, -1)) {
      if (source.endsWith('/')) for (const file of await readdir(join(root, source))) copied.add(normalize(join(source, file)));
      else copied.add(normalize(source));
    }
  }
  return copied;
}

async function reachable(entries) {
  const seen = new Set(), queue = [...entries];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await readFile(join(root, file), 'utf8');
    for (const [, specifier] of source.matchAll(/(?:import|export)\s[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      if (specifier) queue.push(normalize(relative(root, join(root, dirname(file), specifier))));
    }
  }
  return seen;
}

test('every module the league service loads is copied into its image and allowed by .dockerignore', async () => {
  const servers = (await readdir(join(root, 'server'))).filter(file => file.endsWith('.mjs')).map(file => join('server', file));
  const needed = await reachable(['scripts/serve-reminders.mjs', ...servers]);
  const copied = await copiedFiles();
  const ignore = await readFile(join(root, '.dockerignore'), 'utf8');
  for (const file of needed) {
    assert.ok(copied.has(file), `${file} is loaded by the league service but the Dockerfile does not copy it`);
    if (!file.startsWith('server/')) assert.ok(ignore.split('\n').includes(`!${file}`), `${file} must be allowed in .dockerignore`);
  }
});

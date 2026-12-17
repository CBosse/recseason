import test from 'node:test';
import assert from 'node:assert/strict';
import { createReporter, errorReport, releaseFrom, reportId, reportsPerDay, scrubMessage } from '../error-reports.mjs';

const base = { where: 'database', path: '/recseason/', uid: 'u1', role: 'teamManager', release: 'dev' };

test('reports keep a short plain message and drop emails, tokens and query strings', () => {
  const message = scrubMessage(`Missing access for pat@example.com at https://x.test/a?token=abc#x with ${'a'.repeat(40)}\n\n done`);
  assert.equal(message, 'Missing access for [email] at https://x.test/a?[removed] with [id] done');
  assert.equal(scrubMessage('x'.repeat(500)).length <= 200, true);
  const report = errorReport({ ...base, error: Object.assign(new Error('Denied'), { code: 'permission-denied' }), path: '/recseason/?invite=1#t' });
  assert.deepEqual(report, { uid: 'u1', role: 'teamManager', where: 'database', code: 'permission-denied', message: 'Denied', path: '/recseason/', release: 'dev' });
  assert.equal(errorReport({ ...base, error: { code: 'bad code with spaces', message: '' } }).code, '');
  assert.equal(errorReport({ ...base, error: { message: '' } }).message, 'Unknown error');
  assert.equal(errorReport({ ...base, where: 'elsewhere', error: new Error('x') }), null);
  assert.equal(errorReport({ ...base, uid: '', error: new Error('x') }), null);
});

test('release comes from the immutable asset path', () => {
  assert.equal(releaseFrom('https://cbosse.github.io/recseason/assets/0123456789abcdef0123/app.js'), '0123456789abcdef0123');
  assert.equal(releaseFrom('http://localhost:8000/app.js'), 'dev');
  assert.equal(errorReport({ ...base, release: 'not-a-release', error: new Error('x') }).release, 'dev');
});

test('the reporter dedupes, skips used slots, caps reports per day and never throws', async () => {
  const writes = [], used = new Set([reportId('u1', 0, 0)]);
  const report = createReporter({ now: () => 0, write: async (id, entry) => {
    if (used.has(id)) throw Object.assign(new Error('exists'), { code: 'permission-denied' });
    used.add(id); writes.push([id, entry.message]);
  } });
  await report({ ...base, error: new Error('first') });
  await report({ ...base, error: new Error('first') });
  assert.deepEqual(writes, [['u1_0_1', 'first']]);
  for (let i = 0; i < 20; i++) await report({ ...base, error: new Error(`e${i}`) });
  assert.equal(writes.length, reportsPerDay - 1);
  const failing = createReporter({ write: async () => { throw new Error('offline'); } });
  await failing({ ...base, error: new Error('x') });
  let calls = 0;
  const stopsOnOtherErrors = createReporter({ write: async () => { calls++; throw Object.assign(new Error('x'), { code: 'unavailable' }); } });
  await stopsOnOtherErrors({ ...base, error: new Error('y') });
  assert.equal(calls, 1);
});

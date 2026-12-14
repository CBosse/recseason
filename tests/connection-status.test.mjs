import test from 'node:test';
import assert from 'node:assert/strict';
import { dbErrorMessage, connectTimeoutMessage, connectionNotice } from '../connection-status.mjs';

test('connection failures and offline devices get a connection message, not a rules message', () => {
  for (const code of ['unavailable', 'deadline-exceeded', 'cancelled', 'firestore/unavailable']) {
    assert.match(dbErrorMessage({ code }), /Check your connection/);
  }
  assert.match(dbErrorMessage({ code: 'permission-denied' }, { online: false }), /Check your connection/);
});

test('database codes become plain instructions with no internal terms', () => {
  const cases = { 'permission-denied': /don't have access/, unauthenticated: /Sign in again/, aborted: /changed this at the same time/,
    'failed-precondition': /Refresh and try again/, 'resource-exhausted': /Wait a moment/, 'not-found': /no longer exists/, internal: /Something went wrong/ };
  for (const [code, pattern] of Object.entries(cases)) {
    const message = dbErrorMessage({ code, message: 'raw internal text' });
    assert.match(message, pattern);
    assert.doesNotMatch(message, /Firestore|rules|raw internal text/i);
  }
});

test("the app's own validation messages pass through unchanged", () => {
  assert.equal(dbErrorMessage(new Error('Your session changed. Reopen this game.')), 'Your session changed. Reopen this game.');
  assert.match(dbErrorMessage(undefined), /Something went wrong/);
  assert.match(dbErrorMessage({}), /Something went wrong/);
});

test('slow loading and connection changes explain what happens next', () => {
  assert.match(connectTimeoutMessage({ online: true }), /Still connecting/);
  assert.match(connectTimeoutMessage({ online: false }), /offline/);
  assert.doesNotMatch(connectTimeoutMessage(), /rules/i);
  assert.deepEqual(connectionNotice(true), { message: 'Back online.', type: 'success' });
  assert.equal(connectionNotice(false).type, 'pending');
  assert.match(connectionNotice(false).message, /Keep this page open/);
});

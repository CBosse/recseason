import test from 'node:test';
import assert from 'node:assert/strict';
import { createPendingWrites } from '../pending-writes.mjs';

function manualTimers() {
  const timers = new Map(); let next = 1;
  return {
    setTimer: (fn) => { const id = next++; timers.set(id, fn); return id; },
    clearTimer: (id) => timers.delete(id),
    fire: () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
    size: () => timers.size,
  };
}
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const unloadEvent = () => ({ prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } });

test('closing the page is guarded only while a write is unacknowledged', async () => {
  const pending = createPendingWrites({ ...manualTimers() });
  const idle = unloadEvent();
  assert.equal(pending.guardUnload(idle), false);
  assert.equal(idle.prevented, false);
  const write = deferred();
  const tracked = pending.track(write.promise);
  const busy = unloadEvent();
  assert.equal(pending.guardUnload(busy), true);
  assert.equal(busy.prevented, true);
  assert.equal(busy.returnValue, '');
  write.resolve('saved');
  assert.equal(await tracked, 'saved');
  assert.equal(pending.count(), 0);
  assert.equal(pending.guardUnload(unloadEvent()), false);
});

test('a failed write releases the guard and still reports its error', async () => {
  const pending = createPendingWrites({ ...manualTimers() });
  const write = deferred();
  const tracked = pending.track(write.promise);
  write.reject(new Error('offline'));
  await assert.rejects(tracked, /offline/);
  assert.equal(pending.count(), 0);
});

test('a failed save is reported as failed, so the page never says it was saved', async () => {
  const timers = manualTimers(); const changes = [];
  const pending = createPendingWrites({ ...timers, onChange: change => changes.push(change) });
  const write = deferred();
  const tracked = pending.track(write.promise);
  timers.fire();
  write.reject(new Error('permission-denied'));
  await assert.rejects(tracked);
  assert.deepEqual(changes.at(-1), { count: 0, slow: true, failed: true });
});

test('a slow save is announced once, and its completion is announced after the last write', async () => {
  const timers = manualTimers(); const changes = [];
  const pending = createPendingWrites({ ...timers, onChange: change => changes.push(change) });
  const first = deferred(), second = deferred();
  const a = pending.track(first.promise), b = pending.track(second.promise);
  assert.equal(timers.size(), 1);
  timers.fire();
  assert.deepEqual(changes, [{ count: 2, slow: true, failed: false }]);
  first.resolve(); await a;
  assert.equal(changes.length, 1);
  second.resolve(); await b;
  assert.deepEqual(changes.at(-1), { count: 0, slow: true, failed: false });
});

test('a quick save clears its timer without a slow notice', async () => {
  const timers = manualTimers(); const changes = [];
  const pending = createPendingWrites({ ...timers, onChange: change => changes.push(change) });
  await pending.track(Promise.resolve());
  assert.equal(timers.size(), 0);
  assert.deepEqual(changes, [{ count: 0, slow: false, failed: false }]);
});

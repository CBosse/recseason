// Tracks writes the server has not acknowledged yet, so the page can warn before
// a closed tab drops an offline change.
export function createPendingWrites({ onChange = () => {}, slowAfterMs = 1500, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let count = 0;
  let slowTimer = null;
  let slow = false;
  let failed = false;
  const notify = () => onChange({ count, slow, failed });
  return {
    track(promise) {
      count += 1;
      if (count === 1) {
        slow = false;
        failed = false;
        slowTimer = setTimer(() => { slowTimer = null; if (count > 0) { slow = true; notify(); } }, slowAfterMs);
      }
      const settle = () => {
        count -= 1;
        if (count === 0) {
          if (slowTimer !== null) clearTimer(slowTimer);
          slowTimer = null;
          notify();
          slow = false;
        }
      };
      return Promise.resolve(promise).then(
        value => { settle(); return value; },
        error => { failed = true; settle(); throw error; });
    },
    count: () => count,
    guardUnload(event) {
      if (count === 0) return false;
      event.preventDefault();
      event.returnValue = '';
      return true;
    },
  };
}

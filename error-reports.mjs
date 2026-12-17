// Problem reports: when something fails in a signed-in session, a short, scrubbed
// note is saved so a site admin can see what went wrong without asking the person
// for console output. Reports never hold emails, tokens, query strings or form values.
export const reportPlaces = ['database', 'script', 'promise'];
export const reportsPerDay = 10;
const dayMs = 86400000;

export function scrubMessage(text) {
  return String(text ?? '')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/https?:\/\/[^\s?#'"]+[?#][^\s'"]*/g, url => url.replace(/[?#].*$/, '?[removed]'))
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[id]')
    .replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function releaseFrom(moduleUrl) {
  return /\/assets\/([0-9a-f]{20})\//.exec(String(moduleUrl))?.[1] ?? 'dev';
}

export function errorReport({ error, where, path, uid, role, release }) {
  if (!reportPlaces.includes(where) || typeof uid !== 'string' || !uid || typeof role !== 'string' || !role) return null;
  const code = typeof error?.code === 'string' && /^[A-Za-z0-9/_-]{1,60}$/.test(error.code) ? error.code : '';
  const message = scrubMessage(error?.message ?? error) || 'Unknown error';
  return { uid, role, where, code, message, path: String(path ?? '').replace(/[?#].*$/, '').slice(0, 100),
    release: /^(dev|[0-9a-f]{20})$/.test(release) ? release : 'dev' };
}

// One document id per slot per UTC day caps each account at reportsPerDay reports a day;
// the database rules enforce the same id shape.
export const reportId = (uid, nowMs, slot) => `${uid}_${Math.floor(nowMs / dayMs)}_${slot}`;

export function createReporter({ write, now = () => Date.now() }) {
  const seen = new Set();
  let slot = 0, busy = Promise.resolve();
  return function report(details) {
    const entry = errorReport(details);
    if (!entry) return busy;
    const key = `${entry.where}|${entry.code}|${entry.message}`;
    if (seen.has(key) || slot >= reportsPerDay) return busy;
    seen.add(key);
    busy = busy.then(async () => {
      while (slot < reportsPerDay) {
        const id = reportId(entry.uid, now(), slot++);
        try { await write(id, entry); return; } catch (error) {
          // A used slot (from another tab or earlier visit) is refused; try the next one.
          if (error?.code !== 'permission-denied') return;
        }
      }
    }).catch(() => {});
    return busy;
  };
}

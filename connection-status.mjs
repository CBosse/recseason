// Plain-language messages for connection and database problems. Players read these
// on phones with weak signal, so they say what happened and what to do next.
const CONNECTION_CODES = new Set(['unavailable', 'deadline-exceeded', 'cancelled']);

export function dbErrorMessage(error, { online = true } = {}) {
  const code = typeof error?.code === 'string' ? error.code.replace(/^firestore\//, '') : '';
  if (!online || CONNECTION_CODES.has(code)) {
    return "Can't reach RecSeason right now. Check your connection and try again.";
  }
  switch (code) {
    case 'permission-denied':
      return "You don't have access to this. If you should, sign out and back in, or ask your league organizer.";
    case 'unauthenticated':
      return 'Your sign-in has expired. Sign in again to continue.';
    case 'aborted':
    case 'failed-precondition':
      return 'Someone else changed this at the same time. Refresh and try again.';
    case 'resource-exhausted':
      return 'Too many changes at once. Wait a moment and try again.';
    case 'not-found':
      return 'This item no longer exists. Refresh to see the latest.';
    case '':
      // Errors thrown by the app itself already carry a readable message.
      return typeof error?.message === 'string' && error.message ? error.message : 'Something went wrong. Refresh and try again.';
    default:
      return 'Something went wrong saving or loading data. Refresh and try again.';
  }
}

export function connectTimeoutMessage({ online = true } = {}) {
  return online
    ? 'Still connecting. The schedule will appear as soon as it loads. Check your signal if this takes long.'
    : "You're offline. The schedule will load when your connection comes back.";
}

export function connectionNotice(online) {
  return online
    ? { message: 'Back online.', type: 'success' }
    : { message: "You're offline. Keep this page open, and changes will save when you reconnect.", type: 'pending' };
}

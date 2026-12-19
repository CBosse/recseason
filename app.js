'use strict';

import { allocateMatchups, validateScheduleConfig, remainingMatchups } from './scheduling.mjs';
import { cancellationUpdate, reschedulingUpdate } from './game-status.mjs';
import { currentScheduleChange, scheduleChangeUpdate, scheduleEvent } from './schedule-history.mjs';
import { canScore, liveScoreEntry, openScoreEditor } from './live-scoring.mjs';
import { automaticScoringEndpoint, requestAutomaticPlay } from './automatic-scoring-client.mjs';
import { openAutomaticScoring } from './automatic-scoring-editor.mjs';
import { gameList } from './game-list.mjs';
import { scoringPlayback } from './scoring-playback.mjs';
import { openCorrectionEditor } from './correction-editor.mjs';
import { fieldDeletionEndpoint, requestFieldDeletion } from './field-deletion-client.mjs';
import { fieldUpdateEndpoint, requestFieldUpdate } from './field-update-client.mjs';
import { profileAccess } from './profile-access.mjs';
import { profileAccessEndpoint, requestProfileAccess } from './profile-access-client.mjs';
import { openProfileAccessEditor } from './profile-access-editor.mjs';
import { gameCreationEndpoint, requestGameCreation } from './game-creation-client.mjs';
import { createSubscriptions, writeResult } from './data-lifecycle.mjs';
import { createPendingWrites } from './pending-writes.mjs';
import { dbErrorMessage, connectTimeoutMessage, connectionNotice } from './connection-status.mjs';
import { formatGamesBack, formatPct, scoreUpdate, standings } from './results.mjs';
import { canRecordForfeit, forfeitLabel, forfeitUpdate } from './forfeits.mjs';
import { openForfeitEditor } from './forfeit-editor.mjs';
import { newPlayerProfile } from './accounts.mjs';
import { openGameEditor, validateGame, hasRecordedScore } from './game-editor.mjs';
import { firebaseConfig, databaseId } from './firebase-config.js';
import { useLocalEmulators } from './local-runtime.mjs';
import { openRosterEditor, checkedRosterUpdate, checkedArchiveUpdate } from './roster-editor.mjs';
import { fieldUpdate, fieldWindow, openFieldEditor } from './field-editor.mjs';
import { invitationProfilePatch } from './invitations.mjs';
import { parentInvitationEndpoint, requestParentAcceptance } from './parent-invitation-client.mjs';
import { teamDeletionEndpoint, requestTeamDeletion, openTeamRemoval } from './team-deletion-client.mjs';
import { openInvitationCreator, openInvitationRecipient } from './invitation-ui.mjs';
import { dashboardScope, upcomingGames, rsvpTotals, dashboardRecord } from './dashboard.mjs';
import { rsvpSchedule, isCurrentRsvp } from './rsvps.mjs';
import { localDateKey } from './calendar.mjs';
import { rosterEntry } from './team-roster.mjs';
import { checkInTeams, attendanceUpdate, openCheckIn } from './attendance.mjs';
import { gameReminder, openReminderDraft } from './reminders.mjs';
import { reminderEndpoint, requestGameReminder, openQueuedReminder, requestReminderStatus, openReminderStatus } from './reminder-client.mjs';
import { nextRulesProfile, gameRulesSnapshot, validateRulesProfile } from './league-rules.mjs';
import { openRulesEditor } from './league-rules-editor.mjs';
import { scheduleRevision, nextScheduleRevision } from './schedule-version.mjs';
import { validateSeasonChange } from './season-config.mjs';
import { rosterPresentation } from './roster-scope.mjs';
import { profileSession } from './profile-session.mjs';
import { gameRsvpSummary } from './rsvp-summary.mjs';
import { rosterRevision, nextRosterRevision } from './roster-version.mjs';
import { scoreHistoryEntry, openScoreHistory, correctionReason as validateCorrectionReason } from './score-history.mjs';
import { baseLabel } from './base-occupancy.mjs';
import { inningScoreUpdate, openInningEditor } from './inning-scores.mjs';
import { createReporter, releaseFrom } from './error-reports.mjs';

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import {
  getFirestore,
  doc,
  collection,
  onSnapshot as firebaseOnSnapshot,
  setDoc,
  updateDoc,
  getDocs,
  getDoc,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
  runTransaction,
  documentId,
  connectFirestoreEmulator,
  serverTimestamp,
  Timestamp,
  orderBy,
  limit,
  deleteDoc,
  deleteField as removedField,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut as fbSignOut,
  onAuthStateChanged,
  connectAuthEmulator,
  sendEmailVerification,
  reload,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';

// ── Firebase ───────────────────────────────────────────────────────────────

const localMode = useLocalEmulators(window.location);
const firebaseApp = initializeApp(localMode ? { apiKey: 'demo-key', projectId: 'demo-recseason', authDomain: 'localhost' } : firebaseConfig, localMode ? 'local-demo' : '[DEFAULT]');
const db   = getFirestore(firebaseApp, databaseId);
const auth = getAuth(firebaseApp);
if (localMode) {
  connectFirestoreEmulator(db, '127.0.0.1', 8180);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099');
  document.title = 'RecSeason - Local Demo';
}
const subscriptions = createSubscriptions(firebaseOnSnapshot);
const profileSubscriptions = createSubscriptions((ref, next, error) =>
  firebaseOnSnapshot(ref, { includeMetadataChanges: true }, next, error));
const onSnapshot = (...args) => subscriptions.listen(...args);

// ── Role constants ─────────────────────────────────────────────────────────

const ROLE_LABELS = {
  siteAdmin:     'Site Admin',
  commissioner:  'Commissioner',
  leagueManager: 'League Mgr',
  teamManager:   'Team Manager',
  captain:       'Captain',
  player:        'Player',
  parent:        'Parent',
  umpire:        'Umpire',
  scorekeeper:   'Scorekeeper',
  visitor:       'Visitor',
};

const ROLE_CHIP = {
  siteAdmin:     'chip-brand',
  commissioner:  'chip-brand',
  leagueManager: 'chip-brand',
  teamManager:   'chip-default',
  captain:       'chip-outline',
  player:        'chip-default',
  parent:        'chip-default',
  umpire:        'chip-danger',
  scorekeeper:   'chip-outline',
  visitor:       'chip-outline',
};

// ── State ──────────────────────────────────────────────────────────────────

const state = {
  teams:          [],
  players:        [],
  fields:         [],
  games:          [],
  rsvps:          [],
  umpires:        [],
  allUsers:       [],
  ruleProfiles: [],
  ruleProfilesStatus: 'loading',
  scheduleConfig: { gameDuration: 90, bufferMinutes: 15, startDate: '', endDate: '', rounds: 1 },
  _ready: { teams: false, players: false, fields: false, games: false, scheduleConfig: false, rsvps: false },
};

let currentUser       = null;
let _viewingTeamId    = null;
let _activeView       = 'dashboard';
let _listenersStarted = false;
let _connectTimeout   = null;
let authGeneration = 0;

function clearSessionData() {
  closeSidebar(false);
  document.getElementById('inning-editor-dialog')?.remove();
  document.getElementById('score-history-dialog')?.remove();
  document.getElementById('invitation-dialog')?.remove();
  document.getElementById('field-editor-dialog')?.remove();
  document.getElementById('profile-access-dialog')?.remove();
  document.getElementById('roster-editor-dialog')?.remove();
  document.getElementById('score-editor-dialog')?.remove();
  document.getElementById('automatic-scoring-dialog')?.remove();
  document.getElementById('correction-dialog')?.remove();
  document.getElementById('game-editor-dialog')?.remove();
  document.getElementById('attendance-dialog')?.remove();
  document.getElementById('reminder-dialog')?.remove();
  document.getElementById('queued-reminder-dialog')?.remove();
  document.getElementById('reminder-status-dialog')?.remove();
  document.getElementById('rules-editor-dialog')?.remove();
  document.getElementById('team-removal-dialog')?.remove();
  subscriptions.clear();
  clearTimeout(_connectTimeout);
  _listenersStarted = false;
  _viewingTeamId = null;
  for (const key of ['teams', 'players', 'fields', 'games', 'rsvps', 'umpires', 'allUsers', 'ruleProfiles']) state[key] = [];
  state.ruleProfilesStatus = 'loading';
  for (const key of Object.keys(state._ready)) state._ready[key] = false;
  state.scheduleConfig = { gameDuration: 90, bufferMinutes: 15, startDate: '', endDate: '', rounds: 1 };
  document.getElementById('loading-overlay').style.display = 'none';
}

// ── Role helpers ───────────────────────────────────────────────────────────

function canEdit() {
  return !!currentUser && ['siteAdmin', 'commissioner', 'leagueManager'].includes(currentUser.role);
}

function canEditTeam(teamId) {
  if (canEdit()) return true;
  return !!(currentUser?.role === 'teamManager' && currentUser.linkedTeamId === teamId);
}

function getRsvpPlayerId() {
  if (!currentUser) return null;
  if (['player', 'captain'].includes(currentUser.role)) return currentUser.linkedPlayerId || null;
  if (currentUser.role === 'parent' && currentUser.linkedPlayerIds?.length) {
    return currentUser._selectedChildId || currentUser.linkedPlayerIds[0];
  }
  if (canEdit() && currentUser._impersonatingPlayerId) return currentUser._impersonatingPlayerId;
  return null;
}

// ── Auth state ─────────────────────────────────────────────────────────────

onAuthStateChanged(auth, async (user) => {
  const generation = ++authGeneration;
  profileSubscriptions.clear();
  clearSessionData();
  currentUser = null;
  document.getElementById('app-layout').style.display = 'none';
  if (user) {
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (generation !== authGeneration) return;
      if (snap.exists()) {
        currentUser = profileSession(user, snap.data()).user;
      } else {
        const profile = newPlayerProfile(user, _pendingDisplayName);
        _pendingDisplayName = null;
        await setDoc(doc(db, 'users', user.uid), profile);
        if (generation !== authGeneration) return;
        currentUser = {
          uid: user.uid, ...profile,
          linkedLeagueId: null, linkedLeagueIds: [], linkedPlayerIds: [],
        };
      }
    } catch (err) {
      if (generation !== authGeneration) return;
      console.error('Error loading user profile:', err);
      currentUser = null;
      _pendingDisplayName = null;
      showAuthScreen();
      showAuthError(navigator.onLine ? 'Unable to load your account. Please sign in again.' : "You're offline. Reconnect, then sign in again.");
      return;
    }
    if (generation !== authGeneration) return;
    showApp();
    watchProfile(user, generation);
    await showPendingInvitation();
  } else {
    currentUser = null;
    showAuthScreen();
  }
});

function watchProfile(user, generation) {
  const fail = () => {
    if (generation !== authGeneration) return;
    currentUser = null;
    showAuthScreen();
    showAuthError('Your account access could not be verified. Please sign in again.');
  };
  profileSubscriptions.listen(doc(db, 'users', user.uid), snapshot => {
    if (generation !== authGeneration || !currentUser || snapshot.metadata.hasPendingWrites) return;
    if (!snapshot.exists()) { fail(); return; }
    const next = profileSession(user, snapshot.data(), currentUser);
    if (next.accessChanged) {
      clearSessionData();
      currentUser = next.user;
      showApp();
      showBanner('Your account access has been updated.', 'success');
    } else {
      currentUser = next.user;
      updateSidebarUserCard();
    }
  }, fail);
}

function showApp() {
  document.getElementById('auth-screen').style.display = 'none';
  document.getElementById('app-layout').style.display  = '';
  applyRoleNav();
  startListeners();
}

function showAuthScreen() {
  profileSubscriptions.clear();
  clearSessionData();
  document.getElementById('auth-submit-btn').disabled = false;
  document.getElementById('auth-submit-btn').textContent = _authMode === 'signup' ? 'Sign Up' : 'Sign In';
  document.getElementById('auth-screen').style.display = '';
  document.getElementById('app-layout').style.display  = 'none';
}

// ── Auth form ──────────────────────────────────────────────────────────────

let _authMode = 'signin';
let _pendingDisplayName = null; // passed to onAuthStateChanged on sign-up

document.getElementById('auth-toggle-btn').addEventListener('click', () => {
  _authMode = _authMode === 'signin' ? 'signup' : 'signin';
  const isSignup = _authMode === 'signup';
  document.getElementById('auth-heading').textContent    = isSignup ? 'Create your account' : 'Sign in to your account';
  document.getElementById('auth-submit-btn').textContent = isSignup ? 'Sign Up' : 'Sign In';
  document.getElementById('auth-toggle-msg').textContent = isSignup ? 'Already have an account?' : "Don't have an account?";
  document.getElementById('auth-toggle-btn').textContent = isSignup ? 'Sign In' : 'Sign Up';
  document.getElementById('auth-name-field').style.display = isSignup ? '' : 'none';
  document.getElementById('auth-error').style.display      = 'none';
});

document.getElementById('auth-submit-btn').addEventListener('click', handleAuthSubmit);
document.getElementById('auth-password').addEventListener('keydown', e => { if (e.key === 'Enter') handleAuthSubmit(); });
document.getElementById('auth-reset-btn').addEventListener('click', async event => {
  const email = document.getElementById('auth-email').value.trim();
  if (!email) { showAuthError('Enter your email address first.'); return; }
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email);
    showAuthError('If this email has an account, a password reset link will arrive shortly.');
  } catch (err) {
    showAuthError(err.code === 'auth/user-not-found'
      ? 'If this email has an account, a password reset link will arrive shortly.'
      : 'Unable to request a reset. Check the email address and try again.');
  } finally { button.disabled = false; }
});

async function handleAuthSubmit() {
  const email    = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  document.getElementById('auth-error').style.display = 'none';
  if (!email || !password) { showAuthError('Please enter email and password.'); return; }

  const submitBtn = document.getElementById('auth-submit-btn');
  submitBtn.disabled   = true;
  submitBtn.textContent = _authMode === 'signup' ? 'Creating account…' : 'Signing in…';

  try {
    if (_authMode === 'signup') {
      // The auth listener creates the unprivileged profile exactly once.
      _pendingDisplayName = document.getElementById('auth-name').value.trim() || email;
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (err) {
    _pendingDisplayName = null;
    const msgs = {
      'auth/invalid-email':           'Invalid email address.',
      'auth/user-not-found':          'No account found with this email.',
      'auth/wrong-password':          'Incorrect password.',
      'auth/email-already-in-use':    'An account with this email already exists.',
      'auth/weak-password':           'Password must be at least 6 characters.',
      'auth/invalid-credential':      'Incorrect email or password.',
      'auth/too-many-requests':       'Too many attempts — please try again later.',
      'auth/network-request-failed':  'Network error. Check your connection and try again.',
      'auth/operation-not-allowed':   'Email/password sign-in is not enabled. Enable it in Firebase Console → Authentication → Sign-in methods.',
      'auth/internal-error':          'An internal error occurred. Please try again.',
    };
    showAuthError(msgs[err.code] || `Error (${err.code}): ${err.message}`);
    submitBtn.disabled    = false;
    submitBtn.textContent = _authMode === 'signup' ? 'Sign Up' : 'Sign In';
  }
}

function showAuthError(msg) {
  const el = document.getElementById('auth-error');
  el.textContent = msg; el.style.display = '';
}

document.getElementById('auth-visitor-btn').addEventListener('click', () => {
  authGeneration++;
  clearSessionData();
  currentUser = {
    uid: null, email: null, displayName: 'Visitor', role: 'visitor',
    linkedPlayerId: null, linkedTeamId: null, linkedLeagueId: null,
    linkedLeagueIds: [], linkedPlayerIds: [],
  };
  showApp();
});

// ── Nav + role gating ──────────────────────────────────────────────────────

function applyRoleNav() {
  const role = currentUser?.role || 'visitor';
  document.querySelectorAll('.nav-item[data-roles]').forEach(item => {
    item.style.display = item.dataset.roles.split(',').includes(role) ? '' : 'none';
  });
  if (role === 'umpire')           navigate('umpire');
  else if (role === 'scorekeeper') navigate('scorekeeper');
  else if (role === 'visitor')     navigate('schedule');
  else                             navigate('dashboard');
}

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    navigate(item.dataset.view);
    closeSidebar(false);
    const heading = document.querySelector(`#view-${item.dataset.view} h1`);
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  });
});

function navigate(viewId) {
  if (!viewId) return;
  _activeView = viewId;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const target = document.getElementById(`view-${viewId}`);
  if (target) target.classList.add('active');
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.view === viewId);
    if (item.dataset.view === viewId) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  renderCurrentView();
}

// ── Sidebar user card ──────────────────────────────────────────────────────

function updateSidebarUserCard() {
  const card = document.getElementById('sidebar-user-card');
  if (!card || !currentUser) return;

  const roleLabel = ROLE_LABELS[currentUser.role] || currentUser.role;
  const chipCls   = ROLE_CHIP[currentUser.role]   || 'chip-default';

  let ctx = '';
  if (['player', 'captain'].includes(currentUser.role) && currentUser.linkedPlayerId) {
    const pl = state.players.find(p => p.id === currentUser.linkedPlayerId);
    const tm = pl ? state.teams.find(t => t.id === pl.teamId) : null;
    if (tm) ctx = `<span>&bull; ${escHtml(tm.name)}</span>`;
  } else if (currentUser.role === 'teamManager' && currentUser.linkedTeamId) {
    const tm = state.teams.find(t => t.id === currentUser.linkedTeamId);
    if (tm) ctx = `<span>&bull; ${escHtml(tm.name)}</span>`;
  }

  const actionBtn = currentUser.uid
    ? `<button id="signout-btn" class="btn btn-ghost btn-sm" style="margin-top:8px;width:100%">Sign Out</button>`
    : `<button id="signout-btn" class="btn btn-ghost btn-sm" style="margin-top:8px;width:100%">Sign In</button>`;

  card.innerHTML = `
    <div class="team-label">Signed in as</div>
    <div class="team-name">${escHtml(currentUser.displayName || currentUser.email || 'Visitor')}</div>
    <div class="team-meta">
      <span class="chip ${chipCls}" style="font-size:10px">${escHtml(roleLabel)}</span>
      ${ctx}
    </div>
    ${currentUser.uid ? `<label class="reminder-preference"><input id="email-reminders" type="checkbox" ${currentUser.emailReminders !== false ? 'checked' : ''}> Email game notices</label>` : ''}
    ${actionBtn}`;

  document.getElementById('email-reminders')?.addEventListener('change', async event => {
    const input = event.currentTarget;
    const uid = currentUser?.uid;
    if (!uid) return;
    const value = input.checked;
    input.disabled = true;
    const saved = await firestoreWrite(updateDoc(doc(db, 'users', uid), { emailReminders: value }));
    if (!saved) input.checked = !value;
    input.disabled = false;
  });

  document.getElementById('signout-btn')?.addEventListener('click', () => {
    if (currentUser?.uid) fbSignOut(auth);
    else { currentUser = null; showAuthScreen(); }
  });
}

// ── Firestore listeners ────────────────────────────────────────────────────

function startListeners() {
  if (_listenersStarted) { renderCurrentView(); return; }
  _listenersStarted = true;

  document.getElementById('loading-overlay').style.display = '';

  _connectTimeout = setTimeout(() => {
    if (!allReady()) {
      document.getElementById('loading-overlay').style.display = 'none';
      showBanner(connectTimeoutMessage({ online: navigator.onLine }), navigator.onLine ? 'error' : 'pending');
      renderCurrentView();
    }
  }, 10000);

  onSnapshot(collection(db, 'teams'), snap => {
    state.teams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.teams.sort((a, b) => a.name.localeCompare(b.name));
    state._ready.teams = true; checkReady();
  }, err => showDbError(err));

  const linkedIds = currentUser?.role === 'parent' ? (currentUser.linkedPlayerIds || []).slice(0, 30) :
    (['player', 'captain'].includes(currentUser?.role) && currentUser.linkedPlayerId ? [currentUser.linkedPlayerId] : []);
  const privateQuery = (name, playerKey) => {
    if (canEdit()) return collection(db, name);
    if (currentUser?.role === 'teamManager' && currentUser.linkedTeamId) return query(collection(db, name), where('teamId', '==', currentUser.linkedTeamId));
    if (linkedIds.length) return query(collection(db, name), where(playerKey, 'in', linkedIds));
    return null;
  };
  const playersQuery = privateQuery('players', documentId());
  if (playersQuery) onSnapshot(playersQuery, snap => {
    state.players = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.players.sort((a, b) => {
      const na = Number(a.number) || 0, nb = Number(b.number) || 0;
      if (na !== nb) return na - nb;
      return a.name.localeCompare(b.name);
    });
    state._ready.players = true; checkReady();
  }, err => showDbError(err));
  else { state.players = []; state._ready.players = true; }

  onSnapshot(collection(db, 'fields'), snap => {
    state.fields = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.fields.sort((a, b) => a.name.localeCompare(b.name));
    state._ready.fields = true; checkReady();
  }, err => showDbError(err));

  onSnapshot(collection(db, 'games'), snap => {
    const list = gameList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    state.games = list.games;
    if (list.invalidIds.length) showBanner(`${list.invalidIds.length} game records have invalid scheduling data and were omitted. Organizer review is required.`);
    state._ready.games = true; checkReady();
  }, err => showDbError(err));

  const rsvpQuery = privateQuery('rsvps', 'playerId');
  if (rsvpQuery) onSnapshot(rsvpQuery, snap => {
    state.rsvps = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    state._ready.rsvps = true; checkReady();
  }, err => showDbError(err));
  else { state.rsvps = []; state._ready.rsvps = true; }

  onSnapshot(doc(db, 'config', 'schedule'), snap => {
    if (snap.exists()) {
      const d = snap.data();
      state.scheduleConfig = {
        gameDuration:  d.gameDuration  ?? 90,
        bufferMinutes: d.bufferMinutes ?? 15,
        startDate:     d.startDate     ?? '',
        endDate:       d.endDate       ?? '',
        rounds:        d.rounds        ?? 1,
      };
    } else {
      state.scheduleConfig = { gameDuration: 90, bufferMinutes: 15, startDate: '', endDate: '', rounds: 1 };
    }
    state._ready.scheduleConfig = true; checkReady();
  }, err => showDbError(err));

  if (canEdit()) onSnapshot(collection(db, 'ruleProfiles'), snap => {
    state.ruleProfiles = snap.docs.map(d => ({ id: d.id, profile: d.data() })).sort((a, b) => String(a.profile.name).localeCompare(String(b.profile.name)));
    state.ruleProfilesStatus = 'ready'; if (_activeView === 'settings') renderRulesSection();
  }, () => { state.ruleProfiles = []; state.ruleProfilesStatus = 'error'; if (_activeView === 'settings') renderRulesSection(); });

  if (canEdit() || currentUser?.role === 'umpire') {
    const umpireQuery = canEdit() ? collection(db, 'umpires') : query(collection(db, 'umpires'), where(documentId(), '==', currentUser.uid));
    onSnapshot(umpireQuery, snap => {
      state.umpires = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (_activeView === 'umpire') renderUmpireView();
    }, err => console.warn('Umpires listener:', err));
  }

  if (currentUser?.role === 'siteAdmin') {
    onSnapshot(collection(db, 'users'), snap => {
      state.allUsers = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (_activeView === 'admin') renderAdminView();
    }, err => showDbError(err));
  }
}

function allReady() {
  return state._ready.teams && state._ready.players && state._ready.fields &&
         state._ready.games && state._ready.scheduleConfig && state._ready.rsvps;
}

function checkReady() {
  if (allReady()) {
    clearTimeout(_connectTimeout);
    document.getElementById('loading-overlay').style.display = 'none';
    renderCurrentView();
  }
}

// ── Firestore write helpers ────────────────────────────────────────────────

function showDbError(err) {
  console.error('Firestore error:', err);
  showBanner(dbErrorMessage(err, { online: navigator.onLine }), 'error');
  fileProblem('database', err);
}

// Save a short, scrubbed problem report for site admins. Connection drops are not problems.
const reportProblem = createReporter({ write: (id, entry) => setDoc(doc(db, 'clientErrors', id), { ...entry, createdAt: serverTimestamp() }) });
const appRelease = releaseFrom(import.meta.url);
function fileProblem(where, error) {
  if (!currentUser?.uid || !currentUser.role || !navigator.onLine || error?.code === 'unavailable') return;
  reportProblem({ error, where, path: window.location.pathname, uid: currentUser.uid, role: currentUser.role, release: appRelease });
}
window.addEventListener('error', event => fileProblem('script', event.error ?? event.message));
window.addEventListener('unhandledrejection', event => fileProblem('promise', event.reason));

// Phones drop signal often. Say so plainly instead of letting a save or load look stuck.
for (const name of ['online', 'offline']) {
  window.addEventListener(name, () => { const { message, type } = connectionNotice(navigator.onLine); showBanner(message, type); });
}

function firestoreWrite(p) { return writeResult(p, showDbError); }

async function scheduleSnapshot() {
  const revision = await getDoc(doc(db, 'config', 'scheduleRevision'));
  const games = await getDocs(collection(db, 'games'));
  const fields = await getDocs(collection(db, 'fields'));
  const teams = await getDocs(collection(db, 'teams'));
  const configDocument = await getDoc(doc(db, 'config', 'schedule'));
  const config = configDocument.exists() ? configDocument.data() : { gameDuration: 90, bufferMinutes: 15, rounds: 1, startDate: '', endDate: '' };
  return { revision: scheduleRevision(revision.data()), games, fields, teams, configDocument, config };
}

async function publishSchedule(snapshot, removed, replacements, uid, expectedRosterRevision = null) {
  if (removed.length + replacements.length > (expectedRosterRevision === null ? 499 : 498)) throw new Error('This update exceeds the transaction size limit.');
  await runTransaction(db, async transaction => {
    const ref = doc(db, 'config', 'scheduleRevision');
    const current = await transaction.get(ref);
    if (!canEdit() || currentUser?.uid !== uid) throw new Error('Your session changed.');
    const revision = nextScheduleRevision(current.data(), snapshot.revision, uid);
    const rosterRef = doc(db, 'config', 'rosterRevision');
    const rosterVersion = expectedRosterRevision === null ? null : nextRosterRevision((await transaction.get(rosterRef)).data(), expectedRosterRevision, uid);
    // Scoring can change game status without changing its reserved time slot.
    for (const previous of [...snapshot.games.docs, ...snapshot.fields.docs, ...snapshot.teams.docs, snapshot.configDocument, ...(snapshot.ruleProfiles ?? [])]) {
      const latest = await transaction.get(previous.ref);
      if (latest.exists() !== previous.exists() || JSON.stringify(latest.data()) !== JSON.stringify(previous.data())) throw new Error('Schedule data changed. Refresh and try again.');
    }
    transaction.set(ref, revision);
    if (rosterVersion) transaction.set(rosterRef, rosterVersion);
    removed.forEach(ref => transaction.delete(ref));
    replacements.forEach(({ ref, data }) => transaction.set(ref, data, { merge: true }));
  });
}

function saveTeam(team) {
  return firestoreWrite(setDoc(doc(db, 'teams', team.id), {
    name: team.name, color: team.color ?? '', homefield: team.homefield ?? '',
  }));
}
function savePlayer(player) {
  const uid = currentUser.uid;
  return firestoreWrite(runTransaction(db, async transaction => {
    const ref = doc(db, 'config', 'rosterRevision');
    const version = await transaction.get(ref);
    const team = await transaction.get(doc(db, 'teams', player.teamId));
    if (currentUser?.uid !== uid || !canEditTeam(player.teamId)) throw new Error('Your roster access changed.');
    if (!team.exists()) throw new Error('This team was removed. Refresh the roster.');
    transaction.set(ref, nextRosterRevision(version.data(), rosterRevision(version.data()), uid));
    transaction.set(doc(db, 'players', player.id), {
      name: player.name, number: player.number ?? '', phone: player.phone ?? '', teamId: player.teamId,
    });
    transaction.set(doc(db, 'teamRoster', player.id), rosterEntry(player));
  }));
}

async function saveField(field) {
  return firestoreWrite((async () => {
  const uid = currentUser.uid;
  const snapshot = await scheduleSnapshot();
  await publishSchedule(snapshot, [], [{ ref: doc(db, 'fields', field.id), data: {
    name: field.name, availableDays: field.availableDays,
    openTime: field.openTime, closeTime: field.closeTime,
    hasLights: field.hasLights ?? false, zipCode: field.zipCode ?? '',
  } }], uid);
  })());
}
async function deleteField(id) {
  return firestoreWrite((async () => {
    const user = auth.currentUser, generation = authGeneration;
    const isCurrent = () => auth.currentUser === user && authGeneration === generation && currentUser?.uid === user?.uid && canEdit();
    if (!isCurrent()) throw new Error('Your field removal access changed.');
    const snapshot = await getDocFromServer(doc(db, 'config', 'scheduleRevision'));
    if (!isCurrent()) throw new Error('Your field removal access changed.');
    await requestFieldDeletion({ endpoint: fieldDeletionEndpoint(localMode), fieldId: id,
      expectedScheduleRevision: snapshot.data()?.revision ?? 0, user, isCurrent });
  })());
}

function saveScheduleConfig(cfg, expected) {
  return firestoreWrite((async () => {
    const uid = currentUser.uid;
    const snapshot = await scheduleSnapshot();
    if (Object.keys(cfg).some(key => snapshot.config[key] !== expected[key])) throw new Error('Season settings changed. Refresh and try again.');
    validateSeasonChange(cfg, snapshot.config, snapshot.games.docs.map(d => d.data()));
    await publishSchedule(snapshot, [], [{ ref: doc(db, 'config', 'schedule'), data: {
    gameDuration: Number(cfg.gameDuration), bufferMinutes: Number(cfg.bufferMinutes),
    startDate: cfg.startDate, endDate: cfg.endDate, rounds: Number(cfg.rounds),
    } }], uid);
  })());
}

async function showCheckIn(game, teamId, teamName) {
  const uid = currentUser.uid;
  const roster = await getDocs(query(collection(db, 'teamRoster'), where('teamId', '==', teamId)));
  const attendance = await getDocs(query(collection(db, 'attendance'), where('teamId', '==', teamId)));
  if (currentUser?.uid !== uid) return;
  openCheckIn(game, teamName, roster.docs.map(d => ({ id: d.id, ...d.data() })),
    attendance.docs.map(d => ({ id: d.id, ...d.data() })).filter(d => d.gameId === game.id),
    changes => runTransaction(db, async transaction => {
      if (currentUser?.uid !== uid) throw new Error('Account changed. Reopen check-in.');
      if (changes.length > 10) throw new Error('Save up to 10 attendance changes at a time.');
      const current = await transaction.get(doc(db, 'games', game.id));
      if (!current.exists() || !isCurrentRsvp({ gameId: game.id, ...rsvpSchedule(game) }, { id: game.id, ...current.data() })) throw new Error('The game was rescheduled. Reopen check-in.');
      const updates = [];
      for (const change of changes) {
        const player = await transaction.get(doc(db, 'teamRoster', change.player.id));
        const ref = doc(db, 'attendance', `${game.id}_${change.player.id}`);
        const saved = await transaction.get(ref);
        if (!player.exists() || player.data().teamId !== teamId) throw new Error('The roster changed. Reopen check-in.');
        if ((saved.data()?.revision ?? 0) !== (change.previous?.revision ?? 0)) throw new Error('Attendance changed in another session. Reopen check-in.');
        updates.push({ ref, data: attendanceUpdate({ id: game.id, ...current.data() }, { id: player.id, ...player.data() }, change.status, saved.data(), uid) });
      }
      for (const update of updates) transaction.set(update.ref, { ...update.data, checkedAt: serverTimestamp() });
    }));
}

// RSVP writes are acknowledged by the server; offline they stay pending until reconnect,
// and closing the tab before then drops the change.
const pendingRsvps = createPendingWrites({ onChange: ({ count, slow, failed }) => {
  if (!slow) return;
  if (count > 0) showBanner('Saving your RSVP. Keep this page open until it finishes.', 'pending');
  else if (!failed) showBanner('RSVP saved.', 'success');
} });
window.addEventListener('beforeunload', event => pendingRsvps.guardUnload(event));

function setRsvp(gameId, status, playerId, playerName, teamId) {
  const game = state.games.find(g => g.id === gameId);
  if (!playerId || !game || game.status !== 'scheduled') return;
  firestoreWrite(pendingRsvps.track(setDoc(doc(db, 'rsvps', `${gameId}_${playerId}`), {
    gameId, playerId, playerName, teamId: teamId || null, status, ...rsvpSchedule(game),
  })));
}

function editUserAccess(target) {
  if (currentUser?.role !== 'siteAdmin' || !profileAccessEndpoint(localMode)) return;
  const user = auth.currentUser, generation = authGeneration, expectedAccess = profileAccess(target);
  const isCurrent = () => auth.currentUser === user && authGeneration === generation && currentUser?.uid === user?.uid && currentUser?.role === 'siteAdmin';
  let needsRefresh = false;
  openProfileAccessEditor({ target, teams: state.teams, players: state.players, roleLabels: ROLE_LABELS, save: async access => {
    if (needsRefresh) throw new Error('Close and reopen account access before trying again.');
    if (!isCurrent()) throw new Error('Your administrator session changed.');
    const revision = await getDocFromServer(doc(db, 'config', 'rosterRevision'));
    if (!isCurrent()) throw new Error('Your administrator session changed.');
    try {
      await requestProfileAccess({ endpoint: profileAccessEndpoint(localMode), targetUid: target.id,
        expectedAccess, expectedRosterRevision: revision.data()?.revision ?? 0, access, user, isCurrent });
    } catch (error) { if (error.requiresRefresh) needsRefresh = true; throw error; }
  } });
}

function genId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// ── Render dispatcher ──────────────────────────────────────────────────────

function renderCurrentView() {
  for (const game of state.games) {
    game.homeName = state.teams.find(t => t.id === game.homeTeamId)?.name ?? game.homeName;
    game.awayName = state.teams.find(t => t.id === game.awayTeamId)?.name ?? game.awayName;
    game.fieldName = state.fields.find(f => f.id === game.fieldId)?.name ?? game.fieldName;
  }
  updateSidebarUserCard();
  if (_activeView === 'dashboard')   renderDashboard();
  if (_activeView === 'schedule')    renderScheduleView();
  if (_activeView === 'roster')      renderRosterView();
  if (_activeView === 'league')      renderLeagueView();
  if (_activeView === 'umpire')      renderUmpireView();
  if (_activeView === 'scorekeeper') renderScorekeeperView();
  if (_activeView === 'settings')    renderSettingsView();
  if (_activeView === 'admin')       renderAdminView();
}

// ── Dashboard ──────────────────────────────────────────────────────────────

function renderDashboard() {
  renderKpiStrip();
  renderUpcomingGamesCard();
  renderNeedsAttentionCard();

  const sub      = document.getElementById('dashboard-subtitle');
  const today    = new Date();
  const dayName  = today.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
  const todayStr = localDateKey(today);
  const gameDay  = dashboardScope(currentUser, state.players, state.games).games.some(g => g.date === todayStr && g.status !== 'cancelled');
  if (sub) {
    const prefix = ROLE_LABELS[currentUser?.role] ? `${ROLE_LABELS[currentUser.role].toUpperCase()} · ` : '';
    sub.textContent = prefix + (gameDay ? `GAME DAY · ${dayName}` : dayName);
  }
}

function renderKpiStrip() {
  const strip = document.getElementById('kpi-strip');
  if (!strip) return;

  const today    = localDateKey();
  const scope = dashboardScope(currentUser, state.players, state.games);
  const nextGame = upcomingGames(scope.games, today)[0] || null;

  const nextGameDate = nextGame ? formatDateHeader(nextGame.date) : '—';
  const nextGameSub  = nextGame ? `${formatTime(nextGame.time)} · ${escHtml(nextGame.fieldName)}` : 'No upcoming games';

  let rsvpRate = '—', rsvpSub = 'no next game';
  if (nextGame) {
    const { going, total } = rsvpTotals(nextGame, state.players, state.rsvps);
    rsvpRate = total > 0 ? `${Math.round((going / total) * 100)}%` : '0%';
    rsvpSub  = total > 0 ? `${going}/${total} going` : 'no roster yet';
  }

  const { wins, losses, ties } = dashboardRecord(state.teams, scope.games, scope.teamIds);
  const recordStr = ties > 0 ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`;
  const recordSub = scope.teamIds === null ? 'league team results' : 'linked teams';
  const total     = scope.games.filter(g => g.status !== 'cancelled').length;
  const completed = scope.games.filter(g => g.status === 'completed').length;
  const rsvpLabel = currentUser?.role === 'parent' ? 'Children\'s RSVPs' : ['player', 'captain'].includes(currentUser?.role) ? 'Your RSVPs' : 'RSVP Rate';

  strip.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-left">
        <div class="kpi-label">Next Game</div>
        <div class="kpi-value" style="font-size:16px;margin-top:6px;letter-spacing:-0.01em">${nextGameDate}</div>
        <div class="kpi-sub">${nextGameSub}</div>
      </div>
      <div class="kpi-icon brand">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-left">
        <div class="kpi-label">${rsvpLabel}</div>
        <div class="kpi-value">${rsvpRate}</div>
        <div class="kpi-sub">${rsvpSub}</div>
      </div>
      <div class="kpi-icon muted-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-left">
        <div class="kpi-label">Record</div>
        <div class="kpi-value">${recordStr}</div>
        <div class="kpi-sub">${recordSub}</div>
      </div>
      <div class="kpi-icon muted-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-left">
        <div class="kpi-label">Games</div>
        <div class="kpi-value">${total}</div>
        <div class="kpi-sub">${completed} completed</div>
      </div>
      <div class="kpi-icon muted-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      </div>
    </div>`;
}

function renderUpcomingGamesCard() {
  const card = document.getElementById('upcoming-games-card');
  if (!card) return;
  const today    = localDateKey();
  const upcoming = upcomingGames(dashboardScope(currentUser, state.players, state.games).games, today, true).slice(0, 6);

  let html = `<div class="card-header">
    <span class="card-header-title">Upcoming Games</span>
    <span class="card-header-sub">${upcoming.length} active</span>
  </div>`;

  if (upcoming.length === 0) {
    html += `<div style="padding:24px 16px;"><p class="muted">No upcoming games.</p></div>`;
  } else {
    for (const game of upcoming) {
      const allR     = state.rsvps.filter(r => isCurrentRsvp(r, game));
      const going    = allR.filter(r => r.status === 'going').length;
      const notGoing = allR.filter(r => r.status === 'not_going').length;
      const maybe    = allR.filter(r => r.status === 'maybe').length;
      const tot      = allR.length;
      let rsvpHtml   = '';
      if (tot > 0) {
        const gPct = Math.round((going   / tot) * 100);
        const nPct = Math.round((notGoing / tot) * 100);
        const mPct = Math.max(0, 100 - gPct - nPct);
        rsvpHtml = `<div class="rsvp-bar-wrap">
          <div class="rsvp-bar">
            <div class="rsvp-bar-going" style="width:${gPct}%"></div>
            <div class="rsvp-bar-maybe" style="width:${mPct}%"></div>
            <div class="rsvp-bar-out"   style="width:${nPct}%"></div>
          </div>
          <span class="rsvp-label">${going}/${tot}</span>
        </div>`;
      } else {
        rsvpHtml = `<span class="rsvp-label" style="color:#ece6d6">No RSVPs</span>`;
      }
      html += `<div class="dashboard-game-row">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:600;font-size:13px;color:#161816">${escHtml(game.homeName)} <span style="color:#6e6f6a;font-weight:400">vs</span> ${escHtml(game.awayName)}</div>
          <div style="font-family:'Geist Mono',monospace;font-size:11px;color:#6e6f6a;margin-top:2px">${formatDateHeader(game.date)} · ${formatTime(game.time)} · ${escHtml(game.fieldName)}</div>
        </div>
        ${game.status === 'live' ? `<span class="rsvp-label">Live: ${escHtml(game.homeScore ?? 0)} - ${escHtml(game.awayScore ?? 0)}</span>` : rsvpHtml}
      </div>`;
    }
  }
  card.innerHTML = html;
}

function renderNeedsAttentionCard() {
  const card = document.getElementById('needs-attention-card');
  if (!card) return;
  const today    = localDateKey();
  const nextGame = upcomingGames(dashboardScope(currentUser, state.players, state.games).games, today)[0];

  const rows = [];
  if (nextGame) {
    const inGame    = state.players.filter(p => !p.archived && (p.teamId === nextGame.homeTeamId || p.teamId === nextGame.awayTeamId));
    const rsvpedIds = new Set(state.rsvps.filter(r => isCurrentRsvp(r, nextGame)).map(r => r.playerId));
    const missing   = inGame.filter(p => !rsvpedIds.has(p.id));
    missing.slice(0, 8).forEach(p => rows.push({ who: p.name, what: `No RSVP for ${formatDateHeader(nextGame.date)}` }));
    if (missing.length > 8) rows.push({ who: `+${missing.length - 8} more`, what: 'players without RSVP' });
  }
  if (canEdit()) {
    if (state.teams.length === 0)        rows.push({ who: 'No teams',     what: 'Add teams in Roster view' });
    if (state.fields.length === 0)       rows.push({ who: 'No fields',    what: 'Add fields in Settings' });
    if (!state.scheduleConfig.startDate) rows.push({ who: 'Season dates', what: 'Set start/end date in Settings' });
  }

  let html = `<div class="card-header">
    <span class="card-header-title">Needs Attention</span>
    <span class="card-header-sub">${rows.length} item${rows.length !== 1 ? 's' : ''}</span>
  </div>`;

  if (rows.length === 0) {
    html += `<div style="padding:24px 16px;"><p class="muted" style="margin:0">No outstanding items.</p></div>`;
  } else {
    for (const row of rows) {
      html += `<div class="attention-row">
        <div class="attention-dot"></div>
        <div>
          <div class="attention-who">${escHtml(row.who)}</div>
          <div class="attention-what">${escHtml(row.what)}</div>
        </div>
      </div>`;
    }
  }
  card.innerHTML = html;
}

// ── Schedule View ──────────────────────────────────────────────────────────

function renderScheduleView() {
  renderIdentityBar();
  const container = document.getElementById('schedule-container');
  if (!container) return;
  container.innerHTML = '';

  const sub = document.getElementById('sched-subtitle');
  if (sub) {
    const cfg = state.scheduleConfig;
    sub.textContent = (cfg.startDate && cfg.endDate)
      ? `${formatDateHeader(cfg.startDate)} – ${formatDateHeader(cfg.endDate)}`
      : 'SCHEDULE';
  }

  const actionsDiv = document.getElementById('sched-actions');
  if (actionsDiv) {
    if (canEdit()) {
      actionsDiv.innerHTML = `
        <button id="add-game-btn" class="btn btn-ghost">Add game</button>
        <button id="generate-schedule-btn" class="btn btn-primary">Generate Schedule</button>
        <button id="clear-schedule-btn" class="btn btn-danger btn-sm">Clear</button>`;
      actionsDiv.querySelector('#generate-schedule-btn').addEventListener('click', handleGenerateSchedule);
      actionsDiv.querySelector('#add-game-btn').addEventListener('click', () => editGame());
      actionsDiv.querySelector('#clear-schedule-btn').addEventListener('click', handleClearSchedule);
    } else {
      actionsDiv.innerHTML = '';
    }
  }

  if (state.games.length === 0) {
    container.innerHTML = `<div class="schedule-empty"><p class="muted">No games scheduled yet.${canEdit() ? '' : ' Contact your league manager.'}</p></div>`;
    return;
  }

  const rsvpPlayerId = getRsvpPlayerId();
  const rsvpPlayer   = rsvpPlayerId ? state.players.find(p => p.id === rsvpPlayerId) : null;
  const rsvpTeamId   = rsvpPlayer?.teamId || null;

  const byDate = new Map();
  for (const game of state.games) {
    if (!byDate.has(game.date)) byDate.set(game.date, []);
    byDate.get(game.date).push(game);
  }

  for (const [date, games] of byDate) {
    const dateGroup = document.createElement('div');
    dateGroup.className = 'schedule-date-group';
    const header = document.createElement('div');
    header.className = 'schedule-date-header';
    header.textContent = formatDateHeader(date);
    dateGroup.appendChild(header);

    const gamesList = document.createElement('ul');
    gamesList.className = 'schedule-games-list';

    for (const game of games) {
      const li = document.createElement('li');
      li.className = 'schedule-game-row';

      const scoreDisplay = ['completed', 'live'].includes(game.status)
        ? `<span class="score-display">${game.homeScore} &ndash; ${game.awayScore}</span>`
        : `<span class="score-vs">vs</span>`;
      const forfeitNote = forfeitLabel(game);

      const editBtnHtml = canEdit()
        ? `<button class="btn btn-ghost btn-sm edit-game-btn">${game.status === 'cancelled' ? 'Reschedule' : 'Edit game'}</button>${game.status !== 'cancelled' ? '<button class="btn btn-ghost btn-sm edit-score-btn">Edit Score</button>' : ''}${canRecordForfeit(game) ? `<button class="btn btn-ghost btn-sm forfeit-game-btn">${game.forfeit ? 'Change forfeit' : 'Record forfeit'}</button>` : ''}${game.status === 'scheduled' ? '<button class="btn btn-ghost btn-sm cancel-game-btn">Cancel game</button>' : ''}` : '';

      li.innerHTML = `
        <span class="game-time">${escHtml(formatTime(game.time))}</span>
        <span class="game-field">${escHtml(game.fieldName)}${game.status === 'cancelled' ? ' (Cancelled)' : game.status === 'live' ? ' (Live)' : ''}${forfeitNote ? ` (${escHtml(forfeitNote)})` : ''}</span>
        <span class="game-matchup">
          <span class="team-name-home">${escHtml(game.homeName)}</span>
          ${scoreDisplay}
          <span class="team-name-away">${escHtml(game.awayName)}</span>
        </span>
        <span class="game-actions">${editBtnHtml}</span>`;

      li.querySelector('.edit-score-btn')?.addEventListener('click', () => showInlineScoreEdit(li, game));
      li.querySelector('.edit-game-btn')?.addEventListener('click', () => editGame(game));
      li.querySelector('.cancel-game-btn')?.addEventListener('click', () => cancelGame(game));
      li.querySelector('.forfeit-game-btn')?.addEventListener('click', () => recordForfeit(game));
      if (canEdit() && reminderEndpoint(localMode)) {
        for (const [kind, label] of [['rsvp-reminder', 'Reminder status'], ['cancellation', 'Cancellation status'], ['reschedule', 'Reschedule status']]) {
          const status = document.createElement('button'); status.className = 'btn btn-ghost btn-sm'; status.textContent = label;
          status.onclick = () => {
            const user = auth.currentUser;
            if (!user || currentUser?.uid !== user.uid || !canEdit()) return;
            openReminderStatus(game, () => requestReminderStatus({ endpoint: reminderEndpoint(localMode, kind), kind, gameId: game.id, user,
              isCurrent: () => auth.currentUser === user && currentUser?.uid === user.uid && canEdit() }), kind);
          };
          li.querySelector('.game-actions').append(status);
        }
      }
      if (canEdit() && ['scheduled', 'cancelled'].includes(game.status) && reminderEndpoint(localMode)) {
        const kinds = [game.status === 'cancelled' ? 'cancellation' : 'rsvp-reminder'];
        if (game.status === 'scheduled' && currentScheduleChange(game)) kinds.push('reschedule');
        for (const kind of kinds) {
          const queue = document.createElement('button'); queue.className = 'btn btn-ghost btn-sm'; queue.textContent = kind === 'cancellation' ? 'Queue cancellation' : kind === 'reschedule' ? 'Queue reschedule' : 'Queue reminder';
          queue.onclick = () => {
            const user = auth.currentUser;
            if (!user || currentUser?.uid !== user.uid || !canEdit()) return;
            openQueuedReminder(game, () => requestGameReminder({ endpoint: reminderEndpoint(localMode, kind), kind, gameId: game.id, user,
              isCurrent: () => auth.currentUser === user && currentUser?.uid === user.uid && canEdit() }), kind);
          };
          li.querySelector('.game-actions').append(queue);
        }
      }
      if (currentUser?.role === 'siteAdmin' && game.status === 'scheduled') {
        const reminder = document.createElement('button'); reminder.className = 'btn btn-ghost btn-sm'; reminder.textContent = 'Reminder draft';
        reminder.onclick = async () => {
          const uid = currentUser.uid; reminder.disabled = true;
          try {
            const users = await getDocs(collection(db, 'users'));
            const latest = await getDoc(doc(db, 'games', game.id));
            if (currentUser?.uid !== uid || currentUser.role !== 'siteAdmin') return;
            if (!latest.exists()) throw new Error('The game no longer exists.');
            const url = new URL(window.location.pathname, window.location.origin);
            if (localMode) url.searchParams.set('emulator', '1');
            openReminderDraft(gameReminder(latest.data(), state.players, users.docs.map(d => ({ id: d.id, ...d.data() })), url.href));
          } catch (error) { showDbError(error); }
          finally { reminder.disabled = false; }
        };
        li.querySelector('.game-actions').append(reminder);
      }
      for (const teamId of checkInTeams(currentUser, state.players, game)) {
        const button = document.createElement('button'); button.className = 'btn btn-ghost btn-sm';
        const teamName = teamId === game.homeTeamId ? game.homeName : game.awayName;
        button.textContent = `${teamName} check-in`;
        button.onclick = async () => {
          button.disabled = true;
          try { await showCheckIn(game, teamId, teamName); } catch (error) { showDbError(error); }
          finally { button.disabled = false; }
        };
        li.querySelector('.game-actions').append(button);
      }

      if (game.status === 'scheduled' && rsvpPlayerId && !rsvpPlayer?.archived && rsvpTeamId &&
          (game.homeTeamId === rsvpTeamId || game.awayTeamId === rsvpTeamId)) {
        const previous = state.rsvps.find(r => r.gameId === game.id && r.playerId === rsvpPlayerId);
        const existing = previous && isCurrentRsvp(previous, game) ? previous : null;
        const curStatus = existing?.status || null;
        const rsvpDiv   = document.createElement('div');
        rsvpDiv.className = 'rsvp-buttons';
        rsvpDiv.innerHTML = `
          <button class="rsvp-btn going${curStatus === 'going' ? ' active' : ''}" data-status="going">Going</button>
          <button class="rsvp-btn maybe${curStatus === 'maybe' ? ' active' : ''}" data-status="maybe">Maybe</button>
          <button class="rsvp-btn not_going${curStatus === 'not_going' ? ' active' : ''}" data-status="not_going">Can't Make It</button>`;
        rsvpDiv.querySelectorAll('.rsvp-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const pl = state.players.find(p => p.id === rsvpPlayerId);
            setRsvp(game.id, btn.dataset.status, rsvpPlayerId, pl?.name || '', rsvpTeamId);
          });
        });
        li.appendChild(rsvpDiv);
        if (previous && !existing) {
          const notice = document.createElement('p');
          notice.className = 'muted';
          notice.textContent = 'Please confirm your availability for this date, time, and field.';
          li.appendChild(notice);
        }
      }

      if (game.status === 'scheduled') {
        const summaries = gameRsvpSummary(currentUser, game, state.players, state.rsvps);
        if (summaries.some(row => row.going + row.maybe + row.out > 0)) {
          const sumDiv = document.createElement('div');
          sumDiv.className = 'rsvp-summary';
          sumDiv.innerHTML = summaries.map(row => `<strong>${escHtml(row.label)}:</strong> ${row.going} going &middot; ${row.maybe} maybe &middot; ${row.out} out`).join(' &nbsp;|&nbsp; ');
          li.appendChild(sumDiv);
        }
      }

      gamesList.appendChild(li);
    }
    dateGroup.appendChild(gamesList);
    container.appendChild(dateGroup);
  }
}

function renderIdentityBar() {
  const bar  = document.getElementById('identity-bar');
  if (!bar) return;
  bar.innerHTML = '';
  const role = currentUser?.role;

  if (['player', 'captain'].includes(role) && currentUser.linkedPlayerId) {
    const player = state.players.find(p => p.id === currentUser.linkedPlayerId);
    const team   = player ? state.teams.find(t => t.id === player.teamId) : null;
    if (player && team) {
      bar.innerHTML = `<div class="identity-bar"><span>Viewing as: <strong>${escHtml(player.name)}</strong> &mdash; ${escHtml(team.name)}</span></div>`;
    } else {
      bar.innerHTML = `<div class="identity-bar"><span style="color:#b1361b">⚠ Your player profile is not linked. Ask an admin to link your account in Admin Panel.</span></div>`;
    }
    return;
  }

  if (role === 'parent' && currentUser.linkedPlayerIds?.length) {
    const children = state.players.filter(p => currentUser.linkedPlayerIds.includes(p.id));
    const selected = currentUser._selectedChildId || currentUser.linkedPlayerIds[0];
    const opts = children.map(p => `<option value="${p.id}"${p.id === selected ? ' selected' : ''}>${escHtml(p.name)}</option>`).join('');
    bar.innerHTML = `<div class="identity-bar"><span>RSVP for:</span><select id="parent-child-sel">${opts}</select></div>`;
    bar.querySelector('#parent-child-sel').addEventListener('change', e => {
      currentUser._selectedChildId = e.target.value; renderScheduleView();
    });
    return;
  }

  if (role === 'visitor') {
    bar.innerHTML = currentUser?.uid
      ? '<div class="identity-bar"><span>Your account has read-only access.</span></div>'
      : `<div class="identity-bar"><span>Read-only view &mdash; <a href="#" id="visitor-signin-link" style="color:#1e6b4a;font-weight:600">Sign in</a> to RSVP</span></div>`;
    bar.querySelector('#visitor-signin-link')?.addEventListener('click', e => { e.preventDefault(); currentUser = null; showAuthScreen(); });
    return;
  }

  if (canEdit() && state.players.length > 0) {
    const opts = '<option value="">— none —</option>' + state.players.map(p => {
      const t = state.teams.find(t => t.id === p.teamId);
      return `<option value="${p.id}"${p.id === currentUser._impersonatingPlayerId ? ' selected' : ''}>${escHtml(p.name)}${t ? ' (' + escHtml(t.name) + ')' : ''}</option>`;
    }).join('');
    bar.innerHTML = `<div class="identity-bar"><span>RSVP as (admin):</span><select id="admin-rsvp-sel">${opts}</select></div>`;
    bar.querySelector('#admin-rsvp-sel').addEventListener('change', e => {
      currentUser._impersonatingPlayerId = e.target.value || null; renderScheduleView();
    });
  }
}

async function editGame(game = {}) {
  if (!canEdit()) return;
  if (state.teams.length < 2 || !state.fields.length) { showBanner('Add two teams and a field first.', 'error'); return; }
  const uid = currentUser.uid;
  const user = auth.currentUser, generation = authGeneration;
  const isCurrent = () => auth.currentUser === user && authGeneration === generation && currentUser?.uid === uid && canEdit();
  const newGameId = game.id ? null : doc(collection(db, 'games')).id;
  let creationNeedsRefresh = false;
  let scorekeepers = [], ruleProfiles = [];
  try {
    const snap = await getDocs(query(collection(db, 'users'), where('role', '==', 'scorekeeper')));
    scorekeepers = snap.docs.map(d => ({ id: d.id, name: d.data().displayName || d.data().email || d.id }));
    const profiles = await getDocs(collection(db, 'ruleProfiles'));
    ruleProfiles = profiles.docs.map(d => ({ id: d.id, profile: validateRulesProfile(d.data()) })).sort((a, b) => a.profile.name.localeCompare(b.profile.name));
  } catch (err) { showDbError(err); return; }
  if (!isCurrent()) return;
  openGameEditor({ game, teams: state.teams, fields: state.fields, config: state.scheduleConfig,
    scorekeepers, ruleProfiles,
    umpires: state.umpires.map(u => ({ id: u.id, name: u.name || u.displayName || u.email || u.id })),
    save: async values => {
      if (!isCurrent()) throw new Error('Your session changed. Reopen this game.');
      if (!game.id && gameCreationEndpoint(localMode)) {
        if (creationNeedsRefresh) throw new Error('Close this form and check the schedule before adding another game.');
        const revision = await getDocFromServer(doc(db, 'config', 'scheduleRevision'));
        if (!isCurrent()) throw new Error('Your session changed. Reopen this game.');
        const { id, ruleProfileId, ...creation } = values;
        const selected = ruleProfileId ? ruleProfiles.find(item => item.id === ruleProfileId) : null;
        if (ruleProfileId && !selected) throw new Error('Reopen this form to select current league rules.');
        try {
          await requestGameCreation({ endpoint: gameCreationEndpoint(localMode), gameId: newGameId,
            expectedScheduleRevision: scheduleRevision(revision.data()), values: { ...creation, ruleProfileId: ruleProfileId || null,
              ruleProfileRevision: selected?.profile.revision ?? null }, user, isCurrent });
        } catch (error) { if (error.requiresRefresh) creationNeedsRefresh = true; throw error; }
        showBanner('Game saved.', 'success');
        return;
      }
      const { ruleProfileId, ...gameValues } = values;
      const snapshot = await scheduleSnapshot();
      const fresh = snapshot.games;
      const games = fresh.docs.map(d => ({ id: d.id, ...d.data() }));
      const existing = game.id ? games.find(g => g.id === game.id) : null;
      if (game.id && !existing) throw new Error('This game was removed.');
      if (JSON.stringify(existing?.rulesSnapshot) !== JSON.stringify(game.rulesSnapshot)) throw new Error('Game rules changed in another session. Close and reopen the editor.');
      if (existing && ['date', 'time', 'fieldId', 'homeTeamId', 'awayTeamId', 'durationMinutes', 'umpireId', 'scorekeeperId', 'locked', 'status'].some(key => existing[key] !== game[key])) throw new Error('This game changed in another session. Close and reopen the editor.');
      if (existing?.status === 'completed' && (existing.homeTeamId !== values.homeTeamId || existing.awayTeamId !== values.awayTeamId)) throw new Error('Teams cannot be changed on a completed game.');
      const fields = snapshot.fields.docs.map(d => ({ id: d.id, ...d.data() }));
      const teams = snapshot.teams.docs.map(d => ({ id: d.id, ...d.data() }));
      const validated = validateGame(gameValues, { teams, fields, games, config: snapshot.config });
      if (ruleProfileId && !existing?.rulesSnapshot) {
        const chosen = ruleProfiles.find(item => item.id === ruleProfileId);
        const source = await getDoc(doc(db, 'ruleProfiles', ruleProfileId));
        if (!chosen || !source.exists() || source.data().revision !== chosen.profile.revision) throw new Error('League rules changed. Close and reopen the editor.');
        validated.rulesSnapshot = gameRulesSnapshot(existing ?? { status: 'scheduled' }, ruleProfileId, source.data());
        snapshot.ruleProfiles = [source];
      }
      const field = fields.find(f => f.id === values.fieldId);
      if (!field.hasLights) {
        const zip = field.zipCode && await fetchZipInfo(field.zipCode);
        const sun = zip && await fetchSunriseSunset(zip.lat, zip.lng, values.date, zip.timezone);
        if (!sun) throw new Error('Daylight could not be verified. Check the field ZIP code and try again.');
        const toMinutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
        if (values.time < sun.sunrise || toMinutes(values.time) + values.durationMinutes > toMinutes(sun.sunset)) throw new Error('This unlit field is unavailable outside daylight hours.');
      }
      if (!canEdit() || currentUser.uid !== uid) throw new Error('Your session changed. Reopen this game.');
      const { id, ...updates } = validated;
      const data = id ? { ...updates, ...reschedulingUpdate(existing) } : { ...updates, status: 'scheduled', homeScore: null, awayScore: null };
      const replacements = [{ ref: id ? doc(db, 'games', id) : doc(collection(db, 'games')), data }];
      // Production must deploy the event rules before enabling recorded edits.
      if (id && localMode) {
        Object.assign(data, scheduleChangeUpdate(existing, { ...existing, ...data }, uid, serverTimestamp()));
        if (data.lastScheduleChange) {
          const event = scheduleEvent(id, data.lastScheduleChange);
          replacements.push({ ref: doc(db, 'scheduleEvents', event.id), data: event.data });
        }
      }
      await publishSchedule(snapshot, [], replacements, uid);
      showBanner('Game saved.', 'success');
    },
  });
}

async function cancelGame(game) {
  if (!canEdit() || !confirm(`Cancel ${game.homeName} vs ${game.awayName}? The game record and attendance history will be kept.`)) return;
  const uid = currentUser.uid;
  try {
    await runTransaction(db, async transaction => {
      const ref = doc(db, 'games', game.id);
      const snapshot = await transaction.get(ref);
      const revisionRef = doc(db, 'config', 'scheduleRevision');
      const revision = await transaction.get(revisionRef);
      if (!canEdit() || currentUser.uid !== uid) throw new Error('Your session changed.');
      transaction.update(ref, cancellationUpdate(snapshot.exists() ? snapshot.data() : null));
      transaction.set(revisionRef, nextScheduleRevision(revision.data(), scheduleRevision(revision.data()), uid));
    });
    showBanner('Game cancelled.', 'success');
  } catch (err) { showDbError(err); }
}

function showInlineScoreEdit(li, game) {
  if (!canEdit()) return;
  if (game.automaticScoring) { editAutomaticScore(game); return; }
  if (game.lineScore) { editInning(game); return; }
  const matchupSpan = li.querySelector('.game-matchup');
  const scoreNode   = matchupSpan.querySelector('.score-display, .score-vs');
  const actionsSpan = li.querySelector('.game-actions');

  const homeInput = Object.assign(document.createElement('input'), { type:'number', min:'0', className:'score-input', value: game.homeScore ?? '', placeholder:'0' });
  const sep       = Object.assign(document.createElement('span'), { className:'score-sep', textContent:'–' });
  const awayInput = Object.assign(document.createElement('input'), { type:'number', min:'0', className:'score-input', value: game.awayScore ?? '', placeholder:'0' });

  scoreNode.replaceWith(homeInput, sep, awayInput);
  homeInput.setAttribute('aria-label', 'Home score');
  awayInput.setAttribute('aria-label', 'Away score');
  actionsSpan.innerHTML = `<button class="btn btn-primary btn-sm save-score-btn">Save</button><button class="btn btn-ghost btn-sm cancel-score-btn">Cancel</button>`;
  const correctionReason = document.createElement('input');
  correctionReason.className = 'correction-reason';
  correctionReason.placeholder = 'Correction reason'; correctionReason.maxLength = 300;
  correctionReason.setAttribute('aria-label', 'Correction reason');
  if (game.status === 'completed') actionsSpan.prepend(correctionReason);
  actionsSpan.querySelector('.cancel-score-btn').addEventListener('click', renderScheduleView);
  actionsSpan.querySelector('.save-score-btn').addEventListener('click', async event => {
    if (!canEdit()) return;
    let updates;
    try {
      updates = scoreUpdate(homeInput.value, awayInput.value);
      validateCorrectionReason(game.status, correctionReason.value);
    }
    catch (err) { showBanner(err.message, 'error'); return; }
    const button = event.currentTarget;
    button.disabled = true;
    const uid = currentUser.uid;
    const saved = await firestoreWrite(runTransaction(db, async transaction => {
      const ref = doc(db, 'games', game.id);
      const snapshot = await transaction.get(ref);
      if (!canEdit() || currentUser.uid !== uid) throw new Error('Your session changed.');
      if (!snapshot.exists() || snapshot.data().status === 'cancelled') throw new Error('This game was removed or cancelled. Refresh the schedule.');
      if (snapshot.data().automaticScoring !== undefined) throw new Error('Use play scoring for this automatic game.');
      if ((snapshot.data().scoreRevision ?? 0) !== (game.scoreRevision ?? 0)) throw new Error('The score changed in another session. Reopen the editor.');
      const patch = { ...updates, scoreRevision: (snapshot.data().scoreRevision ?? 0) + 1, scoredBy: uid };
      transaction.update(ref, snapshot.data().forfeit === undefined ? patch : { ...patch, forfeit: removedField() });
      transaction.set(doc(db, 'scoreEvents', `${game.id}_${patch.scoreRevision}`), { ...scoreHistoryEntry(game.id, snapshot.data(), patch, uid, correctionReason.value), recordedAt: serverTimestamp() });
    }));
    if (saved) showBanner('Result saved.', 'success');
    button.disabled = false;
  });
}

function recordForfeit(game) {
  if (!canEdit() || !canRecordForfeit(game)) return;
  const uid = currentUser.uid;
  openForfeitEditor(game, async ({ side, reason }) => {
    await runTransaction(db, async transaction => {
      const ref = doc(db, 'games', game.id);
      const snapshot = await transaction.get(ref);
      if (!canEdit() || currentUser.uid !== uid) throw new Error('Your session changed.');
      if (!snapshot.exists()) throw new Error('This game was removed. Refresh the schedule.');
      const current = snapshot.data();
      if ((current.scoreRevision ?? 0) !== (game.scoreRevision ?? 0)) throw new Error('The score changed in another session. Reopen the forfeit editor.');
      const patch = { ...forfeitUpdate(current, side), scoreRevision: (current.scoreRevision ?? 0) + 1, scoredBy: uid };
      transaction.update(ref, patch);
      transaction.set(doc(db, 'scoreEvents', `${game.id}_${patch.scoreRevision}`), { ...scoreHistoryEntry(game.id, current, patch, uid, reason), recordedAt: serverTimestamp() });
    });
    showBanner('Forfeit recorded.', 'success');
  });
}

async function handleClearSchedule() {
  if (!canEdit()) return;
  if (!confirm('Delete all unscored games? Games with scoring history will be kept. This cannot be undone.')) return;
  try {
    const uid = currentUser.uid;
    const snapshot = await scheduleSnapshot();
    const removable = snapshot.games.docs.filter(d => !hasRecordedScore(d.data()));
    if (!removable.length) { showBanner('No unscored games to clear.', 'success'); return; }
    await publishSchedule(snapshot, removable.map(d => d.ref), [], uid);
    showBanner('Unscored games cleared. Scoring history retained.', 'success');
  } catch (err) { showDbError(err); }
}

async function handleGenerateSchedule() {
  if (!canEdit()) return;
  if (state.teams.length < 2)    { showBanner('Need at least 2 teams.', 'error'); return; }
  if (state.fields.length === 0) { showBanner('Add at least one field.', 'error'); return; }
  const cfg = state.scheduleConfig;
  if (!cfg.startDate || !cfg.endDate)  { showBanner('Set season dates in Settings.', 'error'); return; }
  if (cfg.startDate > cfg.endDate)     { showBanner('Start date must be before end date.', 'error'); return; }
  try { validateScheduleConfig(cfg); } catch (err) { showBanner(err.message, 'error'); return; }

  const scheduled = state.games.filter(g => g.status === 'scheduled' && !g.locked && !hasRecordedScore(g));
  if (scheduled.length > 0 && !confirm(`Delete ${scheduled.length} existing scheduled game(s) and regenerate?`)) return;

  showBanner('Generating schedule…', 'success');
  try {
    const uid = currentUser.uid;
    const snapshot = await scheduleSnapshot();
    const existingGames = snapshot.games.docs.map(d => ({ id: d.id, ...d.data() }));
    const teams = snapshot.teams.docs.map(d => ({ id: d.id, ...d.data() }));
    const fields = snapshot.fields.docs.map(d => ({ id: d.id, ...d.data() }));
    const { games: newGames, skipped, daylightConstrainedCount } = await generateSchedule(teams, fields, snapshot.config, existingGames);
    if (skipped > 0 && !confirm(`${skipped} matchups do not fit. Publish ${newGames.length} games anyway?`)) return;
    if (newGames.length === 0) { showBanner('No games fit. The existing schedule has not been changed.', 'error'); return; }
    await publishSchedule(snapshot, snapshot.games.docs.filter(d => d.data().status === 'scheduled' && !d.data().locked && !hasRecordedScore(d.data())).map(d => d.ref), newGames.map(g => ({
      ref: doc(collection(db, 'games')),
      data: { ...g, homeScore: null, awayScore: null, status: 'scheduled' },
    })), uid);
    const parts = [`Schedule generated: ${newGames.length} game(s).`];
    if (daylightConstrainedCount > 0) parts.push(`${daylightConstrainedCount} field-date(s) daylight-limited.`);
    if (skipped > 0) parts.push(`${skipped} matchup(s) could not be scheduled.`);
    showBanner(parts.join(' '), skipped > 0 ? 'error' : 'success');
  } catch (err) { showDbError(err); }
}

// ── Roster View ────────────────────────────────────────────────────────────

function renderRosterView() {
  if (_viewingTeamId) {
    const team = state.teams.find(t => t.id === _viewingTeamId);
    if (team) { showTeamDetail(team); return; }
    _viewingTeamId = null;
  }
  showTeamList();
  const sub = document.getElementById('roster-subtitle');
  if (sub) sub.textContent = `${state.teams.length} TEAM${state.teams.length !== 1 ? 'S' : ''} · ${rosterPresentation(currentUser, state.players).count.toUpperCase()}`;
}

function showTeamList() {
  document.getElementById('team-list-view').style.display   = '';
  document.getElementById('team-detail-view').style.display = 'none';

  const addForm = document.getElementById('team-add-form');
  if (addForm) addForm.style.display = canEdit() ? '' : 'none';

  const list = document.getElementById('team-list'), msg = document.getElementById('no-teams-msg');
  list.innerHTML = '';

  if (state.teams.length === 0) {
    msg.style.display = '';
  } else {
    msg.style.display = 'none';
    state.teams.forEach(team => {
      const presentation = rosterPresentation(currentUser, state.players, team.id);
      const li  = document.createElement('li');
      li.innerHTML = `
        <span class="info">
          <button class="name-btn">${escHtml(team.name)}</button>
          <span class="sub">${team.color ? escHtml(team.color) + ' &bull; ' : ''}${team.homefield ? escHtml(team.homefield) : ''}</span>
        </span>
        <span class="badge">${escHtml(presentation.count)}</span>
        ${canEditTeam(team.id) ? '<button class="btn btn-ghost btn-sm edit-team-btn">Edit</button>' : ''}
        ${canEdit() ? `<button class="remove-btn">Remove</button>` : ''}`;
      li.querySelector('.edit-team-btn')?.addEventListener('click', () => editRosterRecord('team', team));
      li.querySelector('.name-btn').addEventListener('click', () => { _viewingTeamId = team.id; renderRosterView(); });
      li.querySelector('.remove-btn')?.addEventListener('click', () => removeTeam(team.id));
      list.appendChild(li);
    });
  }

  const allList = document.getElementById('all-players-list'), allMsg = document.getElementById('no-players-msg');
  const presentation = rosterPresentation(currentUser, state.players);
  document.getElementById('players-heading').textContent = presentation.heading;
  allMsg.textContent = presentation.empty;
  allList.innerHTML = '';
  if (state.players.length === 0) {
    allMsg.style.display = '';
  } else {
    allMsg.style.display = 'none';
    state.players.forEach(player => {
      const team = state.teams.find(t => t.id === player.teamId);
      const li   = document.createElement('li');
      li.innerHTML = `
        <span class="info">
          <span class="name">${player.number ? `<span class="jersey-badge">#${escHtml(player.number)}</span>` : ''}${escHtml(player.name)}${player.archived ? ' (Archived)' : ''}</span>
          <span class="sub">${team ? escHtml(team.name) : '<em>Unknown team</em>'}${player.phone ? ' &bull; ' + escHtml(player.phone) : ''}</span>
        </span>
        ${canEditTeam(player.teamId) ? `<button class="btn btn-ghost btn-sm edit-player-btn">Edit</button><button class="remove-btn">${player.archived ? 'Restore' : 'Archive'}</button>` : ''}`;
      li.querySelector('.edit-player-btn')?.addEventListener('click', () => editRosterRecord('player', player));
      li.querySelector('.remove-btn')?.addEventListener('click', () => removePlayer(player.id));
      allList.appendChild(li);
    });
  }
}

function showTeamDetail(team) {
  document.getElementById('team-list-view').style.display   = 'none';
  document.getElementById('team-detail-view').style.display = '';

  const sub = document.getElementById('roster-subtitle');
  if (sub) sub.textContent = team.name.toUpperCase();
  document.getElementById('team-detail-name').textContent = team.name;
  const presentation = rosterPresentation(currentUser, state.players, team.id);
  const meta = [team.color, team.homefield, presentation.note].filter(Boolean);
  document.getElementById('team-detail-meta').textContent = meta.join(' · ');

  const playerAddForm = document.getElementById('player-add-form');
  if (playerAddForm) playerAddForm.style.display = canEditTeam(team.id) ? '' : 'none';

  const roster = state.players.filter(p => p.teamId === team.id);
  const list   = document.getElementById('roster-list'), msg = document.getElementById('no-roster-msg');
  msg.textContent = presentation.empty;
  list.innerHTML = '';

  if (roster.length === 0) {
    msg.style.display = '';
  } else {
    msg.style.display = 'none';
    roster.forEach(player => {
      const li = document.createElement('li');
      li.innerHTML = `
        <span class="info">
          <span class="name">${player.number ? `<span class="jersey-badge">#${escHtml(player.number)}</span>` : ''}${escHtml(player.name)}${player.archived ? ' (Archived)' : ''}</span>
          ${player.phone ? `<span class="sub">${escHtml(player.phone)}</span>` : ''}
        </span>
        ${canEditTeam(team.id) ? `<button class="btn btn-ghost btn-sm edit-player-btn">Edit</button><button class="remove-btn">${player.archived ? 'Restore' : 'Archive'}</button>` : ''}`;
      li.querySelector('.edit-player-btn')?.addEventListener('click', () => editRosterRecord('player', player));
      li.querySelector('.remove-btn')?.addEventListener('click', () => removePlayer(player.id));
      list.appendChild(li);
    });
  }

  const upcomingSection = document.getElementById('team-upcoming-section');
  const today = localDateKey();
  const upcomingGames = state.games
    .filter(g => ['scheduled', 'live'].includes(g.status) && g.date >= today &&
                 (g.homeTeamId === team.id || g.awayTeamId === team.id))
    .slice(0, 5);

  if (upcomingGames.length === 0) {
    upcomingSection.innerHTML = '';
  } else {
    let html = '<hr class="section-divider"/><div class="section-heading">Upcoming Games</div><ul class="item-list">';
    for (const game of upcomingGames) {
      const isHome = game.homeTeamId === team.id;
      const opp    = isHome ? game.awayName : game.homeName;
      const activeIds = new Set(roster.filter(p => !p.archived).map(p => p.id));
      const gRsvps = state.rsvps.filter(r => isCurrentRsvp(r, game) && r.teamId === team.id && activeIds.has(r.playerId));
      const going  = gRsvps.filter(r => r.status === 'going').length;
      const maybe  = gRsvps.filter(r => r.status === 'maybe').length;
      const out    = gRsvps.filter(r => r.status === 'not_going').length;
      const line   = (going + maybe + out > 0) ? `${presentation.scope === 'linked' ? 'Linked players: ' : ''}${going} going · ${maybe} maybe · ${out} out` : '';
      html += `<li><span class="info">
        <span class="name">${escHtml(formatDateHeader(game.date))} ${escHtml(formatTime(game.time))} — ${isHome ? 'vs' : '@'} ${escHtml(opp)}</span>
        <span class="sub">${escHtml(game.fieldName)}${line ? ' · ' + line : ''}</span>
      </span></li>`;
    }
    html += '</ul>';
    upcomingSection.innerHTML = html;
  }
}

document.getElementById('add-team-btn').addEventListener('click', addTeam);
document.getElementById('team-name-input').addEventListener('keydown', e => { if (e.key === 'Enter') addTeam(); });

async function addTeam() {
  if (!canEdit()) return;
  const nameEl = document.getElementById('team-name-input'), colorEl = document.getElementById('team-color-input'), fieldEl = document.getElementById('team-homefield-input');
  const name = nameEl.value.trim();
  if (!name) return;
  if (!await saveTeam({ id: genId('team'), name, color: colorEl.value.trim(), homefield: fieldEl.value.trim() })) return;
  nameEl.value = ''; colorEl.value = ''; fieldEl.value = ''; nameEl.focus();
}

async function removeTeam(id) {
  if (!canEdit()) return;
  if (state.players.some(p => p.teamId === id) || state.games.some(g => g.homeTeamId === id || g.awayTeamId === id)) {
    showBanner('This team has roster or game history and cannot be removed.', 'error'); return;
  }
  const user = auth.currentUser;
  const team = state.teams.find(team => team.id === id);
  if (!team || !user) return;
  try {
    const expectedRosterRevision = rosterRevision((await getDoc(doc(db, 'config', 'rosterRevision'))).data());
    const expectedScheduleRevision = scheduleRevision((await getDoc(doc(db, 'config', 'scheduleRevision'))).data());
    const isCurrent = () => auth.currentUser?.uid === user.uid && canEdit();
    if (!isCurrent()) return;
    openTeamRemoval(team, async () => {
      await requestTeamDeletion({ endpoint: teamDeletionEndpoint(localMode), teamId: id, expectedRosterRevision, expectedScheduleRevision, user, isCurrent });
      if (_viewingTeamId === id) { _viewingTeamId = null; renderRosterView(); }
    });
  } catch (error) { if (auth.currentUser?.uid === user.uid) showBanner(error.message, 'error'); }
}

document.getElementById('add-player-btn').addEventListener('click', addPlayer);
document.getElementById('player-name-input').addEventListener('keydown', e => { if (e.key === 'Enter') addPlayer(); });

async function addPlayer() {
  if (!_viewingTeamId || !canEditTeam(_viewingTeamId)) return;
  const nameEl = document.getElementById('player-name-input'), numEl = document.getElementById('player-number-input'), phoneEl = document.getElementById('player-phone-input');
  const name = nameEl.value.trim();
  if (!name) return;
  if (!await savePlayer({ id: genId('player'), name, number: numEl.value.trim(), phone: phoneEl.value.trim(), teamId: _viewingTeamId })) return;
  nameEl.value = ''; numEl.value = ''; phoneEl.value = ''; nameEl.focus();
}

async function removePlayer(id) {
  const player = state.players.find(p => p.id === id);
  if (!player || !canEditTeam(player.teamId)) return;
  const archived = !player.archived;
  if (!confirm(`${archived ? 'Archive' : 'Restore'} ${player.name}? Account links and attendance history will be kept.`)) return;
  const uid = currentUser.uid;
  await firestoreWrite(runTransaction(db, async transaction => {
    const ref = doc(db, 'players', id);
    const snapshot = await transaction.get(ref);
    if (currentUser?.uid !== uid || !snapshot.exists() || !canEditTeam(snapshot.data().teamId)) throw new Error('Player access changed. Refresh the roster.');
    const patch = checkedArchiveUpdate(player, snapshot.data());
    transaction.update(ref, patch);
    transaction.set(doc(db, 'teamRoster', id), rosterEntry({ ...snapshot.data(), ...patch }));
  }));
}

function editRosterRecord(kind, record) {
  const teamId = kind === 'team' ? record.id : record.teamId;
  if (!canEditTeam(teamId)) return;
  const uid = currentUser.uid;
  openRosterEditor(kind, record, values => runTransaction(db, async transaction => {
    const ref = doc(db, kind === 'team' ? 'teams' : 'players', record.id);
    const snapshot = await transaction.get(ref);
    if (currentUser?.uid !== uid || !snapshot.exists() || !canEditTeam(kind === 'team' ? record.id : snapshot.data().teamId)) throw new Error('Access changed or record was removed. Refresh the roster.');
    const patch = checkedRosterUpdate(kind, record, snapshot.data(), values);
    transaction.update(ref, patch);
    if (kind === 'player') transaction.set(doc(db, 'teamRoster', record.id), rosterEntry({ ...snapshot.data(), ...patch }));
  }));
}

document.getElementById('team-back-btn').addEventListener('click', () => { _viewingTeamId = null; renderRosterView(); });

// ── League View ────────────────────────────────────────────────────────────

function renderScorekeeperView() {
  const container = document.getElementById('scorekeeper-games');
  container.replaceChildren();
  const games = state.games.filter(game => canScore(currentUser, game) && ['scheduled', 'live', 'completed'].includes(game.status));
  if (!games.length) { container.textContent = 'No games assigned.'; return; }
  for (const game of games) {
    const row = document.createElement('div'); row.className = 'schedule-game-row';
    const title = document.createElement('span');
    title.textContent = `${game.date} ${formatTime(game.time)} | ${game.fieldName} | ${game.homeName} ${game.homeScore ?? 0} - ${game.awayScore ?? 0} ${game.awayName}`;
    const status = document.createElement('span');
    status.textContent = game.status === 'live' ? `Live: ${game.half || 'top'} ${game.inning || 1}, ${game.balls || 0} balls, ${game.strikes || 0} strikes, ${game.outs || 0} outs` : game.status === 'completed' ? 'Final' : 'Scheduled';
    if (game.status === 'live') status.textContent += ` · Runners: ${baseLabel(game.bases)}`;
    const button = document.createElement('button'); button.className = 'btn btn-primary btn-sm'; button.textContent = 'Record score';
    button.onclick = () => {
      const uid = currentUser?.uid;
      openScoreEditor(game, values => runTransaction(db, async transaction => {
        const ref = doc(db, 'games', game.id);
        const snapshot = await transaction.get(ref);
        if (currentUser?.uid !== uid) throw new Error('Your session changed.');
        const { patch, entry } = liveScoreEntry(game.id, snapshot.exists() ? snapshot.data() : null, values, currentUser, game.scoreRevision ?? 0);
        transaction.update(ref, patch);
        transaction.set(doc(db, 'scoreEvents', `${game.id}_${patch.scoreRevision}`), { ...entry, recordedAt: serverTimestamp() });
      }));
    };
    const history = document.createElement('button'); history.className = 'btn btn-ghost btn-sm'; history.textContent = 'Score history';
    history.onclick = async () => {
      const uid = currentUser?.uid;
      history.disabled = true;
      try {
        const entries = await getDocs(query(collection(db, 'scoreEvents'), where('gameId', '==', game.id)));
        if (currentUser?.uid === uid && canScore(currentUser, game)) {
          const events = entries.docs.map(d => d.data());
          openScoreHistory(game, events, scoringPlayback(game, events));
        }
      } catch (error) { showDbError(error); }
      finally { history.disabled = false; }
    };
    row.append(title, status);
    if (game.status !== 'completed' && !game.automaticScoring) row.append(button);
    if (playScoringAvailable() && game.rulesSnapshot && (game.automaticScoring || (game.status === 'scheduled' && !hasRecordedScore(game)))) {
      const automatic = document.createElement('button'); automatic.className = 'btn btn-primary btn-sm'; automatic.textContent = game.automaticScoring ? 'Play scoring' : 'Start play scoring';
      automatic.onclick = () => editAutomaticScore(game);
      row.append(automatic);
    }
    const inning = document.createElement('button'); inning.className = 'btn btn-ghost btn-sm'; inning.textContent = 'Record inning';
    inning.onclick = () => editInning(game);
    if (!game.automaticScoring && (game.status !== 'completed' || canEdit())) row.append(inning);
    row.append(history); container.append(row);
    if (playScoringAvailable() && canEdit() && game.automaticScoring) {
      const correction = document.createElement('button'); correction.className = 'btn btn-ghost btn-sm'; correction.textContent = 'Correct play';
      correction.onclick = () => editCorrection(game); row.append(correction);
    }
  }
}

function editInning(game) {
  if (game.automaticScoring) return;
  if (!canScore(currentUser, game) || (game.status === 'completed' && !canEdit())) return;
  const uid = currentUser.uid;
  openInningEditor(game, values => runTransaction(db, async transaction => {
    const ref = doc(db, 'games', game.id);
    const current = await transaction.get(ref);
    if (currentUser?.uid !== uid || !current.exists() || !canScore(currentUser, current.data()) || (current.data().status === 'completed' && !canEdit())) throw new Error('Your scoring access changed.');
    const patch = { ...inningScoreUpdate(current.data(), values, game.scoreRevision ?? 0), scoredBy: uid };
    // Populate counters for a scorekeeper's first inning-only score update.
    for (const [key, value] of Object.entries({ half: 'top', balls: 0, strikes: 0, outs: 0 })) patch[key] = current.data()[key] ?? value;
    transaction.update(ref, patch);
    transaction.set(doc(db, 'scoreEvents', `${game.id}_${patch.scoreRevision}`), { ...scoreHistoryEntry(game.id, current.data(), patch, uid, values.reason), recordedAt: serverTimestamp() });
  }));
}

function playScoringAvailable() { return Boolean(automaticScoringEndpoint(localMode)); }

async function editCorrection(game) {
  if (!playScoringAvailable() || !canEdit()) return;
  const user = auth.currentUser, generation = authGeneration;
  const isCurrent = () => auth.currentUser === user && authGeneration === generation && currentUser?.uid === user?.uid && canEdit();
  const load = async () => {
    if (!isCurrent()) throw new Error('Your scoring session changed.');
    const snapshot = await getDocFromServer(doc(db, 'games', game.id));
    const history = await getDocsFromServer(query(collection(db, 'scoreEvents'), where('gameId', '==', game.id)));
    if (!isCurrent() || !snapshot.exists()) throw new Error('Your scoring session or game changed.');
    return { game: { ...snapshot.data(), id: snapshot.id }, entries: history.docs.map(item => item.data()) };
  };
  try {
    const initial = await load();
    openCorrectionEditor({ initial, load, isCurrent, uid: user.uid, save: (current, entries, action) => requestAutomaticPlay({
      endpoint: automaticScoringEndpoint(localMode), gameId: game.id, game: current, entries, action, user, isCurrent,
    }) });
  } catch (error) { showDbError(error); }
}

async function editAutomaticScore(game) {
  if (!playScoringAvailable() || !canScore(currentUser, game)) return;
  const user = auth.currentUser, generation = authGeneration;
  const isCurrent = () => auth.currentUser === user && authGeneration === generation && currentUser?.uid === user?.uid &&
    canScore(currentUser, state.games.find(item => item.id === game.id));
  const load = async () => {
    if (!isCurrent()) throw new Error('Your scoring session changed.');
    const snapshot = await getDocFromServer(doc(db, 'games', game.id));
    if (!isCurrent() || !snapshot.exists() || !canScore(currentUser, snapshot.data())) throw new Error('Your scoring access changed.');
    return { ...snapshot.data(), id: snapshot.id };
  };
  try {
    const fresh = await load();
    openAutomaticScoring({ game: fresh, load, isCurrent, save: (current, action) => requestAutomaticPlay({
      endpoint: automaticScoringEndpoint(localMode), gameId: game.id, game: current, action, user, isCurrent,
    }) });
  } catch (error) { showDbError(error); }
}

function renderLeagueView() {
  const container = document.getElementById('standings-container');
  if (!container) return;
  if (state.teams.length === 0 || !state.games.some(g => g.status === 'completed')) {
    container.innerHTML = '<p class="muted" style="padding:1rem 0;">No completed games yet. Standings will appear here once scores are recorded.</p>';
    return;
  }
  const rows = computeStandings();
  let html = `<table class="standings-table"><thead><tr>
    <th class="standings-rank">#</th><th>Team</th>
    <th>GP</th><th>W</th><th>L</th><th>T</th><th><abbr title="Win percentage (ties count as half a win)">PCT</abbr></th><th><abbr title="Games back">GB</abbr></th><th><abbr title="Runs scored">RS</abbr></th><th><abbr title="Runs allowed">RA</abbr></th><th><abbr title="Run differential">DIFF</abbr></th><th><abbr title="Forfeits">F</abbr></th>
  </tr></thead><tbody>`;
  rows.forEach((row, i) => {
    html += `<tr${i === 0 ? ' class="standings-leader"' : ''}>
      <td class="standings-rank">${i + 1}</td><td>${escHtml(row.name)}</td>
      <td>${row.GP}</td><td>${row.W}</td><td>${row.L}</td><td>${row.T}</td>
      <td><strong>${formatPct(row.PCT)}</strong></td><td>${formatGamesBack(row.GB)}</td>
      <td>${row.RS}</td><td>${row.RA}</td><td>${row.DIFF > 0 ? '+' : ''}${row.DIFF}</td><td>${row.F}</td>
    </tr>`;
  });
  container.innerHTML = html + '</tbody></table><p class="muted standings-note">Ranked by win percentage. Ties go to fewest forfeits, then head-to-head record, run differential and fewest runs allowed.</p>';
}

function computeStandings() {
  return standings(state.teams, state.games);
}

// ── Umpire View ────────────────────────────────────────────────────────────

function renderUmpireView() {
  renderUmpireKpi();
  renderUmpireGames();
}

function renderUmpireKpi() {
  const strip = document.getElementById('umpire-kpi');
  if (!strip) return;
  const today   = localDateKey();
  const myUid   = currentUser?.uid;
  const myGames = currentUser?.role === 'siteAdmin' ? state.games : state.games.filter(g => g.umpireId === myUid);
  const upcoming = upcomingGames(myGames, today, true).length;
  const done     = myGames.filter(g => g.status === 'completed').length;
  const umpDoc   = state.umpires.find(u => u.id === myUid);
  const payRate  = umpDoc?.payRate ?? 0;

  strip.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-left"><div class="kpi-label">Upcoming</div><div class="kpi-value">${upcoming}</div><div class="kpi-sub">assigned games</div></div>
      <div class="kpi-icon brand"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-left"><div class="kpi-label">Completed</div><div class="kpi-value">${done}</div><div class="kpi-sub">this season</div></div>
      <div class="kpi-icon muted-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-left"><div class="kpi-label">Season Earnings</div><div class="kpi-value">$${done * payRate}</div><div class="kpi-sub">$${payRate}/game</div></div>
      <div class="kpi-icon muted-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg></div>
    </div>`;
}

function renderUmpireGames() {
  const container = document.getElementById('umpire-games');
  if (!container) return;
  const today   = localDateKey();
  const myUid   = currentUser?.uid;
  const myGames = currentUser?.role === 'siteAdmin' ? state.games : state.games.filter(g => g.umpireId === myUid);

  if (myGames.length === 0) {
    container.innerHTML = `<div class="schedule-empty"><p class="muted">No games assigned yet.</p></div>`;
    return;
  }

  const upcoming = upcomingGames(myGames, today, true);
  const past     = myGames.filter(g => g.status === 'completed' || g.date < today);
  let html = '';

  const gameRow = (game, dim) => `
    <div class="schedule-game-row" style="margin-bottom:6px;${dim ? 'opacity:0.65' : ''}">
      <span class="game-time">${escHtml(formatTime(game.time))}</span>
      <span class="game-field">${escHtml(game.fieldName)}</span>
      <span class="game-matchup">
        <span class="team-name-home">${escHtml(game.homeName)}</span>
        <span class="score-vs">vs</span>
        <span class="team-name-away">${escHtml(game.awayName)}</span>
      </span>
      <span class="game-actions">
        <span class="chip ${game.status === 'completed' ? 'chip-brand' : 'chip-default'}">${game.status === 'completed' ? 'Completed' : 'Scheduled'}</span>
      </span>
    </div>`;

  if (upcoming.length > 0) {
    html += `<div class="section-heading">Upcoming</div>`;
    upcoming.forEach(g => html += gameRow(g, false));
  }
  if (past.length > 0) {
    html += `<div class="section-heading" style="margin-top:24px">Past</div>`;
    past.slice(0, 10).forEach(g => html += gameRow(g, true));
  }
  container.innerHTML = html;
}

// ── Settings View ──────────────────────────────────────────────────────────

function renderSettingsView() {
  renderFieldsSection();
  renderScheduleConfigSection();
  renderRulesSection();
}

function renderRulesSection() {
  const section = document.getElementById('rule-profiles-section'); section.hidden = !canEdit();
  const list = document.getElementById('rule-profiles-list'); list.replaceChildren();
  const add = document.getElementById('new-rule-profile-btn'); add.disabled = state.ruleProfilesStatus !== 'ready'; add.onclick = () => editRulesProfile(null);
  if (!canEdit()) return;
  if (state.ruleProfilesStatus !== 'ready' || !state.ruleProfiles.length) {
    const message = document.createElement('p'); message.className = 'muted';
    message.textContent = state.ruleProfilesStatus === 'loading' ? 'Loading profiles...' : state.ruleProfilesStatus === 'error' ? 'Could not load profiles. Refresh to retry.' : 'No rule profiles.';
    list.append(message); return;
  }
  for (const item of state.ruleProfiles) {
    const row = document.createElement('div'); row.className = 'rule-profile-row';
    const title = document.createElement('span'); title.textContent = `${item.profile.name} (revision ${item.profile.revision})`;
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'btn btn-ghost btn-sm'; edit.textContent = 'Edit'; edit.setAttribute('aria-label', `Edit rule profile ${item.profile.name}`);
    edit.onclick = () => editRulesProfile(item); row.append(title, edit); list.append(row);
  }
}

function editRulesProfile(item) {
  if (!canEdit()) return;
  const uid = currentUser.uid, expected = item?.profile.revision ?? 0;
  const ref = doc(db, 'ruleProfiles', item?.id ?? genId('rules'));
  try {
    openRulesEditor(item?.profile ?? null, async values => {
      await runTransaction(db, async tx => {
        const snapshot = await tx.get(ref);
        if (currentUser?.uid !== uid || !canEdit()) throw new Error('Your account changed. Reopen settings before saving.');
        tx.set(ref, nextRulesProfile(snapshot.exists() ? snapshot.data() : null, values, expected));
      });
      if (currentUser?.uid === uid) showBanner('Rule profile saved.', 'success');
    });
  } catch (error) { showBanner(error.message, 'error'); }
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function renderFieldsSection() {
  const list = document.getElementById('fields-list'), noMsg = document.getElementById('no-fields-msg');
  if (!list || !noMsg) return;
  list.innerHTML = '';

  const fieldAddForm = document.getElementById('field-add-form');
  if (fieldAddForm) fieldAddForm.style.display = canEdit() ? '' : 'none';

  if (state.fields.length === 0) {
    noMsg.style.display = '';
  } else {
    noMsg.style.display = 'none';
    state.fields.forEach(field => {
      const days   = Array.isArray(field.availableDays) ? field.availableDays : [];
      const dayStr = days.map(d => DAY_LABELS[d]).join(', ');
      const li     = document.createElement('li');
      li.innerHTML = `
        <span class="info">
          <span class="name"><span class="field-lights-icon">${field.hasLights ? '💡' : '🌙'}</span>${escHtml(field.name)}</span>
          <span class="sub">${dayStr || 'No days'} · ${escHtml(field.openTime)} – ${escHtml(field.closeTime)}${field.zipCode ? ' · ZIP ' + escHtml(field.zipCode) : ''}</span>
        </span>
        ${canEdit() ? `<button class="btn btn-ghost btn-sm edit-field-btn" ${fieldUpdateEndpoint(localMode) ? '' : 'disabled title="Field editing awaits league service deployment"'}>Edit</button><button class="remove-btn" ${fieldDeletionEndpoint(localMode) ? '' : 'disabled title="Field removal awaits league service deployment"'}>Remove</button>` : ''}`;
      li.querySelector('.edit-field-btn')?.addEventListener('click', () => editField(field));
      li.querySelector('.remove-btn')?.addEventListener('click', async event => {
        if (!fieldDeletionEndpoint(localMode)) return;
        if (state.games.some(g => g.fieldId === field.id)) { showBanner('This field has game history and cannot be removed.', 'error'); return; }
        if (!canEdit() || !confirm('Remove this field?')) return;
        const button = event.currentTarget; button.disabled = true;
        try { await deleteField(field.id); } finally { if (button.isConnected) button.disabled = false; }
      });
      list.appendChild(li);
    });
  }
}

function editField(field) {
  if (!canEdit() || !fieldUpdateEndpoint(localMode)) return;
  const user = auth.currentUser, generation = authGeneration;
  const isCurrent = () => auth.currentUser === user && authGeneration === generation && currentUser?.uid === user?.uid && canEdit();
  let needsRefresh = false;
  openFieldEditor(field, async values => {
    if (needsRefresh) throw new Error('Close and reopen the field editor before trying again.');
    if (!isCurrent()) throw new Error('Your session changed.');
    const revision = await getDocFromServer(doc(db, 'config', 'scheduleRevision'));
    if (!isCurrent()) throw new Error('Your session changed.');
    const existingField = await getDocFromServer(doc(db, 'fields', field.id));
    if (!isCurrent()) throw new Error('Your session changed.');
    if (!existingField.exists() || Object.keys(values).some(key => JSON.stringify(existingField.data()[key] ?? '') !== JSON.stringify(field[key] ?? ''))) throw new Error('This field changed. Close and reopen the editor.');
    try {
      await requestFieldUpdate({ endpoint: fieldUpdateEndpoint(localMode), fieldId: field.id,
        expectedScheduleRevision: scheduleRevision(revision.data()), values, user, isCurrent });
    } catch (error) {
      if (error.requiresRefresh) needsRefresh = true;
      throw error;
    }
  });
}

async function addField() {
  if (!canEdit()) return;
  const nameEl = document.getElementById('field-name-input'), openEl = document.getElementById('field-open-input');
  const closeEl = document.getElementById('field-close-input'), lightsEl = document.getElementById('field-lights-input');
  const zipEl   = document.getElementById('field-zip-input');
  const name = nameEl.value.trim(), openTime = openEl.value, closeTime = closeEl.value;
  if (!name)                   { alert('Please enter a field name.'); return; }
  if (!openTime || !closeTime) { alert('Please set open and close times.'); return; }
  const days = [];
  DAY_LABELS.forEach((_, i) => { const cb = document.getElementById(`field-day-${i}`); if (cb?.checked) days.push(i); });
  if (days.length === 0)       { alert('Select at least one available day.'); return; }
  let values;
  try { values = fieldUpdate({ name, availableDays: days, openTime, closeTime, hasLights: lightsEl?.checked ?? false, zipCode: zipEl?.value.trim() ?? '' }); }
  catch (err) { showBanner(err.message, 'error'); return; }
  if (!await saveField({ id: genId('field'), ...values })) return;
  nameEl.value = ''; openEl.value = ''; closeEl.value = '';
  if (lightsEl) lightsEl.checked = false;
  if (zipEl)    zipEl.value = '';
  DAY_LABELS.forEach((_, i) => { const cb = document.getElementById(`field-day-${i}`); if (cb) cb.checked = false; });
}

function renderScheduleConfigSection() {
  const cfg = state.scheduleConfig;
  const durEl = document.getElementById('cfg-game-duration'), bufEl = document.getElementById('cfg-buffer-minutes');
  const startEl = document.getElementById('cfg-start-date'), endEl = document.getElementById('cfg-end-date');
  const rndEl   = document.getElementById('cfg-rounds');
  if (!durEl) return;

  durEl.value = cfg.gameDuration; bufEl.value = cfg.bufferMinutes;
  startEl.value = cfg.startDate; endEl.value = cfg.endDate; rndEl.value = cfg.rounds;
  const disabled = !canEdit();
  [durEl, bufEl, startEl, endEl, rndEl].forEach(el => { el.disabled = disabled; });

  const saveBtn = document.getElementById('save-config-btn');
  if (saveBtn) {
    saveBtn.style.display = canEdit() ? '' : 'none';
    const newBtn = saveBtn.cloneNode(true);
    saveBtn.parentNode.replaceChild(newBtn, saveBtn);
    newBtn.addEventListener('click', () => {
      if (!canEdit()) return;
      const config = { gameDuration: Number(durEl.value), bufferMinutes: Number(bufEl.value), startDate: startEl.value, endDate: endEl.value, rounds: Number(rndEl.value) };
      try { validateScheduleConfig(config); } catch (err) { showBanner(err.message, 'error'); return; }
      saveScheduleConfig(config, cfg)
        .then(saved => { if (saved) showBanner('Schedule config saved.', 'success'); });
    });
  }
}

document.getElementById('add-field-btn').addEventListener('click', addField);

// ── Admin Panel ────────────────────────────────────────────────────────────

function renderAdminView() {
  if (currentUser?.role !== 'siteAdmin') return;

  document.getElementById('admin-refresh-btn').onclick = () => renderAdminView();
  document.getElementById('admin-invite-btn').onclick = createInvitation;
  renderInvitations();
  renderProblemReports();

  const container = document.getElementById('admin-users-list');
  const noMsg     = document.getElementById('admin-no-users-msg');
  if (!container) return;

  if (state.allUsers.length === 0) {
    container.innerHTML = ''; noMsg.style.display = ''; return;
  }
  noMsg.style.display = 'none';

  container.innerHTML = state.allUsers.map(user => `
    <div class="admin-user-row" data-uid="${escHtml(user.id)}">
      <div class="admin-user-info">
        <div class="admin-user-name">${escHtml(user.displayName || user.email || user.id)}</div>
        <div class="admin-user-email">${escHtml(user.email || '')}</div>
      </div>
      <div class="admin-user-controls">
        <span>${escHtml(ROLE_LABELS[user.role] ?? user.role)}</span>
        <button class="btn btn-primary btn-sm admin-save-user-btn" ${profileAccessEndpoint(localMode) ? '' : 'disabled title="Account access editing awaits league service deployment"'}>Edit access</button>
      </div>
    </div>`).join('');

  container.querySelectorAll('.admin-save-user-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const row      = btn.closest('.admin-user-row');
      const uid      = row.dataset.uid;
      const target = state.allUsers.find(user => user.id === uid);
      if (target) editUserAccess(target);
    });
  });
}

function invitationUrl(id) {
  const url = new URL(window.location.href);
  url.searchParams.set('invite', id);
  url.hash = '';
  return url.href;
}

function createInvitation() {
  if (currentUser?.role !== 'siteAdmin') return;
  const uid = currentUser.uid;
  openInvitationCreator({ teams: state.teams, players: state.players, roleLabels: ROLE_LABELS,
    create: async details => {
      if (currentUser?.uid !== uid || currentUser.role !== 'siteAdmin') throw new Error('Your session changed.');
      const ref = doc(collection(db, 'invitations'));
      await setDoc(ref, { ...details, status: 'pending', createdBy: uid, createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 6 * 86400000) });
      if (currentUser?.uid === uid) renderInvitations();
      return invitationUrl(ref.id);
    },
  });
}

async function renderProblemReports() {
  const container = document.getElementById('admin-problems-list');
  const clear = document.getElementById('admin-problems-clear-btn');
  if (!container || currentUser?.role !== 'siteAdmin') return;
  const uid = currentUser.uid;
  try {
    const snapshot = await getDocs(query(collection(db, 'clientErrors'), orderBy('createdAt', 'desc'), limit(30)));
    if (currentUser?.uid !== uid || currentUser.role !== 'siteAdmin') return;
    container.replaceChildren();
    if (clear) clear.hidden = snapshot.empty;
    if (snapshot.empty) { container.textContent = 'No problems reported.'; return; }
    for (const item of snapshot.docs) {
      const report = item.data();
      const row = document.createElement('div'); row.className = 'admin-user-row';
      const info = document.createElement('div'); info.className = 'admin-user-info';
      const title = document.createElement('div'); title.className = 'admin-user-name'; title.textContent = report.message;
      const when = report.createdAt?.toDate?.().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) ?? '';
      const detail = document.createElement('div'); detail.className = 'admin-user-email';
      detail.textContent = [when, ROLE_LABELS[report.role] ?? report.role, report.where, report.code, report.release === 'dev' ? '' : `release ${report.release.slice(0, 7)}`].filter(Boolean).join(' · ');
      info.append(title, detail); row.append(info); container.append(row);
    }
    if (clear) clear.onclick = async () => {
      if (currentUser?.uid !== uid || currentUser.role !== 'siteAdmin' || !confirm(`Clear these ${snapshot.size} problem reports?`)) return;
      clear.disabled = true;
      try { await Promise.all(snapshot.docs.map(item => deleteDoc(item.ref))); await renderProblemReports(); }
      catch (error) { showDbError(error); }
      finally { clear.disabled = false; }
    };
  } catch (error) {
    if (currentUser?.uid !== uid) return;
    // Until the database rules that allow reports are deployed, this list cannot load.
    container.textContent = error?.code === 'permission-denied' ? 'Problem reports start once the updated database rules are deployed.' : 'Problem reports could not be loaded.';
    if (clear) clear.hidden = true;
  }
}

async function renderInvitations() {
  const container = document.getElementById('admin-invitations-list');
  if (!container || currentUser?.role !== 'siteAdmin') return;
  const uid = currentUser.uid;
  try {
    const snapshot = await getDocs(collection(db, 'invitations'));
    if (currentUser?.uid !== uid || currentUser.role !== 'siteAdmin') return;
    container.replaceChildren();
    if (snapshot.empty) { container.textContent = 'No invitations.'; return; }
    for (const item of snapshot.docs) {
      const invite = item.data();
      const expired = invite.expiresAt.toMillis() <= Date.now();
      const row = document.createElement('div'); row.className = 'admin-user-row';
      const text = document.createElement('span'); text.textContent = `${invite.email} - ${ROLE_LABELS[invite.role] || invite.role} - ${invite.status === 'pending' && expired ? 'expired' : invite.status}`;
      row.append(text);
      if (invite.status === 'pending' && !expired) {
        const link = document.createElement('input'); link.readOnly = true; link.value = invitationUrl(item.id); link.setAttribute('aria-label', `Invitation link for ${invite.email}`); link.style.minWidth = '0';
        link.onclick = () => link.select();
        const revoke = document.createElement('button'); revoke.className = 'btn btn-ghost btn-sm'; revoke.textContent = 'Revoke';
        revoke.onclick = async () => {
          if (currentUser?.uid !== uid || currentUser.role !== 'siteAdmin' || !confirm(`Revoke the invitation for ${invite.email}?`)) return;
          revoke.disabled = true;
          if (await firestoreWrite(updateDoc(item.ref, { status: 'revoked' }))) renderInvitations();
          else revoke.disabled = false;
        };
        row.append(link, revoke);
      }
      container.append(row);
    }
  } catch (error) {
    if (currentUser?.uid === uid) container.textContent = `Invitations unavailable: ${error.message}`;
  }
}

async function showPendingInvitation() {
  const id = new URLSearchParams(window.location.search).get('invite');
  const user = auth.currentUser;
  if (!id || !user || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return;
  try {
    const ref = doc(db, 'invitations', id);
    const snapshot = await getDoc(ref);
    if (auth.currentUser?.uid !== user.uid) return;
    if (!snapshot.exists()) throw new Error('Invitation unavailable for this account.');
    const invitation = snapshot.data();
    if (invitation.status !== 'pending' || invitation.expiresAt.toMillis() <= Date.now()) throw new Error('This invitation is expired or no longer pending.');
    openInvitationRecipient({ invitation, roleLabel: ROLE_LABELS[invitation.role] || invitation.role,
      verify: async () => {
        if (auth.currentUser?.uid !== user.uid) throw new Error('Your session changed.');
        await sendEmailVerification(user);
      },
      accept: async () => {
        if (auth.currentUser?.uid !== user.uid) throw new Error('Your session changed.');
        await reload(user);
        await user.getIdToken(true);
        if (!user.emailVerified) throw new Error('Verify your email address before accepting.');
        if (invitation.role === 'parent') {
          await requestParentAcceptance({ endpoint: parentInvitationEndpoint(localMode), invitationId: id, user,
            isCurrent: () => auth.currentUser?.uid === user.uid });
        } else await runTransaction(db, async transaction => {
          const fresh = await transaction.get(ref);
          const profileRef = doc(db, 'users', user.uid);
          const profile = await transaction.get(profileRef);
          if (auth.currentUser?.uid !== user.uid) throw new Error('Your session changed.');
          const invite = fresh.data();
          if (!invite || invite.status !== 'pending' || invite.expiresAt.toMillis() <= Date.now()) throw new Error('Invitation is no longer available.');
          if (invite.email !== user.email?.toLowerCase()) throw new Error('Sign in with the invited email address.');
          if (!profile.exists() || !['player', 'visitor'].includes(profile.data().role)) throw new Error('An admin must update this existing staff account directly.');
          transaction.update(profileRef, invitationProfilePatch(id, invite));
          transaction.update(ref, { status: 'accepted', acceptedBy: user.uid, acceptedAt: serverTimestamp() });
        });
        if (auth.currentUser?.uid !== user.uid) throw new Error('Your session changed.');
        const url = new URL(window.location.href); url.searchParams.delete('invite');
        window.location.replace(url.href);
      },
    });
  } catch (error) { if (auth.currentUser?.uid === user.uid) showBanner(error.message, 'error'); }
}

// ── Timezone + sunrise/sunset ──────────────────────────────────────────────

const STATE_TZ = {
  AL:'America/Chicago',AK:'America/Anchorage',AZ:'America/Phoenix',AR:'America/Chicago',CA:'America/Los_Angeles',
  CO:'America/Denver',CT:'America/New_York',DE:'America/New_York',DC:'America/New_York',FL:'America/New_York',
  GA:'America/New_York',HI:'Pacific/Honolulu',ID:'America/Boise',IL:'America/Chicago',IN:'America/Indiana/Indianapolis',
  IA:'America/Chicago',KS:'America/Chicago',KY:'America/New_York',LA:'America/Chicago',ME:'America/New_York',
  MD:'America/New_York',MA:'America/New_York',MI:'America/Detroit',MN:'America/Chicago',MS:'America/Chicago',
  MO:'America/Chicago',MT:'America/Denver',NE:'America/Chicago',NV:'America/Los_Angeles',NH:'America/New_York',
  NJ:'America/New_York',NM:'America/Denver',NY:'America/New_York',NC:'America/New_York',ND:'America/Chicago',
  OH:'America/New_York',OK:'America/Chicago',OR:'America/Los_Angeles',PA:'America/New_York',RI:'America/New_York',
  SC:'America/New_York',SD:'America/Chicago',TN:'America/Chicago',TX:'America/Chicago',UT:'America/Denver',
  VT:'America/New_York',VA:'America/New_York',WA:'America/Los_Angeles',WV:'America/New_York',WI:'America/Chicago',WY:'America/Denver',
};

const zipCache = new Map(), sunCache = new Map();

async function fetchZipInfo(zip) {
  if (zipCache.has(zip)) return zipCache.get(zip);
  try {
    const r = await fetch(`https://api.zippopotam.us/us/${zip}`);
    if (!r.ok) return null;
    const d = await r.json();
    const place = d.places[0], st = place['state abbreviation'];
    const info = { lat: parseFloat(place.latitude), lng: parseFloat(place.longitude), timezone: STATE_TZ[st] || 'America/Chicago' };
    zipCache.set(zip, info); return info;
  } catch { return null; }
}

async function fetchSunriseSunset(lat, lng, date, timezone) {
  const key = `${lat},${lng},${date}`;
  if (sunCache.has(key)) return sunCache.get(key);
  try {
    const r = await fetch(`https://api.sunrise-sunset.org/json?lat=${lat}&lng=${lng}&date=${date}&formatted=0`);
    if (!r.ok) return null;
    const d = await r.json();
    if (d.status !== 'OK') return null;
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false });
    const norm = t => t.startsWith('24') ? '00' + t.slice(2) : t;
    const result = { sunrise: norm(fmt.format(new Date(d.results.sunrise))), sunset: norm(fmt.format(new Date(d.results.sunset))) };
    sunCache.set(key, result); return result;
  } catch { return null; }
}

function clampTimeToWindow(t, min, max) { return t < min ? min : t > max ? max : t; }

// ── Auto-Scheduler ─────────────────────────────────────────────────────────

async function generateSchedule(teams, fields, config, existingGames = state.games) {
  validateScheduleConfig(config);
  const matchups = [];
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      for (let r = 0; r < config.rounds; r++) {
        if (r % 2 === 0) { matchups.push({ home: teams[i], away: teams[j] }); matchups.push({ home: teams[j], away: teams[i] }); }
        else             { matchups.push({ home: teams[j], away: teams[i] }); matchups.push({ home: teams[i], away: teams[j] }); }
      }
    }
  }
  for (let i = matchups.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [matchups[i], matchups[j]] = [matchups[j], matchups[i]];
  }

  const slots = [];
  const gameDur = Number(config.gameDuration), bufferMins = Number(config.bufferMinutes);
  const interval = gameDur + bufferMins;
  let daylightConstrainedCount = 0;

  const [sy, sm, sd] = config.startDate.split('-').map(Number);
  const [ey, em, ed] = config.endDate.split('-').map(Number);
  const start = new Date(sy, sm - 1, sd), end = new Date(ey, em - 1, ed);

  for (let cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 1)) {
    const dow = cur.getDay();
    const dateStr = localDateKey(cur);

    for (const field of fields) {
      if (!(Array.isArray(field.availableDays) ? field.availableDays : []).includes(dow)) continue;
      let sun = null;
      if (!field.hasLights) {
        const zi = field.zipCode && await fetchZipInfo(field.zipCode);
        if (zi) sun = await fetchSunriseSunset(zi.lat, zi.lng, dateStr, zi.timezone);
      }
      const window = fieldWindow(field, sun);
      if (!window) { daylightConstrainedCount++; continue; }
      const { open: effOpen, close: effClose } = window;
      if (effOpen !== field.openTime || effClose !== field.closeTime) daylightConstrainedCount++;

      const [oh, om] = effOpen.split(':').map(Number), [ch, cm] = effClose.split(':').map(Number);
      let slotStart = oh * 60 + om;
      while (slotStart + gameDur <= ch * 60 + cm) {
        const hh = String(Math.floor(slotStart / 60)).padStart(2, '0'), min = String(slotStart % 60).padStart(2, '0');
        slots.push({ date: dateStr, time: `${hh}:${min}`, fieldId: field.id, fieldName: field.name });
        slotStart += interval;
      }
    }
  }

  slots.sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.time !== b.time ? a.time.localeCompare(b.time) : a.fieldId.localeCompare(b.fieldId));

  const preserved = existingGames.filter(g => g.status !== 'scheduled' || g.locked || hasRecordedScore(g));
  return { ...allocateMatchups(remainingMatchups(matchups, preserved), slots, gameDur, bufferMins, preserved), daylightConstrainedCount };
}

// ── Mobile sidebar drawer ──────────────────────────────────────────────────

function openSidebar() {
  if (window.innerWidth > 720) return;
  document.getElementById('sidebar').inert = false;
  document.getElementById('main-wrapper').inert = true;
  document.getElementById('hamburger-btn').setAttribute('aria-expanded', 'true');
  document.getElementById('sidebar').classList.add('sidebar-open');
  document.getElementById('sidebar-backdrop').classList.add('visible');
  document.body.style.overflow = 'hidden';
  document.getElementById('close-menu-btn').focus();
}

function closeSidebar(restoreFocus = true) {
  const wasOpen = document.getElementById('sidebar').classList.contains('sidebar-open');
  document.getElementById('sidebar').inert = window.innerWidth <= 720;
  document.getElementById('main-wrapper').inert = false;
  document.getElementById('hamburger-btn').setAttribute('aria-expanded', 'false');
  document.getElementById('sidebar').classList.remove('sidebar-open');
  document.getElementById('sidebar-backdrop').classList.remove('visible');
  document.body.style.overflow = '';
  if (wasOpen && restoreFocus && window.innerWidth <= 720) document.getElementById('hamburger-btn').focus();
}

document.getElementById('hamburger-btn').addEventListener('click', openSidebar);
document.getElementById('sidebar-backdrop').addEventListener('click', () => closeSidebar());
document.getElementById('close-menu-btn').addEventListener('click', () => closeSidebar());
window.matchMedia('(max-width: 720px)').addEventListener('change', () => closeSidebar(false));
closeSidebar(false);

document.getElementById('sidebar').addEventListener('keydown', event => {
  if (!document.getElementById('sidebar').classList.contains('sidebar-open')) return;
  if (event.key === 'Escape') { event.preventDefault(); closeSidebar(); }
  if (event.key !== 'Tab') return;
  const items = [...document.getElementById('sidebar').querySelectorAll('button, input, select, a[href], [tabindex="0"]')].filter(item => !item.disabled && item.getClientRects().length);
  const first = items[0], last = items.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
});

// ── Utilities ──────────────────────────────────────────────────────────────

function formatDateHeader(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatTime(timeStr) {
  const [h, min] = timeStr.split(':').map(Number);
  return `${h % 12 || 12}:${String(min).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function showBanner(msg, type = 'error') {
  const el = document.getElementById('db-banner');
  clearTimeout(el._t);
  el.textContent = msg; el.className = `db-banner--${type}`; el.style.display = 'block';
  el.setAttribute('role', 'status');
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '\u00d7';
  close.setAttribute('aria-label', 'Dismiss notification'); close.title = 'Dismiss notification';
  close.onclick = () => { clearTimeout(el._t); el.style.display = 'none'; }; el.append(close);
  if (type !== 'error' && type !== 'pending') el._t = setTimeout(() => { el.style.display = 'none'; }, 6000);
}

function escHtml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

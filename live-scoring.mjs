import { parseScore } from './results.mjs';
import { baseOccupancy } from './base-occupancy.mjs';
import { scoreHistoryEntry } from './score-history.mjs';
import { scoreCounterLimits } from './league-rules.mjs';

export function liveScoreEntry(gameId, game, values, user, expectedRevision) {
  const patch = liveScoreUpdate(game, values, user, expectedRevision);
  return { patch, entry: scoreHistoryEntry(gameId, game, patch, user.uid, values.note || '') };
}

// A scorekeeper scores a game when it is assigned to them, or when their account is
// linked to one of the two teams playing (a team's own scorekeeper).
export function scorekeeperCovers(user, game) {
  return Boolean(user?.role === 'scorekeeper' && game && (game.scorekeeperId === user.uid ||
    (typeof user.linkedTeamId === 'string' && user.linkedTeamId !== '' &&
      [game.homeTeamId, game.awayTeamId].includes(user.linkedTeamId))));
}

export function canScore(user, game) {
  return Boolean(user?.uid && game && (['siteAdmin', 'commissioner', 'leagueManager'].includes(user.role) ||
    scorekeeperCovers(user, game)));
}

export function liveScoreUpdate(game, values, user, expectedRevision) {
  if (!canScore(user, game)) throw new Error('You are not assigned to score this game.');
  if (game.automaticScoring !== undefined) throw new Error('Use play scoring for this automatic game.');
  if (!['scheduled', 'live'].includes(game.status)) throw new Error('This game is no longer open for live scoring.');
  if ((game.scoreRevision ?? 0) !== expectedRevision) throw new Error('The score changed in another session. Close and reopen the editor.');
  if (!['live', 'completed'].includes(values.status)) throw new Error('Choose a valid game status.');
  const updates = { homeScore: parseScore(values.homeScore), awayScore: parseScore(values.awayScore), status: values.status };
  if (game.lineScore && (updates.homeScore !== game.homeScore || updates.awayScore !== game.awayScore)) throw new Error('Use Record inning to change this game\'s totals.');
  const limits = scoreCounterLimits(game);
  for (const [name, min, max] of [['inning', 1, 99], ['balls', 0, limits.balls], ['strikes', 0, limits.strikes], ['outs', 0, limits.outs]]) {
    const number = Number(values[name]);
    if (values[name] === '' || values[name] == null || !Number.isInteger(number) || number < min || number > max) throw new Error(`Invalid ${name}.`);
    updates[name] = number;
  }
  if (!['top', 'bottom'].includes(values.half)) throw new Error('Choose top or bottom of the inning.');
  return { ...updates, half: values.half, bases: baseOccupancy(values.bases === undefined ? game.bases : values.bases), scoreRevision: expectedRevision + 1, scoredBy: user.uid };
}

export function openScoreEditor(game, save) {
  const limits = scoreCounterLimits(game);
  const rules = game.rulesSnapshot?.rules;
  document.getElementById('score-editor-dialog')?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'score-editor-dialog'; dialog.className = 'game-editor-dialog';
  dialog.setAttribute('aria-labelledby', 'score-editor-title');
  const form = document.createElement('form');
  const heading = document.createElement('h2');
  heading.id = 'score-editor-title'; heading.textContent = `${game.homeName} vs ${game.awayName}`;
  const grid = document.createElement('div'); grid.className = 'game-editor-grid';
  const controls = {};
  for (const [name, labelText, value, max] of [
    ['homeScore', 'Home score', game.homeScore ?? 0, 99999], ['awayScore', 'Away score', game.awayScore ?? 0, 99999],
    ['inning', 'Inning', game.inning ?? 1, 99], ['balls', 'Balls', game.balls ?? rules?.startingBalls ?? 0, limits.balls],
    ['strikes', 'Strikes', game.strikes ?? rules?.startingStrikes ?? 0, limits.strikes], ['outs', 'Outs', game.outs ?? 0, limits.outs],
  ]) {
    const label = document.createElement('label'); label.textContent = labelText;
    const input = document.createElement('input');
    input.name = name; input.type = 'number'; input.min = name === 'inning' ? '1' : '0'; input.max = String(max); input.step = '1'; input.required = true; input.value = value;
    if (game.lineScore && ['homeScore', 'awayScore'].includes(name)) input.readOnly = true;
    label.append(input); grid.append(label); controls[name] = input;
  }
  for (const [name, labelText, options, value] of [
    ['half', 'Half inning', [['top', 'Top'], ['bottom', 'Bottom']], game.half ?? 'top'],
    ['status', 'Status', [['live', 'Live'], ['completed', 'Final']], 'live'],
  ]) {
    const label = document.createElement('label'); label.textContent = labelText;
    const input = document.createElement('select'); input.name = name;
    options.forEach(([id, title]) => input.add(new Option(title, id)));
    input.value = value; label.append(input); grid.append(label); controls[name] = input;
  }
  const runners = document.createElement('fieldset'); runners.className = 'base-occupancy';
  const legend = document.createElement('legend'); legend.textContent = 'Runners on base'; runners.append(legend);
  const bases = baseOccupancy(game.bases);
  const baseControls = {};
  for (const [key, title] of [['first', 'First base'], ['second', 'Second base'], ['third', 'Third base']]) {
    const label = document.createElement('label');
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = bases[key];
    baseControls[key] = input; label.append(input, document.createTextNode(title)); runners.append(label);
  }
  const error = document.createElement('p'); error.setAttribute('role', 'alert');
  const noteLabel = document.createElement('label'); noteLabel.className = 'inning-note'; noteLabel.textContent = 'Play note (optional)';
  const note = document.createElement('textarea'); note.maxLength = 300; note.rows = 3; noteLabel.append(note);
  const actions = document.createElement('div'); actions.className = 'game-editor-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn btn-ghost'; cancel.textContent = 'Cancel'; cancel.onclick = () => dialog.close();
  const submit = document.createElement('button'); submit.className = 'btn btn-primary'; submit.textContent = 'Save score';
  actions.append(cancel, submit); form.append(heading, grid, runners, noteLabel, error, actions);
  if (game.rulesSnapshot) {
    const profile = document.createElement('p'); profile.className = 'muted';
    profile.textContent = `${game.rulesSnapshot.name} (revision ${game.rulesSnapshot.revision})`;
    heading.after(profile);
  }
  form.onsubmit = async event => {
    event.preventDefault(); error.textContent = '';
    const values = Object.fromEntries(Object.entries(controls).map(([name, input]) => [name, input.value]));
    values.bases = Object.fromEntries(Object.entries(baseControls).map(([key, input]) => [key, input.checked]));
    values.note = note.value;
    if (values.status === 'completed' && !confirm('Finalize this result? It will count in the standings.')) return;
    submit.disabled = true;
    try { await save(values); dialog.close(); }
    catch (reason) { error.textContent = reason.message; }
    finally { submit.disabled = false; }
  };
  dialog.append(form); document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true }); dialog.showModal();
}

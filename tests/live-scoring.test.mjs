import test from 'node:test';
import assert from 'node:assert/strict';
import { canScore, liveScoreUpdate, scorekeeperCovers } from '../live-scoring.mjs';
const user = { uid: 'scorer', role: 'scorekeeper' };
const game = { status: 'scheduled', scorekeeperId: 'scorer' };
const values = { homeScore: '3', awayScore: '0', inning: '2', half: 'bottom', balls: '0', strikes: '1', outs: '2', status: 'live' };
test('only assigned scorers and league organizers can score', () => {
  assert.equal(canScore(user, game), true);
  for (const other of [null, { ...user, uid: 'someone' }, { ...user, role: 'player' }, { role: 'siteAdmin' }]) assert.equal(canScore(other, game), false);
  for (const role of ['siteAdmin', 'commissioner', 'leagueManager']) assert.equal(canScore({ uid: 'admin', role }, game), true);
});
test('live scores preserve scheduling metadata and increment revision', () => {
  const patch = liveScoreUpdate(game, values, user, 0);
  assert.deepEqual(patch, { homeScore: 3, awayScore: 0, status: 'live', inning: 2, balls: 0, strikes: 1, outs: 2, half: 'bottom', bases: { first: false, second: false, third: false }, scoreRevision: 1, scoredBy: 'scorer' });
  assert.equal(liveScoreUpdate({ ...game, status: 'live' }, { ...values, status: 'completed' }, user, 0).status, 'completed');
});
test('closed games, assignment changes and stale revisions reject writes', () => {
  for (const other of [null, { ...game, status: 'cancelled' }, { ...game, status: 'completed' }, { ...game, scorekeeperId: 'other' }, { ...game, scoreRevision: 1 }]) assert.throws(() => liveScoreUpdate(other, values, user, 0));
});
test('invalid counters, scores and states cannot be persisted', () => {
  for (const patch of [{ homeScore: '' }, { awayScore: '-1' }, { inning: 0 }, { inning: 1.5 }, { balls: 4 }, { strikes: 3 }, { outs: 3 }, { half: 'middle' }, { status: 'scheduled' }, { balls: '' }]) assert.throws(() => liveScoreUpdate(game, { ...values, ...patch }, user, 0));
});
test('a team scorekeeper scores both halves of their own team\'s games and no others', () => {
  const teamScorer = { uid: 'team-scorer', role: 'scorekeeper', linkedTeamId: 'home' };
  const teamGame = { status: 'live', homeTeamId: 'home', awayTeamId: 'away', scorekeeperId: null, scoreRevision: 0 };
  assert.equal(canScore(teamScorer, teamGame), true);
  assert.equal(canScore(teamScorer, { ...teamGame, homeTeamId: 'other', awayTeamId: 'home' }), true);
  assert.equal(canScore(teamScorer, { ...teamGame, homeTeamId: 'other', awayTeamId: 'third' }), false);
  assert.equal(canScore({ ...teamScorer, role: 'teamManager' }, teamGame), false, 'only the scorekeeper role scores');
  assert.equal(canScore({ ...teamScorer, linkedTeamId: '' }, teamGame), false);
  assert.equal(scorekeeperCovers({ ...teamScorer, linkedTeamId: null }, teamGame), false);
  assert.equal(liveScoreUpdate(teamGame, values, teamScorer, 0).scoredBy, 'team-scorer');
  const awayScorer = { uid: 'away-scorer', role: 'scorekeeper', linkedTeamId: 'away' };
  assert.throws(() => liveScoreUpdate({ ...teamGame, scoreRevision: 1 }, values, awayScorer, 0), /another session/, 'the second team scorer cannot overwrite a newer score');
});

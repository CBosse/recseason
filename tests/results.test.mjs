import test from 'node:test';
import assert from 'node:assert/strict';
import { formatGamesBack, formatPct, parseScore, scoreUpdate, standings, winPct } from '../results.mjs';

const teams = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }];
const game = { homeTeamId: 'a', awayTeamId: 'b', status: 'completed' };
const played = (home, away, homeScore, awayScore, extra = {}) => ({ homeTeamId: home, awayTeamId: away, status: 'completed', homeScore, awayScore, ...extra });

test('scores accept zero and reject missing, negative, fractional and unsafe values', () => {
  assert.equal(parseScore('0'), 0);
  assert.equal(parseScore(' 12 '), 12);
  for (const invalid of ['', ' ', null, undefined, -1, 1.5, '2.9', '1e2', Infinity, true, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => parseScore(invalid));
});
test('result patch contains no schedule or umpire fields', () => {
  assert.deepEqual(scoreUpdate('2', '1'), { homeScore: 2, awayScore: 1, status: 'completed' });
});
test('wins, losses and ties update records, runs and win percentage', () => {
  const rows = standings(teams, [{ ...game, homeScore: 3, awayScore: 1 }, { ...game, homeScore: 0, awayScore: 0 }]);
  assert.deepEqual(rows[0], { id: 'a', name: 'Alpha', GP: 2, W: 1, L: 0, T: 1, PCT: 0.75, GB: 0, RS: 3, RA: 1, DIFF: 2, F: 0 });
  assert.deepEqual(rows[1], { id: 'b', name: 'Beta', GP: 2, W: 0, L: 1, T: 1, PCT: 0.25, GB: 1, RS: 1, RA: 3, DIFF: -2, F: 0 });
});
test('invalid, unplayed, missing-team and self matches do not affect standings', () => {
  const rows = standings(teams, [{ ...game, homeScore: null, awayScore: null }, { ...game, homeScore: -1, awayScore: 2 }, { ...game, homeScore: 2, awayScore: 1, status: 'scheduled' }, { ...game, homeScore: 2, awayScore: 1, awayTeamId: 'a' }, { ...game, homeScore: 2, awayScore: 1, awayTeamId: 'missing' }]);
  assert.ok(rows.every(row => row.GP === 0 && row.PCT === 0 && row.GB === 0));
});
test('win percentage ranks above total wins, so uneven schedules compare fairly', () => {
  const extra = [...teams, { id: 'c', name: 'Gamma' }];
  // Alpha 2-0, Beta 3-1 (more wins, lower percentage).
  const rows = standings(extra, [played('a', 'c', 5, 1), played('a', 'c', 6, 2), played('b', 'c', 4, 3), played('b', 'c', 4, 3), played('b', 'c', 4, 3), played('b', 'c', 1, 9)]);
  assert.deepEqual(rows.map(row => row.name), ['Alpha', 'Beta', 'Gamma']);
  assert.equal(rows[1].PCT, 0.75);
});
test('forfeits count as losses and break percentage ties first', () => {
  const extra = [...teams, { id: 'c', name: 'Gamma' }, { id: 'd', name: 'Delta' }];
  // Alpha and Gamma both 1-1; Alpha has a forfeit loss, Gamma lost on the field.
  const rows = standings(extra, [played('a', 'd', 9, 0), played('a', 'b', 0, 7, { forfeit: 'home' }), played('c', 'd', 3, 2), played('c', 'b', 1, 2)]);
  const alpha = rows.find(row => row.id === 'a'), gamma = rows.find(row => row.id === 'c');
  assert.equal(alpha.F, 1); assert.equal(alpha.L, 1); assert.equal(alpha.PCT, 0.5);
  assert.ok(rows.indexOf(gamma) < rows.indexOf(alpha));
});
test('head-to-head breaks a tie before run differential', () => {
  const extra = [...teams, { id: 'c', name: 'Gamma' }, { id: 'd', name: 'Delta' }];
  // Alpha and Beta both 1-1. Alpha has the bigger run differential, but Beta won their game.
  const rows = standings(extra, [played('a', 'b', 1, 2), played('a', 'c', 20, 0), played('b', 'd', 0, 1)]);
  const names = rows.map(row => row.name);
  assert.ok(names.indexOf('Beta') < names.indexOf('Alpha'));
});
test('run differential, then runs allowed, then name settle remaining ties', () => {
  const extra = [...teams, { id: 'c', name: 'Gamma' }, { id: 'd', name: 'Delta' }];
  const rows = standings(extra, [played('a', 'b', 2, 0), played('c', 'd', 4, 0)]);
  assert.equal(rows[0].name, 'Gamma');
  assert.equal(standings(extra, [])[0].name, 'Alpha');
});
test('games back measures distance from the first-place team', () => {
  const extra = [...teams, { id: 'c', name: 'Gamma' }];
  const rows = standings(extra, [played('a', 'b', 3, 1), played('a', 'c', 3, 1), played('b', 'c', 2, 2)]);
  assert.deepEqual(rows.map(row => row.GB), [0, 1.5, 1.5]);
});
test('percentages and games back format the way league tables print them', () => {
  assert.equal(winPct({ W: 0, L: 0, T: 0 }), 0);
  assert.equal(formatPct(0), '.000');
  assert.equal(formatPct(2 / 3), '.667');
  assert.equal(formatPct(1), '1.000');
  assert.equal(formatGamesBack(0), '–');
  assert.equal(formatGamesBack(-1), '–');
  assert.equal(formatGamesBack(2), '2');
  assert.equal(formatGamesBack(1.5), '1.5');
});

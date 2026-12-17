import test from 'node:test';
import assert from 'node:assert/strict';
import { profileLinkProblem, bookingConflicts, countBy } from '../scripts/integrity-checks.mjs';

const teams = new Set(['t1', 't2']);
const players = new Map([['p1', { teamId: 't1' }], ['p2', { teamId: 't2' }], ['p3', { teamId: 't1', archived: true }]]);
const refs = { teams, players };
const blank = { linkedTeamId: null, linkedPlayerId: null, linkedPlayerIds: [] };
const check = profile => profileLinkProblem({ ...blank, ...profile }, refs);

test('accepts well-formed profiles for every role', () => {
  for (const role of ['siteAdmin', 'commissioner', 'leagueManager', 'umpire', 'scorekeeper', 'visitor', 'player']) assert.equal(check({ role }), null);
  assert.equal(check({ role: 'teamManager', linkedTeamId: 't1' }), null);
  assert.equal(check({ role: 'captain', linkedTeamId: 't1', linkedPlayerId: 'p1' }), null);
  assert.equal(check({ role: 'player', linkedTeamId: 't2', linkedPlayerId: 'p2' }), null);
  assert.equal(check({ role: 'parent', linkedPlayerIds: ['p1', 'p2'] }), null);
  assert.equal(profileLinkProblem({ role: 'commissioner' }, refs), null, 'missing link fields read as empty');
});

test('flags links that do not fit the role', () => {
  assert.equal(check({ role: 'commissioner', linkedTeamId: 't1' }), 'unexpected-links');
  assert.equal(check({ role: 'scorekeeper', linkedPlayerIds: ['p1'] }), 'unexpected-links');
  assert.equal(check({ role: 'scorekeeper', linkedTeamId: 't1', linkedPlayerId: 'p1' }), 'unexpected-links');
  assert.equal(check({ role: 'scorekeeper', linkedTeamId: 't1' }), null, 'a team scorekeeper links one team');
  assert.equal(check({ role: 'scorekeeper', linkedTeamId: 'gone' }), 'missing-team');
  assert.equal(check({ role: 'teamManager' }), 'wrong-link-shape');
  assert.equal(check({ role: 'teamManager', linkedTeamId: 't1', linkedPlayerId: 'p1' }), 'wrong-link-shape');
  assert.equal(check({ role: 'captain', linkedPlayerId: 'p1' }), 'wrong-link-shape');
  assert.equal(check({ role: 'parent', linkedTeamId: 't1', linkedPlayerIds: ['p1'] }), 'wrong-link-shape');
  assert.equal(check({ role: 'parent', linkedPlayerIds: [] }), 'wrong-link-shape');
  assert.equal(check({ role: 'parent', linkedPlayerIds: ['p1', 'p1'] }), 'wrong-link-shape');
  assert.equal(check({ role: 'parent', linkedPlayerIds: ['p1', 7] }), 'wrong-link-shape');
  assert.equal(check({ role: 'parent', linkedPlayerIds: 'p1' }), 'child-links-not-list');
  assert.equal(check({ role: 'owner' }), 'unknown-role');
});

test('flags links to missing, moved or archived records', () => {
  assert.equal(check({ role: 'teamManager', linkedTeamId: 'gone' }), 'missing-team');
  assert.equal(check({ role: 'captain', linkedTeamId: 't1', linkedPlayerId: 'gone' }), 'missing-player');
  assert.equal(check({ role: 'captain', linkedTeamId: 't1', linkedPlayerId: 'p2' }), 'player-on-other-team');
  assert.equal(check({ role: 'player', linkedTeamId: 't1', linkedPlayerId: 'p3' }), 'archived-player');
  assert.equal(check({ role: 'parent', linkedPlayerIds: ['p1', 'gone'] }), 'missing-player');
});

test('finds double-booked fields, teams and staff but ignores cancelled games', () => {
  const config = { gameDuration: 60, bufferMinutes: 15 };
  const base = { date: '2027-01-09', durationMinutes: 60, status: 'scheduled' };
  const games = [
    { ...base, id: 'a', time: '10:00', fieldId: 'f1', homeTeamId: 't1', awayTeamId: 't2' },
    { ...base, id: 'b', time: '11:00', fieldId: 'f1', homeTeamId: 't3', awayTeamId: 't4' },
    { ...base, id: 'c', time: '10:30', fieldId: 'f2', homeTeamId: 't1', awayTeamId: 't5' },
    { ...base, id: 'd', time: '10:00', fieldId: 'f3', homeTeamId: 't6', awayTeamId: 't7', status: 'cancelled' },
    { ...base, id: 'e', time: '13:00', fieldId: 'f1', homeTeamId: 't3', awayTeamId: 't4' },
    { ...base, id: 'f', date: '2027-01-10', time: '10:00', fieldId: 'f1', homeTeamId: 't1', awayTeamId: 't2' },
  ];
  assert.deepEqual(bookingConflicts(games, config), [['a', 'b'], ['a', 'c']]);
  assert.deepEqual(bookingConflicts(games, { gameDuration: 60, bufferMinutes: 0 }), [['a', 'c']]);
});

test('counts problem codes and skips empty ones', () => {
  assert.deepEqual(countBy(['missing-team', null, 'missing-team', 'wrong-link-shape']), { 'missing-team': 2, 'wrong-link-shape': 1 });
});

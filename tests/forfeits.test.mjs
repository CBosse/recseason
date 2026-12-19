import test from 'node:test';
import assert from 'node:assert/strict';
import { FORFEIT_WIN_SCORE, canRecordForfeit, forfeitLabel, forfeitReason, forfeitUpdate } from '../forfeits.mjs';

const game = { homeTeamId: 'a', awayTeamId: 'b', homeName: 'Alpha', awayName: 'Beta', status: 'scheduled' };

test('the forfeiting team loses by the forfeit score and the game completes', () => {
  assert.deepEqual(forfeitUpdate(game, 'home'), { homeScore: 0, awayScore: FORFEIT_WIN_SCORE, status: 'completed', forfeit: 'home' });
  assert.deepEqual(forfeitUpdate({ ...game, status: 'completed', homeScore: 3, awayScore: 4 }, 'away'), { homeScore: 7, awayScore: 0, status: 'completed', forfeit: 'away' });
});
test('forfeits need a side and a game scored by hand', () => {
  assert.throws(() => forfeitUpdate(game, 'both'));
  assert.throws(() => forfeitUpdate({ ...game, status: 'cancelled' }, 'home'));
  assert.throws(() => forfeitUpdate({ ...game, automaticScoring: { version: 1 } }, 'home'));
  assert.throws(() => forfeitUpdate({ ...game, lineScore: { 1: { home: 1, away: 0 } } }, 'home'));
  assert.equal(canRecordForfeit(game), true);
  assert.equal(canRecordForfeit({ ...game, status: 'cancelled' }), false);
  assert.equal(canRecordForfeit({ ...game, automaticScoring: {} }), false);
  assert.equal(canRecordForfeit({ ...game, lineScore: {} }), false);
});
test('the history reason names the team and keeps an optional note', () => {
  assert.equal(forfeitReason(game, 'away'), 'Forfeit by Beta');
  assert.equal(forfeitReason(game, 'home', '  only six players '), 'Forfeit by Alpha: only six players');
  assert.throws(() => forfeitReason(game, 'home', 'x'.repeat(300)));
});
test('labels show only for recorded forfeits', () => {
  assert.equal(forfeitLabel({ ...game, forfeit: 'home' }), 'Forfeit by Alpha');
  assert.equal(forfeitLabel(game), '');
  assert.equal(forfeitLabel({ ...game, forfeit: 'neither' }), '');
});

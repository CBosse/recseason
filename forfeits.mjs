// A forfeit is recorded as a completed game the forfeiting team loses by a fixed score.
export const FORFEIT_WIN_SCORE = 7;
export const FORFEIT_SIDES = ['home', 'away'];

export function canRecordForfeit(game) {
  return Boolean(game) && game.status !== 'cancelled' && game.automaticScoring === undefined && !game.lineScore &&
    game.homeTeamId !== game.awayTeamId;
}

export function forfeitUpdate(game, side) {
  if (!FORFEIT_SIDES.includes(side)) throw new Error('Choose the team that forfeited.');
  if (!game || game.status === 'cancelled') throw new Error('This game was removed or cancelled. Refresh the schedule.');
  if (game.automaticScoring !== undefined) throw new Error('Use play scoring for this automatic game.');
  if (game.lineScore) throw new Error('Clear the inning scores before recording a forfeit.');
  return {
    homeScore: side === 'home' ? 0 : FORFEIT_WIN_SCORE,
    awayScore: side === 'away' ? 0 : FORFEIT_WIN_SCORE,
    status: 'completed',
    forfeit: side,
  };
}

export function forfeitReason(game, side, note = '') {
  if (!FORFEIT_SIDES.includes(side)) throw new Error('Choose the team that forfeited.');
  const team = side === 'home' ? game.homeName : game.awayName;
  const extra = String(note).trim();
  const reason = `Forfeit by ${team}${extra ? `: ${extra}` : ''}`;
  if (reason.length > 300) throw new Error('Keep the forfeit note under 300 characters.');
  return reason;
}

export function forfeitLabel(game) {
  if (!FORFEIT_SIDES.includes(game?.forfeit)) return '';
  return `Forfeit by ${game.forfeit === 'home' ? game.homeName : game.awayName}`;
}

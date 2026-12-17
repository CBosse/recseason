// Shared by the browser app and the league service image, so it imports nothing.
// A scorekeeper covers a game they are assigned to, or any game their linked team plays in.
export function scorekeeperCovers(user, game) {
  return Boolean(user?.role === 'scorekeeper' && game && (game.scorekeeperId === user.uid ||
    (typeof user.linkedTeamId === 'string' && user.linkedTeamId !== '' &&
      [game.homeTeamId, game.awayTeamId].includes(user.linkedTeamId))));
}

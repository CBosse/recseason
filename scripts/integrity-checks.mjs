import { gamesConflict } from '../scheduling.mjs';

// Read-only checks used by the production audit. Each returns plain problem codes so
// the audit can count them without printing private profile or schedule details.
const privileged = ['siteAdmin', 'commissioner', 'leagueManager', 'umpire', 'visitor'];
const id = value => typeof value === 'string' && value.length > 0;

export function profileLinkProblem(profile, { teams, players }) {
  const team = profile.linkedTeamId ?? null, player = profile.linkedPlayerId ?? null;
  const children = profile.linkedPlayerIds ?? [];
  if (!Array.isArray(children)) return 'child-links-not-list';
  if (privileged.includes(profile.role)) return team !== null || player !== null || children.length ? 'unexpected-links' : null;
  if (profile.role === 'scorekeeper') {
    // A team's own scorekeeper links one team; an unlinked scorekeeper scores assigned games only.
    if (player !== null || children.length) return 'unexpected-links';
    return team === null || teams.has(team) ? null : 'missing-team';
  }
  if (profile.role === 'teamManager') {
    if (!id(team) || player !== null || children.length) return 'wrong-link-shape';
    return teams.has(team) ? null : 'missing-team';
  }
  if (profile.role === 'player' || profile.role === 'captain') {
    // A self-registered player has no links yet; that is valid until an invitation is accepted.
    if (profile.role === 'player' && team === null && player === null && !children.length) return null;
    if (!id(team) || !id(player) || children.length) return 'wrong-link-shape';
    const record = players.get(player);
    if (!record) return 'missing-player';
    if (record.teamId !== team) return 'player-on-other-team';
    if (!teams.has(team)) return 'missing-team';
    return record.archived === true ? 'archived-player' : null;
  }
  if (profile.role === 'parent') {
    if (team !== null || player !== null || !children.length || children.length > 30 || !children.every(id) ||
        new Set(children).size !== children.length) return 'wrong-link-shape';
    return children.every(child => players.has(child)) ? null : 'missing-player';
  }
  return 'unknown-role';
}

export function bookingConflicts(games, config) {
  const pairs = [];
  const byDate = new Map();
  for (const game of games) {
    if (game.status === 'cancelled' || typeof game.date !== 'string') continue;
    byDate.set(game.date, [...(byDate.get(game.date) ?? []), game]);
  }
  for (const sameDay of byDate.values()) {
    for (let i = 0; i < sameDay.length; i++) for (let j = i + 1; j < sameDay.length; j++) {
      if (gamesConflict(sameDay[i], sameDay[j], config.gameDuration, config.bufferMinutes ?? 0)) pairs.push([sameDay[i].id, sameDay[j].id]);
    }
  }
  return pairs;
}

export function countBy(values) {
  const counts = {};
  for (const value of values) if (value) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

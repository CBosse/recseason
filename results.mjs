export function parseScore(value) {
  if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Enter a non-negative whole-number score.');
  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) throw new Error('Enter a non-negative whole-number score.');
  const score = Number(value);
  if (!Number.isSafeInteger(score) || score < 0) throw new Error('Enter a non-negative whole-number score.');
  return score;
}

export function scoreUpdate(home, away) {
  return { homeScore: parseScore(home), awayScore: parseScore(away), status: 'completed' };
}

// Ties count as half a win, as most rec softball leagues publish it.
export function winPct({ W, L, T }) {
  const played = W + L + T;
  return played === 0 ? 0 : (W + T / 2) / played;
}

export function formatPct(pct) {
  return pct >= 1 ? '1.000' : pct.toFixed(3).replace(/^0/, '');
}

function countedGames(teams, games) {
  const ids = new Set(teams.map(team => team.id));
  const counted = [];
  for (const game of games) {
    if (game.status !== 'completed' || game.homeTeamId === game.awayTeamId) continue;
    if (!ids.has(game.homeTeamId) || !ids.has(game.awayTeamId)) continue;
    let homeScore, awayScore;
    try { homeScore = parseScore(game.homeScore); awayScore = parseScore(game.awayScore); }
    catch { continue; }
    const forfeit = ['home', 'away'].includes(game.forfeit) ? game.forfeit : null;
    counted.push({ home: game.homeTeamId, away: game.awayTeamId, homeScore, awayScore, forfeit });
  }
  return counted;
}

function headToHeadPct(teamId, group, games) {
  const record = { W: 0, L: 0, T: 0 };
  for (const game of games) {
    const opponent = game.home === teamId ? game.away : game.away === teamId ? game.home : null;
    if (!opponent || !group.has(opponent)) continue;
    const scored = game.home === teamId ? game.homeScore : game.awayScore;
    const allowed = game.home === teamId ? game.awayScore : game.homeScore;
    if (scored > allowed) record.W++; else if (allowed > scored) record.L++; else record.T++;
  }
  return winPct(record);
}

// Order: win percentage, then among tied teams fewest forfeits, head-to-head
// win percentage, run differential, fewest runs allowed, then name.
export function standings(teams, games) {
  const rows = new Map(teams.map(team => [team.id, { id: team.id, name: team.name, GP: 0, W: 0, L: 0, T: 0, PCT: 0, GB: 0, RS: 0, RA: 0, DIFF: 0, F: 0 }]));
  const counted = countedGames(teams, games);
  for (const game of counted) {
    const home = rows.get(game.home), away = rows.get(game.away);
    home.GP++; away.GP++;
    home.RS += game.homeScore; home.RA += game.awayScore; away.RS += game.awayScore; away.RA += game.homeScore;
    if (game.forfeit === 'home') home.F++;
    if (game.forfeit === 'away') away.F++;
    if (game.homeScore > game.awayScore) { home.W++; away.L++; }
    else if (game.awayScore > game.homeScore) { away.W++; home.L++; }
    else { home.T++; away.T++; }
  }
  const list = [...rows.values()];
  for (const row of list) { row.PCT = winPct(row); row.DIFF = row.RS - row.RA; }

  const tiedGroups = new Map();
  for (const row of list) {
    const key = row.PCT.toFixed(12);
    if (!tiedGroups.has(key)) tiedGroups.set(key, new Set());
    tiedGroups.get(key).add(row.id);
  }
  const h2h = new Map(list.map(row => [row.id, headToHeadPct(row.id, tiedGroups.get(row.PCT.toFixed(12)), counted)]));
  list.sort((a, b) => b.PCT - a.PCT || a.F - b.F || h2h.get(b.id) - h2h.get(a.id) ||
    b.DIFF - a.DIFF || a.RA - b.RA || a.name.localeCompare(b.name));

  const leader = list.find(row => row.GP > 0);
  for (const row of list) row.GB = leader ? ((leader.W - row.W) + (row.L - leader.L)) / 2 : 0;
  return list;
}

export function formatGamesBack(gb) {
  if (gb <= 0) return '–';
  return Number.isInteger(gb) ? String(gb) : gb.toFixed(1);
}

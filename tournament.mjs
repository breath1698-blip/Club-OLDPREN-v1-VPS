import { randomInt } from 'node:crypto';

const direct = team => ({ team });
const outcome = (match, result = 'winner') => ({ match: match.id, result });

export const tournamentTeamName = index => 'Tim ' + (index < 26 ? '' : 'A') + String.fromCharCode(65 + index % 26);
export const namedTeams = groups => groups.map((players, i) => ({ id: i + 1, name: tournamentTeamName(i), players }));

export function balancedTeams(players, count) {
  const tiers = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS'];
  const rated = players.map(player => ({
    id: player.id,
    tier: player.tier === '?' ? 2 : tiers.indexOf(player.tier),
    win: (player.wins + 2) / (player.games + 4),
  }));
  const totals = team => team.reduce((total, player) => ({
    tier: total.tier + player.tier, win: total.win + player.win,
  }), { tier: 0, win: 0 });
  const cost = ({ tier, win }) => tier ** 2 + 4 * win ** 2;
  let best, bestCost = Infinity;
  for (let attempt = 0; attempt < 24; attempt++) {
    const ordered = rated.map(player => ({ ...player, order: player.tier + player.win + randomInt(1000) / 1600 }))
      .sort((a, b) => b.order - a.order);
    const teams = Array.from({ length: count }, () => []);
    ordered.forEach((player, i) => {
      const position = i % count;
      teams[Math.floor(i / count) % 2 ? count - 1 - position : position].push(player);
    });
    const value = teams.reduce((sum, team) => sum + cost(totals(team)), 0);
    if (value < bestCost) {
      best = teams;
      bestCost = value;
    }
  }
  for (let step = 0; step < rated.length; step++) {
    const sums = best.map(totals);
    let swap, improvement = 1e-8;
    for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
      const before = cost(sums[a]) + cost(sums[b]);
      best[a].forEach((left, i) => best[b].forEach((right, j) => {
        const tier = right.tier - left.tier, win = right.win - left.win;
        const after = cost({ tier: sums[a].tier + tier, win: sums[a].win + win }) +
          cost({ tier: sums[b].tier - tier, win: sums[b].win - win });
        if (before - after > improvement) {
          swap = [a, b, i, j];
          improvement = before - after;
        }
      }));
    }
    if (!swap) break;
    const [a, b, i, j] = swap;
    [best[a][i], best[b][j]] = [best[b][j], best[a][i]];
  }
  return namedTeams(best.map(team => team.map(player => player.id)));
}

export const tournamentCourts = session => session.tournament?.status === 'running' ? session.tournament.courts : [];
export const tournamentLegs = session => session.tournament?.matches.flatMap(match => match.legs) ?? [];
export const activeTournamentLegs = session => tournamentLegs(session).filter(leg => leg.status === 'active');

export function buildTournament(format, teams, courts, teamSize = 4) {
  const tournament = { format, teams, courts, teamSize, matches: [], status: 'running', winner: null };
  const { matches } = tournament;
  const add = (stage, a, b, group = null) => {
    const match = { id: matches.length + 1, stage, group, sources: [a, b], sides: [], status: 'waiting', legs: [] };
    matches.push(match);
    return match;
  };

  if (format === 'groups') {
    const split = Math.ceil(teams.length / 2);
    tournament.groups = [teams.slice(0, split), teams.slice(split)]
      .map(group => group.map(team => team.id));
    tournament.groups.forEach((group, index) => {
      group.forEach((team, i) => group.slice(i + 1).forEach(other => add('Grup ' + (index ? 'B' : 'A'), direct(team), direct(other), index)));
    });
    const semi1 = add('Semifinal', { group: 0, rank: 0 }, { group: 1, rank: 1 });
    const semi2 = add('Semifinal', { group: 1, rank: 0 }, { group: 0, rank: 1 });
    tournament.final = add('Final', outcome(semi1), outcome(semi2)).id;
  } else {
    const size = 2 ** Math.ceil(Math.log2(teams.length));
    let seeds = [1, 2];
    while (seeds.length < size) seeds = seeds.flatMap(seed => [seed, seeds.length * 2 + 1 - seed]);
    let sources = seeds.map(seed => direct(teams[seed - 1]?.id ?? null));
    const upper = [];
    while (sources.length > 1) {
      const round = [];
      for (let i = 0; i < sources.length; i += 2) {
        round.push(add(format === 'double' ? 'Upper · Ronde ' + (upper.length + 1) :
          sources.length === 2 ? 'Final' : sources.length === 4 ? 'Semifinal' : 'Babak ' + sources.length + ' besar', sources[i], sources[i + 1]));
      }
      upper.push(round);
      sources = round.map(match => outcome(match));
    }
    if (format === 'single') tournament.final = upper.at(-1)[0].id;
    else {
      let lower = upper[0].map(match => outcome(match, 'loser'));
      let stage = 1;
      for (const round of upper.slice(1)) {
        const reduced = [];
        for (let i = 0; i < lower.length; i += 2) {
          reduced.push(outcome(add('Lower · Ronde ' + stage, lower[i], lower[i + 1])));
        }
        stage++;
        lower = round.slice().reverse().map((match, i) =>
          outcome(add('Lower · Ronde ' + stage, reduced[i], outcome(match, 'loser'))));
        stage++;
      }
      tournament.final = add('Grand final', sources[0], lower[0]).id;
    }
  }
  advanceTournament(tournament);
  return tournament;
}

export function groupStandings(tournament, index) {
  const entries = new Map(tournament.groups[index].map(team => [team, { team, wins: 0, points: 0, diff: 0 }]));
  for (const match of tournament.matches) {
    if (match.group !== index || match.status !== 'done') continue;
    entries.get(match.winner).wins++;
    const totals = aggregate(tournament, match);
    match.sides.forEach((team, i) => {
      const entry = entries.get(team);
      if (!match.forfeit) {
        entry.points += totals[i];
        entry.diff += totals[i] - totals[1 - i];
      }
    });
  }
  return [...entries.values()].sort((a, b) => b.wins - a.wins || b.diff - a.diff || b.points - a.points || a.team - b.team);
}

export function eliminatedTournamentPlayers(tournament) {
  if (!tournament || !['running', 'finished'].includes(tournament.status)) return [];
  const eliminated = new Set();
  const losses = new Map();
  for (const match of tournament.matches) {
    if (match.status !== 'done' || !match.loser || match.group != null) continue;
    const defeats = (losses.get(match.loser) ?? 0) + 1;
    losses.set(match.loser, defeats);
    if (tournament.format !== 'double' || defeats >= 2) eliminated.add(match.loser);
  }
  for (const [index] of (tournament.groups ?? []).entries()) {
    if (tournament.matches.some(match => match.group === index && match.status !== 'done')) continue;
    for (const { team } of groupStandings(tournament, index).slice(2)) eliminated.add(team);
  }
  return tournament.teams.filter(team => eliminated.has(team.id)).flatMap(team => team.players);
}

export function advanceTournament(tournament) {
  const { matches } = tournament;
  function resolve(source) {
    if ('team' in source) return source.team;
    if ('group' in source) {
      if (matches.some(match => match.group === source.group && match.status !== 'done')) return undefined;
      return groupStandings(tournament, source.group)[source.rank].team;
    }
    const match = matches[source.match - 1];
    return ['done', 'bye'].includes(match.status) ? match[source.result] : undefined;
  }
  for (const match of matches) {
    if (match.status !== 'waiting') continue;
    const sides = match.sources.map(resolve);
    if (sides.includes(undefined)) continue;
    match.sides = sides;
    if (sides.every(Boolean)) {
      match.status = 'ready';
    } else {
      match.status = 'bye';
      match.winner = sides.find(Boolean) ?? null;
      match.loser = null;
    }
  }
  const final = matches[tournament.final - 1];
  if (final.status !== 'done') return;
  if (tournament.format === 'double' && final.stage === 'Grand final' && final.winner === final.sides[1]) {
    tournament.final = matches.length + 1;
    matches.push({ id: tournament.final, stage: 'Final penentu', group: null, sources: [],
      sides: final.sides.slice(), status: 'ready', legs: [], legRevision: tournament.nextLegRevision ?? 0 });
    return;
  }
  tournament.status = 'finished';
  tournament.winner = final.winner;
}

export function aggregate(tournament, match) {
  if (tournament.scoring === 'relay') return match.legs[1]?.score ?? match.legs[0]?.score ?? [0, 0];
  return [0, 1].map(i => match.legs.slice(0, 2).reduce((sum, leg) => sum + (leg.score?.[i] ?? 0), 0));
}

export function finishTournamentMatch(tournament, match, winner) {
  match.status = 'done';
  match.winner = match.sides[winner];
  match.loser = match.sides[1 - winner];
  advanceTournament(tournament);
}

export function recordTournamentScore(tournament, match, leg, score) {
  leg.score = score;
  leg.status = 'done';
  if (match.legs.length < (tournament.teamSize === 2 ? 1 : 2) || match.legs.some(item => item.status !== 'done')) return;
  const totals = aggregate(tournament, match);
  const result = totals[0] === totals[1] ? match.legs[2]?.score : totals;
  if (!result) {
    match.status = 'tied';
    return;
  }
  finishTournamentMatch(tournament, match, Number(result[1] > result[0]));
}

export function affectedFixtures(tournament, match) {
  const ids = new Set([match.id]);
  const affected = tournament.matches.filter(next => {
    if (next === match) return false;
    if ((match.stage === 'Grand final' && next.stage === 'Final penentu') || next.sources.some(source =>
      ids.has(source.match) || (match.group !== null && source.group === match.group))) {
      ids.add(next.id);
      return true;
    }
    return false;
  });
  return affected;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { applyHost, clubView, newClub, standings, suggestOptions } from '../domain.mjs';
import { balancedTeams, buildTournament, eliminatedTournamentPlayers, namedTeams, recordTournamentScore } from '../tournament.mjs';

const now = new Date('2026-12-08T10:00:00Z');
const date = '2026-12-08';
const teams = count => Array.from({ length: count }, (_, i) => ({ id: i + 1 }));

function scoreSeries(tournament, match, winner) {
  match.legs = [{ status: 'active' }, { status: 'active' }];
  const score = match.sides[0] === winner ? [21, 10] : [10, 21];
  recordTournamentScore(tournament, match, match.legs[0], score);
  recordTournamentScore(tournament, match, match.legs[1], score);
}

test('single elimination, groups and upper/lower finish with byes and no duplicate team in a fixture', () => {
  for (const format of ['single', 'double', 'groups']) for (const count of [4, 5, 8, 9, 12, 25]) {
    const tournament = buildTournament(format, teams(count), [3, 4]);
    const defeats = new Map();
    let played = 0;
    while (tournament.status === 'running') {
      const match = tournament.matches.find(item => item.status === 'ready');
      assert.ok(match, format + ' stalled with ' + count + ' teams');
      assert.equal(new Set(match.sides).size, 2);
      const winner = match.stage === 'Grand final' ? match.sides[1] : match.sides[0];
      scoreSeries(tournament, match, winner);
      defeats.set(match.loser, (defeats.get(match.loser) ?? 0) + 1);
      assert.ok(++played <= tournament.matches.length);
    }
    assert.ok(tournament.winner);
    if (format === 'single') assert.equal(played, count - 1);
    if (format === 'double') {
      assert.equal(played, count * 2 - 1);
      assert.equal(tournament.matches.at(-1).stage, 'Final penentu');
      for (const team of teams(count)) assert.equal(defeats.get(team.id), team.id === tournament.winner ? 1 : 2);
    }
    if (format === 'groups') {
      const semis = tournament.matches.filter(item => item.stage === 'Semifinal');
      assert.ok(semis.every(match => tournament.groups[0].includes(match.sides[0]) !== tournament.groups[0].includes(match.sides[1])));
    }
  }
});

test('balanced draw groups every checked-in entrant once and spreads tier and win rate', () => {
  const entrants = Array.from({ length: 24 }, (_, i) => ({
    id: String(i), tier: i < 6 ? 'SS' : 'F', wins: i % 6 < 3 ? 19 : 1, games: 20,
  }));
  for (let attempt = 0; attempt < 5; attempt++) {
    const draw = balancedTeams(entrants, 6);
    assert.equal(new Set(draw.flatMap(team => team.players)).size, 24);
    for (const team of draw) {
      assert.equal(team.players.length, 4);
      assert.equal(team.players.filter(id => Number(id) < 6).length, 1);
      assert.equal(team.players.filter(id => entrants[Number(id)].wins === 19).length, 2);
    }
  }
});

function fixture() {
  const club = newClub();
  const players = Array.from({ length: 17 }, (_, i) => ({ id: 'p' + i, name: 'Pemain ' + i, initialTier: 'F' }));
  club.players = players;
  const playerIds = players.slice(0, -1).map(player => player.id);
  club.signups[date] = playerIds;
  const act = (action, fields = {}, host = 'host-utama') =>
    applyHost(club, { action, sessionId: club.sessions[0]?.id, ...fields }, now, host);
  act('openSession', { date, courts: 4 });
  act('bulkAttendance', { status: 'ready', playerIds });
  const session = club.sessions[0];
  const open = (fields = {}) => act('tournamentOpen', { format: 'single', playerIds: playerIds.slice(0, 8), courts: [3, 4], ...fields });
  return { club, act, open, session, playerIds };
}

test('session counts include tournament games and automatic fun game favors eliminated players at equal counts', () => {
  const { act, open, session, club, playerIds } = fixture();
  open({ teamSize: 2 });
  const tournament = session.tournament;
  const match = tournament.matches[0];
  const keys = { tournamentId: tournament.id, matchId: match.id, legIndex: 0 };
  act('tournamentPrepare', keys);
  act('tournamentStart', { ...keys, court: 3, revision: 0 });
  const view = () => clubView(club, now, true).sessions[0];
  assert.deepEqual(view().playerGameCounts, {});
  act('tournamentScore', { ...keys, revision: 1, score: [21, 15] });

  const [winners, losers] = match.legs[0].teams;
  const fresh = playerIds[8];
  assert.deepEqual(view().playerGameCounts, Object.fromEntries([...winners, ...losers].map(id => [id, 1])));
  assert.deepEqual(view().eliminatedTournamentPlayerIds, losers);
  const ready = new Set([fresh, ...winners, ...losers]);
  act('bulkAttendance', { playerIds: playerIds.filter(id => !ready.has(id)), status: 'rest' });
  const high = new Set([...winners, losers[0]]);
  for (const player of club.players) player.initialTier = high.has(player.id) ? 'A' : 'F';
  const proposals = suggestOptions(club, session, [null, null, null, null]);
  assert.ok(proposals.every(teams => [fresh, ...losers].every(id => teams.flat().includes(id))));
  assert.ok(proposals[0].every(team => team.filter(id => high.has(id)).length === 1));

  act('tournamentCancel', keys);
  assert.deepEqual(view().playerGameCounts, Object.fromEntries([...winners, ...losers].map(id => [id, 1])));
  const ranked = clubView(club, now).players;
  assert.ok(ranked.filter(player => winners.includes(player.id)).every(player => player.wins === 1));
  assert.ok(ranked.filter(player => losers.includes(player.id)).every(player => player.losses === 1));
});

test('group and double-elimination losers become eligible after actual elimination', () => {
  const lineups = count => namedTeams(Array.from({ length: count }, (_, i) => ['p' + i + 'a', 'p' + i + 'b']));
  function score(tournament, match) {
    const leg = { status: 'active' };
    match.legs.push(leg);
    recordTournamentScore(tournament, match, leg, [21, 14]);
  }

  const double = buildTournament('double', lineups(4), [3], 2);
  const opening = double.matches.filter(match => match.status === 'ready');
  opening.forEach(match => score(double, match));
  assert.deepEqual(eliminatedTournamentPlayers(double), []);
  const lower = double.matches.find(match => match.status === 'ready' && match.stage.startsWith('Lower'));
  score(double, lower);
  assert.deepEqual(eliminatedTournamentPlayers(double), double.teams.find(team => team.id === lower.loser).players);

  const groups = buildTournament('groups', lineups(6), [3], 2);
  const group = groups.matches.filter(match => match.group === 0);
  score(groups, group[0]);
  assert.deepEqual(eliminatedTournamentPlayers(groups), []);
  group.slice(1).forEach(match => score(groups, match));
  assert.equal(eliminatedTournamentPlayers(groups).length, 2);
  assert.ok(eliminatedTournamentPlayers(groups).every(id => groups.groups[0].some(teamId =>
    groups.teams.find(team => team.id === teamId).players.includes(id))));
});

test('hosts can move courts between a running tournament and regular play without losing scores', () => {
  const { act, open, session, playerIds, club } = fixture();
  open({ teamSize: 2, playerIds });
  const t = session.tournament;
  const [active, scored, queued] = t.matches.filter(match => match.status === 'ready');
  const action = (name, match, extra = {}) => act(name, { tournamentId: t.id, matchId: match.id, legIndex: 0,
    revision: match.legs[0]?.revision ?? 0, ...extra });
  for (const match of [active, scored, queued]) action('tournamentPrepare', match);
  action('tournamentStart', active, { court: 3 });
  action('tournamentStart', scored, { court: 4 });
  action('tournamentScore', scored, { score: [21, 14] });
  action('tournamentAssign', queued, { court: 4 });
  const eligible = playerIds.filter(id => !queued.legs[0].teams.flat().includes(id));
  act('createMatch', { court: 1, teams: [eligible.slice(0, 2), eligible.slice(2, 4)] });
  const change = (courts, expectedCourts = t.courts) => act('tournamentSetCourts', { tournamentId: t.id, courts, expectedCourts }, 'host-kedua');
  assert.throws(() => change([1, 3, 4]), /laga reguler atau antrean/);
  assert.throws(() => change([4]), /laga turnamen/);
  for (const invalid of [[], [3, 3], [3, 5], [1, 2, 3, 4]]) {
    assert.throws(() => change(invalid), /minimal satu lapangan reguler/);
  }
  assert.deepEqual(t.courts, [3, 4]);
  change([4, 2, 3]);
  assert.deepEqual(clubView(club, now).sessions[0].tournamentCourts, [2, 3, 4]);
  assert.throws(() => act('createMatch', { court: 2, teams: [playerIds.slice(8, 10), playerIds.slice(10, 12)] }), /sesi reguler/);
  assert.throws(() => change([2, 3], [3, 4]), /Pembagian lapangan sudah berubah/);

  const previousRevision = queued.legs[0].revision;
  change([2, 3]);
  assert.equal(session.courts, 4);
  assert.equal(active.legs[0].status, 'active');
  assert.equal(scored.legs[0].court, 4);
  assert.deepEqual(scored.legs[0].score, [21, 14]);
  assert.equal(queued.legs[0].court, null);
  assert.equal(queued.legs[0].revision, previousRevision + 1);
  assert.throws(() => action('tournamentAssign', queued, { court: 2, revision: previousRevision }), /sudah berubah/);
  action('tournamentAssign', queued, { court: 2 });
  act('createMatch', { court: 4, teams: [eligible.slice(4, 6), eligible.slice(6, 8)] });
  assert.equal(session.matches.at(-1).court, 4);
});

test('hosts can pause and reopen regular play while preserving active games and the queue', () => {
  const { act, open, session, playerIds, club } = fixture();
  const enqueue = players => {
    act('createMatch', { court: 1, teams: [players.slice(0, 2), players.slice(2)] });
    return session.matches.at(-1);
  };
  const active = enqueue(playerIds.slice(0, 4));
  act('startMatch', { matchId: active.id, revision: 0 });
  const queued = enqueue(playerIds.slice(4, 8));
  open({ teamSize: 2, playerIds: playerIds.slice(8), courts: [3] });
  const tournament = session.tournament;
  const options = { tournamentId: tournament.id, expectedCourts: [3], courts: [3] };
  act('tournamentSetCourts', { ...options, regularPaused: true });
  assert.equal(clubView(club, now).sessions[0].regularPaused, true);
  assert.equal(active.status, 'active');
  assert.throws(() => act('tournamentSetCourts', { ...options, regularPaused: false }), /sudah berubah/);
  assert.throws(() => enqueue(playerIds.slice(8, 12)), /sedang dijeda/);
  assert.throws(() => suggestOptions(club, session, [null, null, null, null]), /sedang dijeda/);
  act('finishMatch', { matchId: active.id });
  assert.equal(queued.status, 'queued');
  assert.throws(() => act('startMatch', { matchId: queued.id, revision: 0 }), /sedang dijeda/);
  act('tournamentSetCourts', { ...options, expectedRegularPaused: true, regularPaused: false });
  assert.equal(clubView(club, now).sessions[0].regularPaused, false);
  act('startMatch', { matchId: queued.id, revision: 0 });
  assert.equal(queued.status, 'active');

  const next = fixture();
  next.open({ courts: [1, 2, 3, 4], regularPaused: true });
  const event = next.session.tournament;
  assert.equal(clubView(next.club, now).sessions[0].regularPaused, true);
  next.act('tournamentCancel', { tournamentId: event.id });
  assert.equal(clubView(next.club, now).sessions[0].regularPaused, false);

  for (const court of [2, 3, 4]) next.act('deactivateCourt', { court });
  next.open({ teamSize: 2, playerIds: next.playerIds.slice(0, 4), courts: [1], regularPaused: true });
  const final = { tournamentId: next.session.tournament.id, matchId: 1, legIndex: 0, court: 1 };
  next.act('tournamentPrepare', final);
  next.act('tournamentStart', { ...final, revision: 0 });
  next.act('tournamentScore', { ...final, revision: 1, score: [21, 18] });
  assert.equal(clubView(next.club, now).sessions[0].regularPaused, false);
  next.act('createMatch', { court: 1, teams: [next.playerIds.slice(0, 2), next.playerIds.slice(2, 4)] });
});

test('a scheduled tournament takes priority over automatic and manual regular starts', () => {
  const { act, open, session, club, playerIds } = fixture();
  const [a, b, c, d, e, f, g, h, i, j, k, l, m, n, o] = playerIds;
  open({ teamSize: 2, playerIds: [a, b, c, d] });
  const tournament = session.tournament;
  const match = tournament.matches[0];
  const keys = { tournamentId: tournament.id, matchId: match.id, legIndex: 0, court: 3 };
  const legAction = action => act(action, { ...keys, revision: match.legs[0].revision }, 'host-kedua');
  act('tournamentPrepare', keys);
  const enqueue = (court, teams) => {
    act('createMatch', { court, teams });
    return session.matches.at(-1);
  };
  const active = enqueue(1, [[a, e], [f, g]]);
  const start = (match, fields) => act('startMatch', { matchId: match.id, revision: match.revision, ...fields });
  start(active);
  const held = enqueue(1, [[a, h], [i, j]]);
  const free = enqueue(1, [[k, l], [m, n]]);
  legAction('tournamentAssign');

  assert.throws(() => legAction('tournamentStart'), /bebas dari laga lain/);
  assert.deepEqual(new Set(clubView(club, now, true).sessions[0].scheduledTournamentPlayerIds), new Set([a, b, c, d]));
  assert.throws(() => suggestOptions(club, session, [b, null, null, null], undefined, true), /tidak bisa masuk susunan otomatis/);
  assert.throws(() => enqueue(2, [[b, c], [d, o]]), /dijadwalkan untuk turnamen/);
  act('finishMatch', { matchId: active.id });
  assert.equal(held.status, 'queued');
  assert.throws(() => start(held), /dijadwalkan untuk turnamen/);
  assert.throws(() => act('moveQueuedMatch', { matchId: held.id, revision: held.revision, court: 2, start: true }),
    /dijadwalkan untuk turnamen/);
  start(free, { skipBlocked: true });
  assert.equal(free.status, 'active');

  legAction('tournamentUnassign');
  assert.deepEqual(clubView(club, now, true).sessions[0].scheduledTournamentPlayerIds, []);
  assert.ok(suggestOptions(club, session, [b, null, null, null], undefined, true).length);
  legAction('tournamentAssign');
  legAction('tournamentStart');
  assert.equal(match.legs[0].status, 'active');
  assert.throws(() => suggestOptions(club, session, [b, null, null, null], undefined, true), /tidak bisa masuk susunan otomatis/);
  const proposals = suggestOptions(club, session, [null, null, null, null], undefined, true);
  assert.ok(proposals.length && proposals.flat(2).every(id => ![a, b, c, d].includes(id)));
  assert.throws(() => act('moveQueuedMatch', { matchId: held.id, revision: held.revision, court: 2, start: true }),
    /sedang main/);
  act('tournamentScore', { ...keys, revision: match.legs[0].revision, score: [21, 15] });
  act('moveQueuedMatch', { matchId: held.id, revision: held.revision, court: 2, start: true });
  assert.equal(held.status, 'active');
});

test('tournament scoring releases regular queues and cancellation cannot unlock the date', () => {
  const { act, open, session, playerIds } = fixture();
  open({ teamSize: 2, playerIds: playerIds.slice(0, 4) });
  const t = session.tournament, match = t.matches[0];
  const keys = { tournamentId: t.id, matchId: match.id };
  act('tournamentPrepare', keys);
  const rollbackMatch = { court: 3, status: 'active', teams: [playerIds.slice(4, 6), playerIds.slice(6, 8)] };
  session.matches.push(rollbackMatch);
  assert.throws(() => act('tournamentStart', { ...keys, court: 3, legIndex: 0, revision: 0 }), /masih dipakai/);
  rollbackMatch.status = 'cancelled';
  act('tournamentStart', { ...keys, court: 3, legIndex: 0, revision: 0 });
  act('createMatch', { court: 1, teams: [[playerIds[0], playerIds[4]], playerIds.slice(5, 7)] });
  const regular = session.matches.at(-1);
  act('tournamentScore', { ...keys, legIndex: 0, revision: 1, score: [21, 19] });
  assert.equal(regular.status, 'active');
  const beforeScore = fixture();
  beforeScore.open({ teamSize: 2, playerIds: beforeScore.playerIds.slice(0, 4) });
  const queued = beforeScore.session.tournament;
  const queuedKeys = { tournamentId: queued.id, matchId: queued.matches[0].id };
  beforeScore.act('tournamentPrepare', queuedKeys);
  beforeScore.act('tournamentStart', { ...queuedKeys, court: 3, legIndex: 0, revision: 0 });
  beforeScore.act('tournamentCancel', queuedKeys);
  assert.equal(beforeScore.session.tournament, undefined);
  assert.throws(() => beforeScore.act('rescheduleSession', { date: '2026-12-15' }), /Tanggal terkunci setelah turnamen/);
});

test('score correction updates unplayed fixtures, keeps an audit, and refuses to change a started bracket', () => {
  const { act, open, session, playerIds, club } = fixture();
  open({ teamSize: 2, playerIds: playerIds.slice(0, 8) });
  const t = session.tournament, [first, second, final] = t.matches;
  const play = match => {
    const keys = { tournamentId: t.id, matchId: match.id };
    act('tournamentPrepare', keys);
    act('tournamentStart', { ...keys, legIndex: 0, revision: 0, court: 3 });
    act('tournamentScore', { ...keys, legIndex: 0, revision: 1, score: [21, 19] });
  };
  play(first);
  play(second);
  const finalKeys = { tournamentId: t.id, matchId: final.id };
  act('tournamentPrepare', finalKeys);
  act('tournamentAssign', { ...finalKeys, legIndex: 0, revision: 0, court: 3 });
  const correct = { tournamentId: t.id, matchId: first.id, legIndex: 0, revision: 2, score: [19, 21] };
  act('tournamentCorrectScore', correct);
  assert.equal(final.sides[0], first.sides[1]);
  assert.deepEqual(final.legs, []);
  assert.equal(first.legs[0].audit[0].host, 'host-utama');
  assert.equal(clubView(club, now).sessions[0].tournament.matches[0].legs[0].audit, undefined);
  act('tournamentPrepare', finalKeys);
  assert.throws(() => act('tournamentStart', { ...finalKeys, legIndex: 0, revision: 1, court: 3 }), /sudah berubah/);
  act('tournamentStart', { ...finalKeys, legIndex: 0, revision: final.legs[0].revision, court: 3 });
  assert.throws(() => act('tournamentCorrectScore', { ...correct, revision: 3, score: [21, 19] }), /Laga lanjutan sudah dimulai/);
});

test('a forfeit releases a partial fixture without rewriting the scores already played', () => {
  const { act, open, session, club } = fixture();
  open();
  const t = session.tournament, match = t.matches[0];
  const keys = { tournamentId: t.id, matchId: match.id };
  act('tournamentPairs', { ...keys, pairs: t.teams.map(team => team.players.slice(0, 2)) });
  act('tournamentStart', { ...keys, legIndex: 0, revision: 0, court: 3 });
  const forfeit = { ...keys, teamId: match.sides[0], matchRevision: '0:1,0' };
  assert.throws(() => act('tournamentForfeit', forfeit), /masih berjalan/);
  act('tournamentScore', { ...keys, legIndex: 0, revision: 1, score: [21, 10] });
  assert.throws(() => act('tournamentForfeit', forfeit), /sudah berubah/);
  const { matchRevision } = clubView(club, now, true).sessions[0].tournament.matches[0];
  act('tournamentForfeit', { ...forfeit, matchRevision });
  assert.deepEqual(match.legs[0].score, [21, 10]);
  assert.equal(match.legs[1].status, 'cancelled');
  assert.equal(t.status, 'finished');
  assert.equal(t.winner, match.sides[1]);
});

test('hosts can undo an unplayed lineup and reopen manual teams without losing a started game', () => {
  const { act, open, session, club } = fixture();
  open({ teamSize: 2 });
  let t = session.tournament;
  let [first, second] = t.matches.filter(match => match.status === 'ready');
  let keys = { tournamentId: t.id, matchId: first.id, legIndex: 0, court: 3 };
  const hostTournament = () => clubView(club, now, true).sessions[0].tournament;
  const undo = (matchId = first.id) => act('tournamentUnprepare', { ...keys, matchId,
    matchRevision: hostTournament().matches.find(match => match.id === matchId).matchRevision });

  act('tournamentPrepare', keys);
  act('tournamentAssign', { ...keys, revision: 0 });
  assert.equal(hostTournament().canEditTeams, true);
  assert.equal(hostTournament().matches[0].canResetLineup, true);
  const teamAssignments = t.teams.map(team => team.players);
  const edit = { tournamentId: t.id, rosterRevision: 0, teamAssignments };
  assert.throws(() => act('tournamentSetTeams', edit), /Konfirmasi/);

  act('tournamentUnassign', { ...keys, revision: 1 });
  assert.equal(first.legs[0].court, null);
  undo();
  assert.equal(first.status, 'ready');
  assert.deepEqual(first.legs, []);
  act('tournamentPrepare', keys);
  assert.throws(() => act('tournamentStart', { ...keys, revision: 2 }), /sudah berubah/);

  act('tournamentSetTeams', { ...edit, resetPrepared: true });
  t = session.tournament;
  assert.ok(t.matches.every(match => match.legs.length === 0));
  [first, second] = t.matches.filter(match => match.status === 'ready');
  keys = { ...keys, tournamentId: t.id, matchId: first.id };
  act('tournamentPrepare', keys);
  act('tournamentStart', { ...keys, revision: 0 });
  act('tournamentStop', { ...keys, revision: 1 });
  assert.equal(hostTournament().canEditTeams, false);
  assert.equal(hostTournament().matches[0].canResetLineup, false);
  assert.throws(() => undo(), /sudah dimulai/);
  assert.throws(() => act('tournamentSetTeams', { ...edit, tournamentId: t.id, resetPrepared: true }), /menyusun/);

  act('tournamentPrepare', { ...keys, matchId: second.id });
  undo(second.id);
  assert.equal(second.status, 'ready');
  assert.equal(first.legs[0].started, true);
});

test('a player swap invalidates an open manual lineup editor', () => {
  const { act, open, session } = fixture();
  open();
  const t = session.tournament, [a, b] = t.teams;
  const teamAssignments = t.teams.map(team => [...team.players]);
  act('tournamentSwapPlayers', { tournamentId: t.id, players: [a, b].map(team => ({ teamId: team.id, playerId: team.players[0] })) });
  assert.throws(() => act('tournamentSetTeams', { tournamentId: t.id, rosterRevision: 0, teamAssignments }), /Susunan tim sudah berubah/);
});

test('host roles play a relay from 21–10 to 42–26 without taking regular courts', () => {
  const { club, act, open, session, playerIds } = fixture();
  const regularTeams = [playerIds.slice(0, 2), playerIds.slice(2, 4)];
  act('editPlayer', { playerId: regularTeams[0][0], nickname: 'Dandy', gender: 'pria' });
  assert.throws(() => open({ playerIds: [...playerIds.slice(0, 7), 'p16'] }), /sudah daftar/);
  act('createMatch', { court: 3, teams: regularTeams });
  assert.throws(() => open(), /laga reguler/);
  const regular = session.matches[0];
  act('moveQueuedMatch', { matchId: regular.id, revision: 0, court: 1 });
  open();
  const { tournament } = session;
  const match = tournament.matches[0];
  const keys = { tournamentId: tournament.id, matchId: match.id };
  const pairs = tournament.teams.map(team => team.players.slice(0, 2));
  const actLeg = (action, legIndex, fields, host) => act(action, { ...keys, legIndex, revision: match.legs[legIndex].revision, ...fields }, host);
  assert.throws(() => act('createMatch', { court: 3, teams: regularTeams }), /reguler/);
  assert.throws(() => act('closeSession'), /turnamen/);
  assert.throws(() => act('tournamentPairs', { ...keys, pairs: [pairs[0], pairs[0]] }), /setiap tim/);
  act('tournamentPairs', { ...keys, pairs });
  assert.throws(() => act('tournamentRedraw', keys), /menyusun/);
  assert.equal(new Set(match.legs.flatMap(leg => leg.teams.flat())).size, 8);
  act('startMatch', { matchId: regular.id, revision: regular.revision });
  assert.throws(() => actLeg('tournamentStart', 0, { court: 3 }), /bebas dari laga/);
  act('finishMatch', { matchId: regular.id });
  actLeg('tournamentAssign', 0, { court: 3 });
  actLeg('tournamentStart', 0, { court: 3 });
  assert.throws(() => actLeg('tournamentStart', 1, { court: 4 }), /Simpan skor Ganda 1/);
  assert.throws(() => actLeg('tournamentScore', 0, { score: [20, 10] }), /mencapai 21/);
  actLeg('tournamentScore', 0, { score: [21, 10] });
  assert.equal(match.status, 'paired');
  assert.deepEqual(clubView(club, now).sessions[0].tournament.matches[0].totalScore, [21, 10]);
  const previousSecond = match.legs[1].revision;
  actLeg('tournamentCorrectScore', 0, { score: [21, 11] });
  assert.throws(() => actLeg('tournamentStart', 1, { court: 4, revision: previousSecond }), /Laga ganda sudah berubah/);
  actLeg('tournamentStart', 1, { court: 4 }, 'host-kedua');
  assert.throws(() => actLeg('tournamentCorrectScore', 0, { score: [21, 12] }), /Ganda 2 sudah dimulai/);
  actLeg('tournamentStop', 1, {});
  actLeg('tournamentCorrectScore', 0, { score: [21, 12] });
  actLeg('tournamentStart', 1, { court: 4 });
  assert.throws(() => actLeg('tournamentScore', 1, { score: [42, 11] }), /melanjutkan/);
  actLeg('tournamentScore', 1, { score: [42, 26] }, 'host-kedua');
  assert.deepEqual(clubView(club, now).sessions[0].tournament.matches[0].totalScore, [42, 26]);
  assert.equal(tournament.winner, match.sides[0]);
  const view = clubView(club, now);
  assert.equal(view.sessions[0].tournament.status, 'finished');
  assert.deepEqual(view.sessions[0].tournamentCourts, []);
  assert.equal(view.players.filter(player => player.games === 1).length, 8);
  act('score', { matchId: regular.id, revision: regular.revision, score: [21, 10] });
  const playerId = regularTeams[0][0];
  const publicStats = clubView(club, now).sessions[0].tournament.playerStats[playerId];
  const hostStats = clubView(club, now, true).sessions[0].tournament.playerStats[playerId];
  const wonTournament = match.legs.some(leg => leg.teams[0].includes(playerId));
  assert.deepEqual(publicStats, { shortName: 'Dandy', tier: 'F', wins: 1 + Number(wonTournament), games: 2 });
  assert.deepEqual(hostStats, { ...publicStats, gender: 'pria' });
});

test('correcting a relay carry leaves a started dependent fixture unchanged', () => {
  const { act, open, session, playerIds } = fixture();
  open({ playerIds });
  const t = session.tournament, [a, b, final] = t.matches;
  const step = (action, match, fields = {}) => act(action, { tournamentId: t.id, matchId: match.id, ...fields });
  const prepare = match => step('tournamentPairs', match, { pairs: match.sides.map(id => t.teams.find(team => team.id === id).players.slice(0, 2)) });
  for (const match of [a, b]) {
    prepare(match);
    for (const [legIndex, score] of [[0, [21, 10]], [1, [42, 26]]]) {
      step('tournamentStart', match, { legIndex, revision: 0, court: 3 });
      step('tournamentScore', match, { legIndex, revision: 1, score });
    }
  }
  prepare(final);
  step('tournamentStart', final, { legIndex: 0, revision: 0, court: 3 });
  const previous = structuredClone(final);
  step('tournamentCorrectScore', a, { legIndex: 0, revision: 2, score: [21, 11] });
  assert.deepEqual(final, previous);
  assert.deepEqual(a.legs[1].score, [42, 26]);
  assert.deepEqual(a.legs[0].audit[0].previous, [21, 10]);
});

test('relay rating uses each pair’s points, excludes equal pair scores, and replays corrections', () => {
  const { act, open, session, club } = fixture();
  open();
  const t = session.tournament;
  const match = t.matches[0];
  const keys = { tournamentId: t.id, matchId: match.id };
  const pairs = t.teams.map(team => team.players.slice(0, 2));
  act('tournamentPairs', { ...keys, pairs });
  for (const [legIndex, score] of [[0, [21, 10]], [1, [42, 37]]]) {
    act('tournamentStart', { ...keys, legIndex, revision: 0, court: 3 });
    act('tournamentScore', { ...keys, legIndex, revision: 1, score });
  }
  const playedFirst = match.legs[0].teams[0][0];
  const playedSecond = match.legs[1].teams[0][0];
  const rating = player => standings(club, ['2026-12']).get(player);
  assert.equal(t.winner, match.sides[0]);
  assert.equal(rating(playedFirst).rating, 266);
  assert.equal(rating(playedFirst).wins, 1);
  assert.equal(rating(playedSecond).rating, 234);
  assert.equal(rating(playedSecond).losses, 1);
  assert.deepEqual(clubView(club, now).sessions[0].tournamentResults.map(game => game.score), [[21, 10], [21, 27]]);
  assert.deepEqual(rating(playedFirst).monthly.get('2026-12'), undefined);
  const finishOrders = match.legs.map(leg => leg.finishOrder);
  act('tournamentCorrectScore', { ...keys, legIndex: 0, revision: 2, score: [21, 16] });
  assert.deepEqual(match.legs.map(leg => leg.finishOrder), finishOrders);
  assert.equal(rating(playedSecond).rating, 250);
  assert.equal(rating(playedSecond).games, 0);
  assert.equal(clubView(club, now, true).sessions[0].playerGameCounts[playedSecond], 1);
  delete match.legs[0].ratingVersion;
  assert.equal(rating(playedFirst).games, 0);
  assert.equal(clubView(club, now, true).sessions[0].playerGameCounts[playedFirst], 1);
});

test('turnamen lama memakai agregat dan laga penentunya sendiri', () => {
  const { act, open, session } = fixture();
  open();
  const { tournament } = session, match = tournament.matches[0];
  delete tournament.scoring;
  const keys = { tournamentId: tournament.id, matchId: match.id };
  const pairs = tournament.teams.map(team => team.players.slice(0, 2));
  act('tournamentPairs', { ...keys, pairs });
  function score(legIndex, score) {
    act('tournamentStart', { ...keys, legIndex, court: 3, revision: 0 });
    act('tournamentScore', { ...keys, legIndex, revision: 1, score });
  }
  score(0, [21, 16]);
  score(1, [16, 21]);
  assert.equal(match.status, 'tied');
  assert.equal(tournament.winner, null);
  act('tournamentTiebreak', { ...keys, pairs });
  act('tournamentStart', { ...keys, legIndex: 2, court: 3, revision: 0 });
  for (const invalid of [[3, 2], [3, 0]]) {
    assert.throws(() => act('tournamentScore', { ...keys, legIndex: 2, revision: 1, score: invalid }), /tepat 2 poin/);
  }
  act('tournamentScore', { ...keys, legIndex: 2, revision: 1, score: [4, 2] });
  assert.equal(tournament.winner, match.sides[0]);
});

test('pasangan kedua menyelesaikan deuce, skor akhir masuk klasemen dan dapat dikoreksi', () => {
  const { act, open, session, club, playerIds } = fixture();
  open({ format: 'groups', playerIds });
  const { tournament } = session;
  const match = tournament.matches.find(item => item.group === 0);
  const keys = { tournamentId: tournament.id, matchId: match.id };
  const pairs = match.sides.map(side => tournament.teams.find(team => team.id === side).players.slice(0, 2));
  act('tournamentPairs', { ...keys, pairs });
  act('tournamentStart', { ...keys, legIndex: 0, revision: 0, court: 3 });
  act('tournamentScore', { ...keys, legIndex: 0, revision: 1, score: [21, 10] });
  act('tournamentStart', { ...keys, legIndex: 1, revision: 0, court: 3 });
  const score = { ...keys, legIndex: 1, revision: 1 };
  for (const invalid of [[41, 41], [42, 41], [43, 40], [43, 42]]) {
    assert.throws(() => act('tournamentScore', { ...score, score: invalid }), /unggul 2 poin|dua skor akhir berbeda/);
  }
  act('tournamentScore', { ...score, score: [42, 44] });
  assert.equal(match.legs.length, 2);
  assert.equal(match.winner, match.sides[1]);
  const view = () => clubView(club, now).sessions[0].tournament;
  assert.deepEqual(view().standings[0][0], { team: match.sides[1], wins: 1, points: 44, diff: 2 });
  act('tournamentCorrectScore', { ...score, revision: 2, score: [43, 41] });
  assert.equal(match.winner, match.sides[0]);
  assert.deepEqual(view().standings[0][0], { team: match.sides[0], wins: 1, points: 43, diff: 2 });
});

test('reset melepas lapangan, menyimpan skor lama dan membolehkan turnamen baru di sesi yang sama', () => {
  const { act, open, session, club } = fixture();
  open();
  const first = session.tournament;
  const match = first.matches[0];
  const keys = { tournamentId: first.id, matchId: match.id };
  act('tournamentPairs', { ...keys, pairs: first.teams.map(team => team.players.slice(0, 2)) });
  act('tournamentStart', { ...keys, legIndex: 0, court: 3, revision: 0 });
  act('tournamentScore', { ...keys, legIndex: 0, revision: 1, score: [21, 10] });
  act('tournamentStart', { ...keys, legIndex: 1, court: 4, revision: 0 });
  act('tournamentCancel', keys, 'host-kedua');
  const view = clubView(club, now).sessions[0];
  assert.equal(view.tournament, null);
  assert.deepEqual(view.tournamentCourts, []);
  assert.equal(view.pastTournaments[0].matches[0].status, 'cancelled');
  assert.deepEqual(view.pastTournaments[0].matches[0].legs[0].score, [21, 10]);
  assert.equal(view.pastTournaments[0].matches[0].legs[1].status, 'cancelled');
  act('createMatch', { court: 4, teams: match.legs[1].teams });
  open({ courts: [2, 3] });
  const second = session.tournament;
  assert.notEqual(second.id, first.id);
  assert.throws(() => act('tournamentCancel', keys), /sudah berubah/);
  assert.equal(session.tournament.id, second.id);
  act('tournamentCancel', { tournamentId: second.id });
  assert.equal(session.pastTournaments.length, 1);
});

test('host bisa memilih susunan manual dan ukuran tim, lalu mengedit sebelum laga disiapkan', () => {
  const { act, open, session, playerIds } = fixture();
  const players = playerIds.slice(0, 4);
  const groups = [players.slice(0, 2), players.slice(2)];
  assert.throws(() => open({ teamSize: 3 }), /dua atau empat/);
  assert.throws(() => open({ playerIds: players, teamSize: 2, teamMode: 'manual',
    teamAssignments: [groups[0], [players[0], players[2]]] }), /tepat satu tim/);
  open({ playerIds: players, teamSize: 2, teamMode: 'manual', teamAssignments: groups });
  assert.deepEqual(session.tournament.teams.map(team => team.players), groups);
  const changed = [[players[0], players[2]], [players[1], players[3]]];
  const original = session.tournament.id;
  act('tournamentSetTeams', { tournamentId: original, rosterRevision: 0, teamAssignments: changed }, 'host-kedua');
  const t = session.tournament;
  assert.deepEqual(t.teams.map(team => team.players), changed);
  assert.notEqual(t.id, original);
  const match = t.matches[0];
  const common = { tournamentId: t.id, matchId: match.id };
  act('tournamentPrepare', common);
  assert.equal(match.legs.length, 1);
  assert.throws(() => act('tournamentSetTeams', { ...common, rosterRevision: 0, teamAssignments: groups }), /menyusun/);
  act('tournamentStart', { ...common, legIndex: 0, revision: 0, court: 3 });
  act('tournamentScore', { ...common, legIndex: 0, revision: 1, score: [21, 19] });
  assert.equal(t.status, 'finished');
  assert.equal(t.winner, match.sides[0]);
  act('tournamentCancel', common);
  open({ teamSize: 4, teamMode: 'auto' });
  assert.equal(session.tournament.teamSize, 4);
  assert.ok(session.tournament.teams.every(team => team.players.length === 4));
});

test('pertukaran saat turnamen berjalan memperbarui antrean dan mempertahankan hasil sebelumnya', () => {
  const { act, open, session } = fixture();
  open({ teamSize: 2 });
  const t = session.tournament;
  const first = t.matches[0];
  const other = t.matches[1];
  const get = id => t.teams.find(team => team.id === id);
  const matchAction = (action, match, fields = {}) =>
    act(action, { tournamentId: t.id, matchId: match.id, ...fields });
  const swap = (a, b) => act('tournamentSwapPlayers', { tournamentId: t.id, players: [a, b] }, 'host-kedua');
  const pick = (team, i = 0) => ({ teamId: team.id, playerId: team.players[i] });

  matchAction('tournamentPrepare', first);
  matchAction('tournamentPrepare', other);
  matchAction('tournamentAssign', first, { legIndex: 0, court: 3, revision: 0 });
  const a = get(first.sides[0]), b = get(other.sides[0]);
  const left = pick(a), right = pick(b);
  assert.throws(() => swap(left, pick(a, 1)), /tim yang berbeda/);
  swap(left, right);
  assert.deepEqual(a.players[0], right.playerId);
  assert.deepEqual(b.players[0], left.playerId);
  assert.equal(first.legs[0].court, 3);
  assert.deepEqual(first.legs[0].teams[0], a.players);
  assert.deepEqual(other.legs[0].teams[0], b.players);
  assert.throws(() => swap(left, right), /sudah berubah/);
  assert.throws(() => matchAction('tournamentStart', first, { legIndex: 0, court: 3, revision: 1 }), /sudah berubah/);
  matchAction('tournamentStart', first, { legIndex: 0, court: 3, revision: 2 });
  assert.throws(() => swap(pick(a), pick(b)), /masih berjalan/);
  matchAction('tournamentScore', first, { legIndex: 0, revision: 3, score: [21, 16] });
  const completedTeams = structuredClone(first.legs[0].teams);
  swap(pick(a), pick(b));
  assert.deepEqual(first.legs[0].teams, completedTeams);
  assert.deepEqual(first.legs[0].score, [21, 16]);
  assert.equal(first.winner, a.id);
});

test('host hanya bisa menghapus turnamen yang dibatalkan dari sesi aktif atau riwayat', () => {
  const { act, open, session, club } = fixture();
  open();
  const active = session.tournament;
  const cancelled = { ...structuredClone(active), id: 'dibatalkan', status: 'cancelled' };
  const completed = { ...structuredClone(active), id: 'selesai', status: 'finished' };
  session.pastTournaments = [cancelled, completed];
  const remove = tournamentId => act('tournamentDeleteCancelled', { tournamentId }, 'host-kedua');
  assert.throws(() => remove(active.id), /Hanya turnamen yang dibatalkan/);
  assert.throws(() => remove(completed.id), /Hanya turnamen yang dibatalkan/);
  session.closed = true;
  remove(cancelled.id);
  assert.deepEqual(session.pastTournaments.map(tournament => tournament.id), [completed.id]);
  assert.equal(clubView(club, now).sessions[0].pastTournaments.length, 1);
  assert.equal(session.tournament.id, active.id);
  assert.throws(() => remove(cancelled.id), /Hanya turnamen yang dibatalkan/);
});

test('nama tim berurutan per grup, termasuk untuk turnamen lama tanpa mengubah laga dan pemain', () => {
  const { club, open, session, playerIds } = fixture();
  open({ playerIds: playerIds.slice(0, 12), teamSize: 2, format: 'groups' });
  assert.deepEqual(session.tournament.groups, [[1, 2, 3], [4, 5, 6]]);

  const rosterTeams = namedTeams(Array.from({ length: 6 }, (_, i) => playerIds.slice(2 * i, 2 * i + 2)));
  const legacyOrder = [1, 3, 5, 2, 4, 6];
  const legacy = buildTournament('groups', legacyOrder.map(id => rosterTeams[id - 1]), [3, 4], 2);
  legacy.teams = rosterTeams;
  session.tournament = legacy;
  const match = legacy.matches[0];
  const originalSides = match.sides.slice();
  scoreSeries(legacy, match, match.sides[0]);
  const displayed = clubView(club, now).sessions[0].tournament;
  assert.deepEqual(displayed.groups, [[1, 3, 5], [2, 4, 6]]);
  assert.deepEqual(displayed.teams.map(team => [team.id, team.name]), [
    [1, 'Tim A'], [3, 'Tim B'], [5, 'Tim C'], [2, 'Tim D'], [4, 'Tim E'], [6, 'Tim F'],
  ]);
  assert.deepEqual(displayed.matches[0].sides, originalSides);
  assert.deepEqual(displayed.matches[0].legs, match.legs);
  assert.deepEqual(displayed.teams[1].players, rosterTeams[2].players);
  assert.equal(legacy.teams[2].name, 'Tim C');
});

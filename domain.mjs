import { randomUUID, randomInt } from 'node:crypto';
import { activeTournamentLegs, affectedFixtures, aggregate, balancedTeams, buildTournament, eliminatedTournamentPlayers, finishTournamentMatch, groupStandings, namedTeams,
  recordTournamentScore, tournamentCourts, tournamentLegs, tournamentTeamName } from './tournament.mjs';

export const newClub = () => ({ players: [], sessions: [], signups: {}, sequence: 0 });
export const id = randomUUID;
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });
export const day = now => dateFormat.format(now);
const midnight = date => new Date(date + 'T00:00:00Z');
export const isTuesday = date => midnight(date).getUTCDay() === 2;
const moveDay = (date, days) => new Date(midnight(date).getTime() + days * 86400000).toISOString().slice(0, 10);

export function nextTuesday(club, now, includeToday = true) {
  const today = day(now);
  const days = (9 - midnight(today).getUTCDay()) % 7;
  let date = moveDay(today, days || (includeToday ? 0 : 7));
  while (club.sessions.some(session => session.date === date && session.closed)) date = moveDay(date, 7);
  return date;
}

function signupTuesday(club, now) {
  const openSession = club.sessions.find(session => !session.closed);
  return openSession?.date ?? nextTuesday(club, now, false);
}

function validateSessionDate(club, date, now, sessionId) {
  requireRule(typeof date === 'string' && date.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && isTuesday(date) && day(midnight(date)) === date && date >= day(now), 'Pilih tanggal Selasa, mulai hari ini atau setelahnya (WIB).');
  requireRule(!club.sessions.some(session => session.id !== sessionId && session.date === date), 'Tanggal ini sudah punya sesi.', 409);
  return date;
}

const maxCourts = 20;
// Sessions created before individually numbered courts stored only their count.
const activeCourts = session => session.activeCourts ?? Array.from({ length: session.courts }, (_, i) => i + 1);
const regularPaused = session => session.tournament?.status === 'running' && session.tournament.regularPaused === true;
const regularCourts = session => regularPaused(session) ? [] : activeCourts(session).filter(court => !tournamentCourts(session).includes(court));

function courtPlan(club, date) {
  const playerIds = (club.signups[date] ?? []).filter(playerId =>
    club.players.some(player => player.id === playerId && !player.archived));
  const courts = Math.min(maxCourts, Math.max(2, Math.floor(playerIds.length / 7)));
  return { date, playerIds, courts };
}

export class RuleError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function requireRule(ok, message, status) {
  if (!ok) throw new RuleError(message, status);
}

export function validScore(score) {
  return Array.isArray(score) && score.length === 2 && score.every(value => Number.isSafeInteger(value) && value >= 0) && score[0] !== score[1];
}

const legacyTiers = [['SS', 1160], ['S', 1130], ['A', 1100], ['B', 1075], ['C', 1050], ['D', 1030], ['E', 1015], ['F', -Infinity]];
const legacyStartingRatings = new Map(legacyTiers.map(([tier, minimum], index) => {
  const ceiling = legacyTiers[index - 1]?.[1] ?? minimum + 30;
  return [tier, tier === 'F' ? 1000 : Math.floor((minimum + ceiling) / 2)];
}));
const tierOf = rating => legacyTiers[7 - Math.min(7, Math.floor(rating / 500))][0];
const visibleTier = player => player.calibrationTarget === 3 && player.games < 3 ? '?' : tierOf(player.rating);
function currentRating(legacyRating) {
  if (legacyRating < 1000) return 250 * Math.exp((legacyRating - 1000) / 15);
  if (legacyRating < 1015) return 250 + (legacyRating - 1000) * 250 / 15;
  const index = legacyTiers.findIndex(([, minimum]) => legacyRating >= minimum);
  const minimum = legacyTiers[index][1];
  const ceiling = legacyTiers[index - 1]?.[1] ?? minimum + 30;
  return (7 - index) * 500 + (legacyRating - minimum) * 500 / (ceiling - minimum);
}
const sessionTournaments = session => [session.tournament, ...(session.pastTournaments ?? [])].filter(Boolean);
function ratedTournamentGames(session) {
  return sessionTournaments(session).flatMap(tournament => tournament.matches.flatMap(match =>
    match.legs.flatMap((leg, index) => {
      if (leg.status !== 'done' || !leg.ratingVersion || !Number.isSafeInteger(leg.finishOrder) || !leg.score) return [];
      const score = tournament.scoring === 'relay' && index === 1 ?
        leg.score.map((points, side) => points - match.legs[0].score[side]) : leg.score;
      if (!validScore(score)) return [];
      return [{ score, teams: leg.teams, court: leg.court, finishedAt: leg.finishedAt,
        finishOrder: leg.finishOrder, ratingVersion: leg.ratingVersion, tournament: true }];
    })));
}
const allMatches = club => club.sessions.flatMap(session => [...session.matches, ...ratedTournamentGames(session)]);
const teamAverage = (team, strength) => team.reduce((total, playerId) => total + strength.get(playerId).rating, 0) / team.length;

function resultPoints(difference, margin, legacy) {
  if (legacy) {
    const expected = 1 / (1 + 10 ** (-difference / 100));
    const base = margin <= 4 ? 3 : margin <= 8 ? 5 : 8;
    return Math.max(1, Math.round(2 * base * (1 - expected)));
  }
  if (Math.abs(difference) <= 100) return 16;
  const marginBonus = Math.max(0, Math.min(6, Math.round((margin - 2) * 6 / 10)));
  return (difference < 0 ? 24 : 2) + marginBonus;
}

export function mvpWinners(entries) {
  const best = entries.reduce((n, entry) => Math.max(n, entry.gain), 0);
  return entries.filter(e => e.gain > 0 && best - e.gain <= Math.max(1, best) * 1e-12).map(e => e.name);
}

export function standings(club, awardMonths = []) {
  const strength = new Map(club.players.map(player => [player.id, {
    rating: currentRating(legacyStartingRatings.get(player.initialTier ?? 'F')),
    calibrationTarget: player.initialTier ? null : (player.calibrationTarget ?? 5),
    placements: [],
    games: 0, wins: 0, losses: 0, history: [], monthly: new Map(),
  }]));
  const matches = allMatches(club).filter(match => match.score).sort((left, right) => left.finishOrder - right.finishOrder);
  // A rolled-back server replays ALL prior results with the old rules. Keep its
  // scale separately so each unversioned result uses the delta it actually earned.
  const legacyStrength = new Map(club.players.map(p => [p.id, {
    rating: legacyStartingRatings.get(p.initialTier ?? 'F'), usesCalibration: !p.initialTier, games: 0,
  }]));
  const adjustments = club.players.flatMap(player => (player.tierAdjustments ?? []).map(entry => ({ ...entry, playerId: player.id })))
    .sort((left, right) => left.after - right.after);
  const v2Strength = new Map([...strength].map(([id, player]) => [id, { rating: player.rating }]));
  let adjustmentIndex = 0;
  let seenV2 = false;
  let newBaseline = false;
  // Score entry order can differ from the order in which matches finished.
  function applyAdjustments(before) {
    while (adjustments[adjustmentIndex]?.after < before) {
      const entry = adjustments[adjustmentIndex++];
      const player = strength.get(entry.playerId);
      const from = visibleTier(player);
      player.rating = (7 - legacyTiers.findIndex(([tier]) => tier === entry.tier)) * 500 + 250;
      player.calibrationTarget = null;
      if (from !== entry.tier) player.history.push({ date: entry.at, from, to: entry.tier });
      newBaseline = true;
    }
  }

  for (const match of matches) {
    applyAdjustments(match.finishOrder);
    const v2 = match.ratingVersion === 2;
    const v3 = match.ratingVersion === 3;
    seenV2 ||= v2;
    newBaseline ||= v3;
    const winner = Number(match.score[1] > match.score[0]);
    const winnerTeam = match.teams[winner];
    const loserTeam = match.teams[1 - winner];
    const averages = match.teams.map(team => teamAverage(team, strength));
    const difference = averages[winner] - averages[1 - winner];
    const margin = Math.abs(match.score[0] - match.score[1]);
    const change = resultPoints(difference, margin, false);
    // The previous release treated v3 results as legacy on rollback. Replay that
    // same view so any v2 result recorded during rollback keeps its original delta.
    const v2Change = resultPoints(teamAverage(winnerTeam, v2Strength) - teamAverage(loserTeam, v2Strength), margin, false);
    const oldChange = resultPoints(teamAverage(winnerTeam, legacyStrength) - teamAverage(loserTeam, legacyStrength), margin, true);
    const month = awardMonths.length && !match.tournament && match.finishedAt ? day(new Date(match.finishedAt)).slice(0, 7) : null;
    const trackAward = awardMonths.includes(month);

    const priorRatings = match.teams.map(team => team.map(playerId => strength.get(playerId).rating));
    match.teams.forEach((team, index) => {
      for (const playerId of team) {
        const player = strength.get(playerId);
        const won = index === winner;
        const calibrating = player.calibrationTarget !== null && player.games < player.calibrationTarget;
        const before = visibleTier(player);
        const startingRating = player.rating;
        const adjustment = points => won ? points * (calibrating ? 3 : 1) : -(calibrating ? Math.ceil(points / 2) : points);
        let oldDelta = 0;
        let priorDelta = 0;
        const prior = v2Strength.get(playerId);
        const priorStart = prior.rating;
        // Rollback versions did not include tournament results in their rating replay.
        if (!match.tournament) {
          const shadow = legacyStrength.get(playerId);
          const oldStart = shadow.rating;
          const legacyCalibrating = shadow.usesCalibration && shadow.games < 5;
          shadow.rating += won ? oldChange * (legacyCalibrating ? 3 : 1)
            : -(legacyCalibrating ? Math.ceil(oldChange / 2) : oldChange);
          shadow.games++;
          const mappedEnd = currentRating(shadow.rating);
          oldDelta = mappedEnd - currentRating(oldStart);
          priorDelta = v2 ? (won ? v2Change * (legacyCalibrating ? 3 : 1)
            : -(legacyCalibrating ? Math.ceil(v2Change / 2) : v2Change)) : oldDelta;
          prior.rating = seenV2 ? Math.max(0, priorStart + priorDelta) : mappedEnd;
        }
        player.rating = !newBaseline ? prior.rating : Math.max(0, startingRating +
          (v3 ? adjustment(change) : v2 ? prior.rating - priorStart : oldDelta));
        if (trackAward) {
          const gain = player.rating - startingRating;
          player.monthly.set(month, (player.monthly.get(month) ?? 0) + gain);
        }
        player.games++;
        if (calibrating && player.calibrationTarget === 3) {
          const opponent = averages[1 - index];
          const partner = priorRatings[index][1 - team.indexOf(playerId)];
          const partnerOffset = Math.max(-250, Math.min(250, (opponent - partner) / 2));
          const scoreOffset = 125 + 375 * (margin / Math.max(...match.score));
          player.placements.push(opponent + partnerOffset + (won ? scoreOffset : -scoreOffset));
          if (player.games === 3) {
            // Placement sets the starting tier after MVP gain for this match has been recorded.
            const estimate = player.placements.reduce((sum, rating) => sum + rating, 0) / 3;
            player.rating = Math.max(0, Math.min(2499, Math.round(estimate)));
          }
        }
        if (won) player.wins++;
        else player.losses++;
        const after = visibleTier(player);
        if (before !== after) player.history.push({ date: match.finishedAt, from: before, to: after });
      }
    });
    // Placement establishes a new-scale baseline even when all results are unversioned.
    newBaseline ||= match.teams.flat().some(playerId => strength.get(playerId).placements.length === 3);
  }
  applyAdjustments(Infinity);
  return strength;
}

const label = player => player.nickname ? player.name + ' (' + player.nickname + ')' : player.name;
const byName = (left, right) => label(left).localeCompare(label(right), 'id');
const activeIds = session => new Set([...session.matches.filter(match => match.status === 'active'), ...activeTournamentLegs(session)]
  .flatMap(match => match.teams.flat()));
const queuedIds = session => new Set(session.matches.filter(match => match.status === 'queued').flatMap(match => match.teams.flat()));
const courtQueue = (session, court) => session.matches.filter(match => match.court === court && match.status === 'queued');
const playerReady = (club, session, playerId) => session.attendance[playerId]?.status === 'ready' && club.players.some(player => player.id === playerId && !player.archived);
const canStart = (club, session, match) => {
  const active = activeIds(session);
  return match.teams.flat().every(playerId => !active.has(playerId) && playerReady(club, session, playerId));
};
const scheduledTournamentIds = session => new Set(tournamentLegs(session)
  .filter(leg => leg.status === 'waiting' && tournamentCourts(session).includes(leg.court)).flatMap(leg => leg.teams.flat()));
const hasTournamentReservation = (session, match) => {
  const scheduled = scheduledTournamentIds(session);
  return match.teams.flat().some(id => scheduled.has(id));
};
const replacementIds = (match, key) => (match[key] ?? []).filter(id => match.teams.some(team => team.includes(id)));
const pendingReplacement = match => replacementIds(match, 'confirmedReplacements').length > 0;
function requireStartOverride(match, data) {
  requireRule(!pendingReplacement(match) || (data.revision === match.revision && data.startWithReplacement === true),
    'Ada permintaan pengganti. Muat ulang lalu konfirmasi jika tetap ingin mulai.', 409);
}
function startMatch(match, now) {
  match.status = 'active';
  match.startedAt = now.toISOString();
}
function shuffle(items, pick) {
  for (let index = items.length - 1; index > 0; index--) {
    const other = pick(index + 1);
    [items[index], items[other]] = [items[other], items[index]];
  }
  return items;
}

const completedRegularGames = session => session.matches.filter(match => ['finished', 'unscored'].includes(match.status));
function sessionGameCounts(session) {
  const games = new Map();
  const tournamentGames = sessionTournaments(session).flatMap(tournament => tournament.matches.flatMap(match =>
    match.legs.filter(leg => leg.status === 'done')));
  for (const game of [...completedRegularGames(session), ...tournamentGames]) {
    for (const id of game.teams.flat()) games.set(id, (games.get(id) ?? 0) + 1);
  }
  return games;
}

export function suggest(club, session, locked) {
  return suggestOptions(club, session, locked)[0];
}

export function suggestOptions(club, session, locked, pick = randomInt, allowBusy = false) {
  requireRule(!regularPaused(session), 'Fun game sedang dijeda untuk turnamen.', 409);
  requireRule(Array.isArray(locked) && locked.length === 4, 'Pilih empat slot pemain.');
  const busy = activeIds(session);
  const queued = queuedIds(session);
  const tournamentUnavailable = scheduledTournamentIds(session);
  for (const leg of activeTournamentLegs(session)) for (const id of leg.teams.flat()) tournamentUnavailable.add(id);
  const pins = locked.filter(Boolean);
  requireRule(pins.every(id => !tournamentUnavailable.has(id)),
    'Pemain yang sedang main atau terjadwal di turnamen tidak bisa masuk susunan otomatis.');
  const available = club.players.filter(player => !player.archived && session.attendance[player.id]?.status === 'ready' &&
    !queued.has(player.id) && !tournamentUnavailable.has(player.id) && (allowBusy || !busy.has(player.id)));
  requireRule(new Set(pins).size === pins.length && pins.every(playerId => available.some(player => player.id === playerId)), 'Pemain yang dipilih sedang tidak tersedia.');
  requireRule(available.length >= 4, 'Butuh empat pemain siap main yang belum terjadwal.');
  const strength = standings(club);
  const played = completedRegularGames(session).sort((a,b) => a.finishOrder - b.finishOrder);
  const games = sessionGameCounts(session);
  const eliminated = new Set(eliminatedTournamentPlayers(session.tournament));
  const partners = new Map(), opponents = new Map();
  const add = (map, key, weight) => map.set(key, (map.get(key) || 0) + weight);
  const pair = (a,b) => a < b ? a + ':' + b : b + ':' + a;
  const recent = [...played, ...session.matches.filter(match => match.status === 'active')].slice(-8);
  recent.forEach(({teams:[a,b]}, i) => {
    for (const t of [a,b]) add(partners, pair(...t), i+1);
    for (const x of a) for (const y of b) add(opponents, pair(x,y), i+1);
  });
  const since = id => Date.parse(session.attendance[id].since);
  const first = Math.min(...available.map(p => since(p.id)));
  const group = id => Math.floor((since(id)-first)/120000);
  const priority = (a,b) => Number(busy.has(a)) - Number(busy.has(b)) ||
    (games.get(a) ?? 0) - (games.get(b) ?? 0) ||
    Number(eliminated.has(b)) - Number(eliminated.has(a)) || group(a) - group(b);
  const pool = available.map(p=>p.id).filter(id=>!pins.includes(id)).sort((a,b)=>priority(a,b) || a.localeCompare(b));
  const needed = 4-pins.length;
  if (!needed) return [[locked.slice(0,2),locked.slice(2)]];
  const cutoff = pool[needed-1];
  const fixed = [...pins,...pool.filter(id=>priority(id,cutoff)<0)];
  const tiedPool = pool.filter(id => priority(id, cutoff) === 0);
  // ponytail: search the whole pool for one remaining slot; sample when multiple slots would grow combinatorially.
  const tied = fixed.length === 3 ? tiedPool : shuffle(tiedPool, pick).slice(0, 16);
  const candidates = [];
  function evaluate(ids) {
    for (let mate=1; mate<4; mate++) {
      const a=[ids[0],ids[mate]], b=ids.filter((_,i)=>i!==0 && i!==mate);
      const oriented = [[a,b],[b,a]].find(sides=>locked.every((id,i)=>!id || sides[i>>1].includes(id)));
      if (!oriented) continue;
      const teams=oriented.map((team,i)=>{
        const slots=locked.slice(2*i,2*i+2), free=team.filter(id=>!slots.includes(id));
        return slots.map(id=>id || free.shift());
      });
      const gap=Math.abs(teamAverage(a,strength)-teamAverage(b,strength));
      const partnersCost=(partners.get(pair(...a))||0)+(partners.get(pair(...b))||0);
      let opponentsCost=0;
      for(const x of a) for(const y of b) opponentsCost+=opponents.get(pair(x,y))||0;
      candidates.push({teams,gap,partnersCost,opponentsCost});
    }
  }
  function choose(start,ids) {
    if(ids.length===4) return evaluate(ids);
    for(let i=start;i<=tied.length-(4-ids.length);i++) choose(i+1,[...ids,tied[i]]);
  }
  choose(0,fixed);
  // Allow some rating difference when choosing varied lineups.
  const tolerance = 250;
  const bestGap=Math.min(...candidates.map(c=>c.gap));
  const competitive = shuffle(candidates.filter(c => c.gap <= bestGap + tolerance), pick);
  const shown = new Map(), options = [];
  while (competitive.length && options.length < 5) {
    // Break comparable options in favor of players not already previewed.
    const exposure = c => c.teams.flat().reduce((n,id) => n + (shown.get(id) || 0), 0);
    for (const c of competitive) c.exposure = exposure(c);
    const gapBand = candidate => Math.floor((candidate.gap - bestGap) / 50);
    competitive.sort((a,b) => a.partnersCost - b.partnersCost || a.opponentsCost - b.opponentsCost || gapBand(a) - gapBand(b) || a.exposure - b.exposure);
    const {teams} = competitive.shift();
    options.push(teams);
    for (const id of teams.flat()) add(shown,id,1);
  }
  return options;
}

function validateName(input, required) {
  requireRule(typeof input === 'string', 'Nama tidak valid.');
  const name = input.trim().replace(/\s+/gu, ' ').normalize('NFC');
  requireRule((!required || name.length >= 2) && name.length <= (required ? 100 : 50) && !/[\p{Cc}\p{Cf}]/u.test(name), 'Periksa panjang dan isi nama pemain.');
  return name;
}

export function applyHost(club, data, now, host) {
  const { action } = data;
  if (action === 'addPlayer' || action === 'editPlayer') {
    const player = action === 'editPlayer' ? club.players.find(item => item.id === data.playerId) : null;
    requireRule(action !== 'editPlayer' || player, 'Pemain tidak ditemukan.', 404);
    const name = validateName(data.name === undefined ? player?.name : data.name, true);
    const nickname = validateName(data.nickname === undefined ? player?.nickname ?? '' : data.nickname, false);
    const initialTier = data.initialTier ?? null;
    const gender = data.gender ?? null;
    requireRule(gender === null || ['pria', 'wanita'].includes(gender), 'Pilihan gender tidak valid.');
    requireRule(initialTier === null || legacyStartingRatings.has(initialTier), 'Pilihan tier awal tidak valid.');
    const display = label({ name, nickname }).toLocaleLowerCase('id');
    requireRule(!club.players.some(item => item !== player && label(item).toLocaleLowerCase('id') === display), 'Nama tampilan ini sudah ada.', 409);
    if (action === 'addPlayer') {
      requireRule(club.players.length < 1000, 'Roster penuh.');
      club.players.push({ id: id(), name, nickname, initialTier, gender, archived: false, calibrationTarget: 3 });
    } else {
      if (data.tier !== undefined) {
        requireRule(legacyStartingRatings.has(data.tier) && data.initialTier === undefined, 'Pilih tier yang valid.');
        const reason = typeof data.tierReason === 'string' ? data.tierReason.trim() : '';
        requireRule(reason.length > 0 && reason.length <= 200, 'Isi alasan penyesuaian tier (maksimal 200 karakter).');
        const history = player.tierAdjustments ??= [];
        requireRule(history.length === data.tierRevision, 'Tier sudah diubah host lain. Muat ulang lalu coba lagi.', 409);
        history.push({ tier: data.tier, reason, host, at: now.toISOString(), after: club.sequence });
      }
      if (data.initialTier !== undefined && initialTier !== (player.initialTier ?? null)) {
        const hasOfficialScore = allMatches(club).some(match => match.score && match.teams.flat().includes(player.id));
        requireRule(!hasOfficialScore, 'Tier awal terkunci setelah skor resmi pertama.', 409);
        player.initialTier = initialTier;
      }
      Object.assign(player, { name, nickname });
      if (data.gender !== undefined) player.gender = gender;
    }
    return;
  }
  if (action === 'archivePlayer') {
    const player = club.players.find(item => item.id === data.playerId);
    requireRule(player, 'Pemain tidak ditemukan.', 404);
    requireRule(typeof data.archived === 'boolean', 'Pilih status pemain.');
    const session = club.sessions.find(item => !item.closed);
    if (data.archived && session) {
      requireRule(!activeIds(session).has(player.id) && !queuedIds(session).has(player.id) &&
        !(session.tournament?.status === 'running' && session.tournament.teams.some(team => team.players.includes(player.id))),
      'Pemain masih terjadwal main atau ikut turnamen.', 409);
      if (session.attendance[player.id]) session.attendance[player.id].status = 'left';
    }
    player.archived = data.archived;
    return;
  }
  if (action === 'removeSignup') {
    requireRule(data.date === signupTuesday(club, now), 'Daftar sesi sudah berganti.', 409);
    requireRule(!club.sessions.some(session => session.date === data.date && session.tournament?.status === 'running' &&
      session.tournament.teams.some(team => team.players.includes(data.playerId))), 'Pemain sudah ikut turnamen sesi ini.', 409);
    club.signups[data.date] = (club.signups[data.date] ?? []).filter(playerId => playerId !== data.playerId);
    return;
  }
  if (action === 'openSession') {
    requireRule(!club.sessions.some(session => !session.closed), 'Tutup sesi sebelumnya dulu.', 409);
    const date = validateSessionDate(club, data.date === undefined ? nextTuesday(club, now) : data.date, now);
    const courts = data.courts === undefined ? courtPlan(club, date).courts : data.courts;
    requireRule(Number.isInteger(courts) && courts >= 1 && courts <= maxCourts, 'Isi jumlah lapangan antara 1 dan ' + maxCourts + '.');
    club.sessions.push({ id: id(), date, courts, closed: false, attendance: {}, matches: [] });
    return;
  }

  const session = club.sessions.find(item => item.id === data.sessionId);
  requireRule(session, 'Sesi tidak ditemukan.', 404);
  if (action === 'tournamentDeleteCancelled') {
    requireRule(typeof data.tournamentId === 'string' && data.tournamentId.length > 0, 'Pilih turnamen yang dibatalkan.');
    const archived = session.pastTournaments ?? [];
    const index = archived.findIndex(tournament => tournament.id === data.tournamentId && tournament.status === 'cancelled');
    if (index >= 0) archived.splice(index, 1);
    else {
      requireRule(session.tournament?.id === data.tournamentId && session.tournament.status === 'cancelled',
        'Hanya turnamen yang dibatalkan yang bisa dihapus.', 409);
      delete session.tournament;
    }
    return;
  }
  if (action === 'deleteMatch') {
    const index = session.matches.findIndex(item => item.id === data.matchId);
    const match = session.matches[index];
    requireRule(match && ['finished', 'unscored'].includes(match.status), 'Hanya laga selesai yang masih tercatat yang bisa dihapus.', 409);
    requireRule(match.revision === data.revision, 'Data berubah di perangkat lain. Muat ulang lalu coba lagi.', 409);
    session.matches.splice(index, 1);
    return;
  }
  if (action === 'score' || action === 'deleteScore') {
    const match = session.matches.find(item => item.id === data.matchId);
    requireRule(match && ['finished', 'unscored'].includes(match.status), 'Hasil hanya bisa dicatat setelah laga selesai.', 409);
    requireRule(match.revision === data.revision, 'Data berubah di perangkat lain. Muat ulang lalu coba lagi.', 409);
    if (action === 'deleteScore') {
      requireRule(Boolean(match.score), 'Tidak ada skor resmi yang bisa dihapus.', 409);
      match.audit.push({ previous: match.score, score: null, at: now.toISOString(), host });
      match.score = null;
      match.scoreDeleted = true;
    } else {
      requireRule(validScore(data.score), 'Isi dua skor bulat yang berbeda, mulai dari 0.');
      if (!match.score || match.score.some((points, index) => points !== data.score[index])) {
        match.audit.push({ previous: match.score, score: data.score, at: now.toISOString(), host });
        match.score = data.score;
        delete match.scoreDeleted;
      }
      match.status = 'finished';
    }
    match.revision++;
    return;
  }

  requireRule(!session.closed, 'Sesi sudah ditutup.', 409);
  if (typeof action === 'string' && action.startsWith('tournament')) return applyTournament(club, session, data, now, host);
  if (action === 'activateCourt' || action === 'deactivateCourt') {
    const court = data.court;
    requireRule(Number.isInteger(court) && court >= 1 && court <= maxCourts, 'Pilih nomor lapangan antara 1 dan ' + maxCourts + '.');
    const current = activeCourts(session);
    if (action === 'activateCourt') {
      requireRule(!current.includes(court), 'Lapangan ini sudah aktif.', 409);
      session.activeCourts = [...current, court].sort((a,b) => a-b);
    } else {
      requireRule(current.includes(court), 'Lapangan ini sudah nonaktif.', 409);
      requireRule(!tournamentCourts(session).includes(court) && (!session.tournament || session.tournament.status !== 'running' ||
        regularPaused(session) || regularCourts(session).length > 1), 'Turnamen masih memakai pembagian lapangan ini.', 409);
      requireRule(!session.matches.some(m => m.court === court && ['active','queued'].includes(m.status)), 'Selesaikan atau batalkan laga di lapangan ini dulu.', 409);
      session.activeCourts = current.filter(n => n !== court);
    }
    session.courts = session.activeCourts.length;
    return;
  }
  if (action === 'rescheduleSession') {
    requireRule(!session.tournamentStarted && !session.tournament && !session.pastTournaments?.length, 'Tanggal terkunci setelah turnamen dibuka.', 409);
    requireRule(!session.matches.some(match => match.startedAt), 'Tanggal terkunci setelah pertandingan pertama dimulai.', 409);
    const date = validateSessionDate(club, data.date, now, session.id);
    if (date !== session.date) for (const match of session.matches.filter(item => item.status === 'queued')) {
      delete match.replacementRequests;
      delete match.confirmedReplacements;
      match.revision++;
    }
    session.date = date;
    return;
  }
  if (action === 'closeSession') {
    requireRule(session.tournament?.status !== 'running', 'Selesaikan atau batalkan turnamen sebelum menutup sesi.', 409);
    requireRule(!session.matches.some(match => match.status === 'active'), 'Selesaikan atau batalkan pertandingan aktif dulu.', 409);
    const stamp = now.toISOString();
    session.closed = true;
    session.closedAt = stamp;
    for (const match of session.matches) {
      if (match.status === 'queued') match.status = 'cancelled';
      if (match.status === 'finished' && !match.score) match.status = 'unscored';
    }
    return;
  }
  if (action === 'attendance' || action === 'bulkAttendance') {
    const ids = action === 'attendance' ? [data.playerId] : data.playerIds;
    requireRule(Array.isArray(ids) && ids.length > 0 && ids.length <= 1000 &&
      ids.every(playerId => typeof playerId === 'string') && new Set(ids).size === ids.length, 'Pilih pemain yang valid.');
    const activePlayers = new Set(club.players.filter(player => !player.archived).map(player => player.id));
    requireRule(ids.every(playerId => activePlayers.has(playerId)), 'Pemain aktif tidak ditemukan.', 404);
    requireRule(['ready', 'rest', 'left', 'absent'].includes(data.status), 'Status kehadiran tidak valid.');
    const since = now.toISOString();
    for (const playerId of ids) {
      if (session.attendance[playerId]?.status === data.status) continue;
      if (data.status === 'absent') delete session.attendance[playerId];
      else session.attendance[playerId] = { status: data.status, since };
    }
    return;
  }
  if (['createMatch', 'editQueuedMatch', 'moveQueuedMatch', 'startMatch'].includes(action)) {
    requireRule(!regularPaused(session), 'Fun game sedang dijeda untuk turnamen.', 409);
  }
  if (action === 'createMatch' || action === 'editQueuedMatch') {
    const editing = action === 'editQueuedMatch';
    const match = editing ? session.matches.find(item => item.id === data.matchId) : null;
    if (editing) {
      requireRule(match?.status === 'queued', 'Hanya laga yang masih antre yang bisa diedit.', 409);
      requireRule(match.revision === data.revision, 'Data berubah di perangkat lain. Muat ulang lalu coba lagi.', 409);
    }
    const court = match?.court ?? data.court;
    requireRule(regularCourts(session).includes(court), 'Pilih lapangan sesi reguler.');
    const { teams } = data;
    requireRule(Array.isArray(teams) && teams.length === 2 && teams.every(team => Array.isArray(team) && team.length === 2), 'Isi dua pemain untuk setiap tim.');
    const players = teams.flat();
    const current = new Set(match?.teams.flat());
    const scheduled = scheduledTournamentIds(session);
    requireRule(players.every(playerId => current.has(playerId) || !scheduled.has(playerId)),
      'Pemain sudah dijadwalkan untuk turnamen.', 409);
    const reserved = new Set(session.matches.filter(item => item !== match && item.status === 'queued').flatMap(item => item.teams.flat()));
    requireRule(new Set(players).size === 4 && players.every(playerId => !reserved.has(playerId) &&
      (current.has(playerId) || playerReady(club, session, playerId))), 'Pemain pengganti harus siap dan belum terjadwal.', 409);
    if (match) {
      match.teams = teams;
      for (const key of ['replacementRequests', 'confirmedReplacements']) {
        if (match[key]) match[key] = match[key].filter(playerId => players.includes(playerId));
      }
      match.revision++;
    } else {
      requireRule(courtQueue(session, court).length < 2, 'Antrean lapangan penuh (maksimal 2 laga).', 409);
      session.matches.push({ id: id(), court, teams, status: 'queued', score: null, audit: [], revision: 0 });
    }
    return;
  }

  const match = session.matches.find(item => item.id === data.matchId);
  requireRule(match, 'Pertandingan tidak ditemukan.', 404);
  if (action === 'moveQueuedMatch' || action === 'dismissReplacement' || action === 'confirmReplacement') {
    requireRule(match.status === 'queued' && match.revision === data.revision, 'Antrean sudah berubah. Muat ulang lalu coba lagi.', 409);
    if (action === 'confirmReplacement') {
      requireRule(replacementIds(match, 'replacementRequests').includes(data.playerId) && !match.confirmedReplacements?.includes(data.playerId),
        'Permintaan sudah berubah. Muat ulang lalu coba lagi.', 409);
      (match.confirmedReplacements ??= []).push(data.playerId);
    } else if (action === 'dismissReplacement') {
      requireRule(match.replacementRequests?.includes(data.playerId), 'Permintaan sudah berubah. Muat ulang lalu coba lagi.', 409);
      match.replacementRequests = match.replacementRequests.filter(playerId => playerId !== data.playerId);
      if (match.confirmedReplacements) match.confirmedReplacements = match.confirmedReplacements.filter(playerId => playerId !== data.playerId);
    } else {
      const court = data.court;
      requireRule(regularCourts(session).includes(court) && court !== match.court, 'Pilih lapangan reguler lain.');
      requireRule(!session.matches.some(item => item.court === court && ['active', 'queued'].includes(item.status)), 'Lapangan tujuan sudah dipakai atau memiliki antrean.', 409);
      requireRule(data.start === undefined || typeof data.start === 'boolean', 'Pilihan mulai laga tidak valid.');
      requireRule(!data.start || !hasTournamentReservation(session, match), 'Ada pemain yang sudah dijadwalkan untuk turnamen.', 409);
      requireRule(!data.start || canStart(club, session, match), 'Ada pemain yang sedang main atau belum siap.', 409);
      if (data.start) requireStartOverride(match, data);
      match.court = court;
      if (data.start) startMatch(match, now);
    }
    match.revision++;
    return;
  }
  if (action === 'startMatch') {
    requireRule(match.status === 'queued', 'Pertandingan sudah berjalan atau selesai.', 409);
    requireRule(regularCourts(session).includes(match.court), 'Lapangan dipakai turnamen.', 409);
    requireRule(match.revision === data.revision, 'Antrean sudah berubah. Muat ulang lalu coba lagi.', 409);
    requireRule(!session.matches.some(item => item.court === match.court && item.status === 'active'), 'Lapangan masih dipakai.', 409);
    const first = courtQueue(session, match.court)[0];
    requireRule(first === match || (data.skipBlocked === true && (pendingReplacement(first) ||
      hasTournamentReservation(session, first) || !canStart(club, session, first))), 'Antrean pertama harus mulai dulu jika semua pemain siap.', 409);
    requireRule(!hasTournamentReservation(session, match), 'Ada pemain yang sudah dijadwalkan untuk turnamen.', 409);
    requireRule(canStart(club, session, match), 'Ada pemain yang sedang main atau belum siap.', 409);
    requireStartOverride(match, data);
    startMatch(match, now);
    return;
  }
  if (action === 'finishMatch') {
    requireRule(match.status === 'active', 'Pertandingan belum berjalan atau sudah selesai.', 409);
    match.status = 'finished';
    match.finishedAt = now.toISOString();
    match.finishOrder = ++club.sequence;
    match.ratingVersion = 3;
    for (const playerId of match.teams.flat()) {
      if (playerReady(club, session, playerId)) session.attendance[playerId].since = match.finishedAt;
    }
    startReleasedQueues(club, session, match, now);
    return;
  }
  if (action === 'cancelMatch') {
    requireRule(match.revision === data.revision && match.status === data.expectedStatus,
      'Pertandingan sudah berubah. Muat ulang lalu coba lagi.', 409);
    requireRule(['queued', 'active', 'finished', 'unscored'].includes(match.status) && !match.score, 'Pertandingan dengan skor resmi tidak bisa dibatalkan.', 409);
    match.status = 'cancelled';
    return;
  }
  throw new RuleError('Tindakan tidak dikenal.');
}

function startReleasedQueues(club, session, match, now) {
  const released = new Set(match.teams.flat());
  for (const court of regularCourts(session)) {
    if (session.matches.some(item => item.court === court && item.status === 'active')) continue;
    const next = courtQueue(session, court)[0];
    if (next && (court === match.court || next.teams.flat().some(id => released.has(id))) &&
        !pendingReplacement(next) && !hasTournamentReservation(session, next) && canStart(club, session, next)) startMatch(next, now);
  }
}

const tournamentMatchRevision = match => `${match.legRevision ?? 0}:${match.legs.map(leg => leg.revision).join(',')}`;
const hasTournamentPlay = match => Boolean(match.forfeit) || match.legs.some(leg =>
  leg.started || leg.score || leg.status !== 'waiting');
const canResetTournamentLineup = match => match.status === 'paired' && !hasTournamentPlay(match);

function validateRelayFinish(start, score) {
  requireRule(start && score.every((points, side) => points >= start[side]), 'Skor akhir harus melanjutkan skor Ganda 1.');
  const high = Math.max(...score);
  const low = Math.min(...score);
  requireRule((high === 42 && low <= 40) || (high > 42 && high - low === 2),
    'Ganda 2 selesai di 42 poin. Kalau 41–41, lanjut sampai unggul 2 poin.');
}

function validateTournamentScore(tournament, match, data) {
  requireRule(validScore(data.score) && data.score.every(value => value <= 999), 'Isi dua skor akhir berbeda antara 0 dan 999.');
  if (tournament.scoring === 'relay') {
    if (data.legIndex === 0) {
      requireRule(Math.max(...data.score) === 21, 'Ganda 1 selesai saat satu tim mencapai 21 poin.');
      const second = match.legs[1];
      requireRule(second?.status !== 'active',
        'Ganda 2 sudah dimulai. Hentikan laga untuk mengoreksi skor Ganda 1.', 409);
      if (second?.score) validateRelayFinish(data.score, second.score);
    } else {
      validateRelayFinish(match.legs[0].score, data.score);
    }
  } else if (data.legIndex === 2) {
    requireRule(Math.abs(data.score[0] - data.score[1]) === 2, 'Laga penentu berakhir saat satu tim unggul tepat 2 poin.');
  }
}

function validateTournamentCourts(session, courts, pauseRegular) {
  requireRule(typeof pauseRegular === 'boolean', 'Pilih mode fun game yang valid.');
  const numbers = activeCourts(session);
  requireRule(Array.isArray(courts) && courts.length > 0 && (pauseRegular || courts.length < numbers.length) &&
    new Set(courts).size === courts.length && courts.every(court => numbers.includes(court)),
  pauseRegular ? 'Pilih minimal satu lapangan aktif untuk turnamen.' : 'Pilih lapangan turnamen dan sisakan minimal satu lapangan reguler.');
  requireRule(!session.matches.some(match => courts.includes(match.court) && ['active', 'queued'].includes(match.status)),
    'Lapangan turnamen masih punya laga reguler atau antrean.', 409);
}

function applyTournament(club, session, data, now, host) {
  const { action } = data;
  if (['tournamentOpen', 'tournamentRedraw', 'tournamentSetTeams'].includes(action)) {
    const edit = action !== 'tournamentOpen';
    requireRule(edit ? session.tournament?.status === 'running' && session.tournament.id === data.tournamentId &&
      !session.tournament.matches.some(match => action === 'tournamentSetTeams' ? hasTournamentPlay(match) :
        match.legs.length || match.forfeit) :
      !session.tournament || session.tournament.status === 'cancelled',
    edit ? 'Turnamen sudah berubah atau tim sudah dipakai untuk menyusun laga.' : 'Sesi ini sudah punya turnamen.', 409);
    requireRule(action !== 'tournamentSetTeams' || (session.tournament.rosterRevision ?? 0) === data.rosterRevision,
      'Susunan tim sudah berubah. Muat ulang lalu coba lagi.', 409);
    requireRule(action !== 'tournamentSetTeams' || !session.tournament.matches.some(match => match.legs.length) ||
      data.resetPrepared === true, 'Ada laga yang sudah disiapkan. Konfirmasi untuk menyusun ulang jadwal.', 409);
    const format = edit ? session.tournament.format : data.format;
    const playerIds = edit ? session.tournament.teams.flatMap(team => team.players) : data.playerIds;
    const courts = edit ? session.tournament.courts : data.courts;
    const pauseRegular = (edit ? session.tournament.regularPaused : data.regularPaused) ?? false;
    const teamSize = edit ? (session.tournament.teamSize ?? 4) : (data.teamSize ?? 4);
    const teamMode = action === 'tournamentSetTeams' ? 'manual' : action === 'tournamentRedraw' ? 'auto' : (data.teamMode ?? 'auto');
    requireRule(teamMode === 'auto' || teamMode === 'manual', 'Pilih susunan tim manual atau otomatis.');
    requireRule(teamSize === 2 || teamSize === 4, 'Pilih tim berisi dua atau empat orang.');
    requireRule(['single', 'double', 'groups'].includes(format), 'Pilih format turnamen.');
    const minimum = (format === 'single' ? 2 : 4) * teamSize;
    requireRule(Array.isArray(playerIds) && playerIds.length >= minimum && playerIds.length <= 100 &&
      playerIds.length % teamSize === 0 && new Set(playerIds).size === playerIds.length,
    'Pilih minimal ' + minimum + ' peserta dalam kelipatan ' + teamSize + ' (maksimal 100).');
    const registered = new Set(club.signups[session.date] ?? []);
    const entrants = club.players.filter(player => !player.archived && registered.has(player.id) && playerIds.includes(player.id));
    requireRule(entrants.length === playerIds.length, 'Hanya pemain aktif yang sudah daftar untuk sesi ini boleh ikut.', 409);
    validateTournamentCourts(session, courts, pauseRegular);
    let teams;
    if (teamMode === 'manual') {
      const groups = data.teamAssignments;
      requireRule(Array.isArray(groups) && groups.length === playerIds.length / teamSize &&
        groups.every(group => Array.isArray(group) && group.length === teamSize), 'Setiap tim harus berisi tepat ' + teamSize + ' pemain.');
      const assigned = groups.flat();
      requireRule(new Set(assigned).size === playerIds.length && assigned.every(id => playerIds.includes(id)),
        'Tempatkan setiap peserta yang dipilih di tepat satu tim.');
      teams = namedTeams(groups);
    } else {
      const stats = standings(club);
      const rated = entrants.map(({ id }) => ({ id, ...stats.get(id), tier: visibleTier(stats.get(id)) }));
      teams = balancedTeams(rated, rated.length / teamSize);
    }
    const tournament = buildTournament(format, teams, [...courts].sort((a, b) => a - b), teamSize);
    tournament.id = id();
    tournament.teamMode = teamMode;
    tournament.regularPaused = pauseRegular;
    if (edit ? session.tournament.scoring === 'relay' : teamSize === 4) tournament.scoring = 'relay';
    tournament.names = Object.fromEntries(entrants.map(player => [player.id, label(player)]));
    tournament.rosterRevision = 0;
    if (!edit && session.tournament?.status === 'cancelled') archiveTournament(session);
    session.tournament = tournament;
    return;
  }

  const tournament = session.tournament;
  if (action === 'tournamentCancel') {
    requireRule(tournament && tournament.id === data.tournamentId, 'Turnamen sudah berubah.', 409);
    archiveTournament(session);
    delete session.tournament;
    return;
  }
  requireRule(tournament && tournament.id === data.tournamentId && (tournament.status === 'running' ||
    (action === 'tournamentCorrectScore' && tournament.status === 'finished')), 'Turnamen sudah berubah atau selesai.', 409);
  if (action === 'tournamentSetCourts') {
    const { courts, expectedCourts } = data;
    const pauseRegular = data.regularPaused ?? false;
    requireRule(Array.isArray(expectedCourts) && expectedCourts.length === tournament.courts.length &&
      tournament.courts.every((court, i) => court === expectedCourts[i]) &&
      (data.expectedRegularPaused ?? false) === regularPaused(session),
    'Pembagian lapangan sudah berubah. Cek pilihan terbaru lalu coba lagi.', 409);
    validateTournamentCourts(session, courts, pauseRegular);
    requireRule(activeTournamentLegs(session).every(leg => courts.includes(leg.court)),
      'Selesaikan atau hentikan laga turnamen sebelum melepas lapangannya.', 409);
    for (const leg of tournamentLegs(session)) {
      if (leg.status !== 'waiting' || leg.court === null || courts.includes(leg.court)) continue;
      leg.court = null;
      leg.revision++;
    }
    tournament.courts = [...courts].sort((a, b) => a - b);
    tournament.regularPaused = pauseRegular;
    return;
  }
  if (action === 'tournamentSwapPlayers') {
    const picks = data.players;
    requireRule(Array.isArray(picks) && picks.length === 2 && picks[0]?.teamId !== picks[1]?.teamId,
      'Pilih dua pemain dari tim yang berbeda.');
    const teams = picks.map(pick => tournament.teams.find(team => team.id === pick?.teamId && team.players.includes(pick.playerId)));
    requireRule(teams.every(Boolean), 'Susunan tim sudah berubah. Muat ulang lalu coba lagi.', 409);
    const pending = tournament.matches.filter(match => ['paired', 'tied'].includes(match.status) &&
      match.sides.some(id => teams.some(team => team.id === id)));
    requireRule(pending.every(match => match.legs.every(leg => leg.status === 'waiting')),
      'Selesaikan pertemuan yang masih berjalan sebelum menukar pemain.', 409);
    const replacements = new Map(picks.map((pick, i) => [pick.playerId, picks[1 - i].playerId]));
    for (const team of teams) team.players = team.players.map(id => replacements.get(id) ?? id);
    tournament.rosterRevision = (tournament.rosterRevision ?? 0) + 1;
    for (const match of pending) for (const leg of match.legs) {
      if (!leg.teams.some(pair => pair.some(id => replacements.has(id)))) continue;
      leg.teams = leg.teams.map(pair => pair.map(id => replacements.get(id) ?? id));
      leg.revision++;
    }
    return;
  }
  const match = tournament.matches.find(item => item.id === data.matchId);
  if (action === 'tournamentCorrectScore') {
    const leg = match?.legs[data.legIndex];
    requireRule(Number.isInteger(data.legIndex) && leg?.status === 'done' && leg.revision === data.revision && !match.forfeit,
      'Skor atau hasil pertemuan sudah berubah.', 409);
    validateTournamentScore(tournament, match, data);
    if (leg.score.every((points, i) => points === data.score[i])) return;
    if (tournament.scoring === 'relay' && data.legIndex === 0) {
      // Ganda 2 stores the final total, so changing the carry cannot change advancement.
      (leg.audit ??= []).push({ previous: leg.score, score: data.score, at: now.toISOString(), host });
      leg.score = data.score;
      leg.revision++;
      match.legs[1].revision++;
      return;
    }
    const affected = affectedFixtures(tournament, match);
    const started = item => item.forfeit || item.legs.some(leg => leg.started || ['active', 'done'].includes(leg.status));
    requireRule(!affected.some(started), 'Laga lanjutan sudah dimulai. Skor tidak bisa dikoreksi.', 409);
    const corrected = match.legs.map(item => item === leg ? { ...item, score: data.score } : item);
    const [a, b] = aggregate(tournament, { legs: corrected });
    const result = a === b ? corrected[2]?.score : [a, b];
    requireRule(tournament.status !== 'finished' || (result &&
      !(match.stage === 'Grand final' && result[1] > result[0])), 'Koreksi ini memerlukan laga tambahan setelah turnamen selesai.', 409);
    const dropTiebreak = data.legIndex < 2 && corrected.length === 3 && a !== b;
    requireRule(!dropTiebreak || !started({ legs: [match.legs[2]] }), 'Laga penentu sudah dimulai. Skor tidak bisa dikoreksi.', 409);
    // Prepared fixtures contain player IDs from the old qualification; reset only unplayed dependents.
    for (const next of affected) {
      Object.assign(next, { status: 'waiting', sides: [], legs: [],
        legRevision: Math.max(next.legRevision ?? 0, ...next.legs.map(leg => leg.revision)) + 1 });
      delete next.winner;
      delete next.loser;
    }
    if (match.stage === 'Grand final' && tournament.matches.at(-1)?.stage === 'Final penentu') {
      const removed = tournament.matches.pop();
      tournament.nextLegRevision = removed.legRevision;
      tournament.final = match.id;
    }
    if (dropTiebreak) match.legRevision = Math.max(match.legRevision ?? 0, match.legs.pop().revision) + 1;
    delete match.winner;
    delete match.loser;
    (leg.audit ??= []).push({ previous: leg.score, score: data.score, at: now.toISOString(), host });
    leg.revision++;
    match.status = 'paired';
    recordTournamentScore(tournament, match, leg, data.score);
    return;
  }
  requireRule(match && ['ready', 'paired', 'tied'].includes(match.status), 'Pertemuan belum siap atau sudah selesai.', 409);
  if (action === 'tournamentUnprepare') {
    requireRule(canResetTournamentLineup(match) && data.matchRevision === tournamentMatchRevision(match),
      'Susunan laga sudah berubah atau pertandingan sudah dimulai.', 409);
    match.legRevision = Math.max(match.legRevision ?? 0, ...match.legs.map(leg => leg.revision)) + 1;
    match.legs = [];
    match.status = 'ready';
    return;
  }
  if (action === 'tournamentForfeit') {
    requireRule(match.sides.includes(data.teamId) && !match.legs.some(leg => leg.status === 'active'),
      'Pilih tim yang menyerah dan hentikan laga yang masih berjalan.', 409);
    requireRule(data.matchRevision === tournamentMatchRevision(match), 'Pertemuan sudah berubah. Muat ulang lalu coba lagi.', 409);
    match.forfeit = data.teamId;
    for (const leg of match.legs) if (leg.status !== 'done') leg.status = 'cancelled';
    finishTournamentMatch(tournament, match, 1 - match.sides.indexOf(data.teamId));
    return;
  }
  const legWaiting = teams => ({ teams, status: 'waiting', court: null, score: null, revision: match.legRevision ?? 0 });
  if (action === 'tournamentPrepare') {
    requireRule(tournament.teamSize === 2 && match.status === 'ready', 'Laga sudah disiapkan atau memilih pasangan masih diperlukan.', 409);
    match.legs.push(legWaiting(match.sides.map(side => tournament.teams.find(team => team.id === side).players)));
    match.status = 'paired';
    return;
  }
  if (action === 'tournamentPairs' || action === 'tournamentTiebreak') {
    requireRule(tournament.teamSize !== 2, 'Tim ini sudah berupa pasangan ganda.', 409);
    const tiebreak = action === 'tournamentTiebreak';
    requireRule(tiebreak ? match.status === 'tied' : match.status === 'ready', 'Susunan pasangan sudah berubah.', 409);
    const rosters = match.sides.map(side => tournament.teams.find(team => team.id === side).players);
    const { pairs } = data;
    requireRule(Array.isArray(pairs) && pairs.length === 2 && pairs.every((pair, i) =>
      Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1] && pair.every(player => rosters[i].includes(player))),
    'Pilih dua pemain berbeda dari setiap tim.');
    match.legs.push(legWaiting(pairs));
    if (!tiebreak) match.legs.push(legWaiting(rosters.map((team, i) => team.filter(player => !pairs[i].includes(player)))));
    match.status = 'paired';
    return;
  }
  const leg = match.legs[data.legIndex];
  requireRule(leg && Number.isInteger(data.legIndex) && leg.revision === data.revision, 'Laga ganda sudah berubah.', 409);
  if (action === 'tournamentUnassign') {
    requireRule(leg.status === 'waiting' && leg.court !== null, 'Laga ganda ini tidak sedang dijadwalkan.', 409);
    leg.court = null;
  } else if (action === 'tournamentAssign' || action === 'tournamentStart') {
    requireRule(leg.status === 'waiting' && tournament.courts.includes(data.court) && activeCourts(session).includes(data.court), 'Pilih lapangan turnamen untuk laga yang menunggu.', 409);
    if (action === 'tournamentStart') {
      requireRule(tournament.scoring !== 'relay' || data.legIndex === 0 || match.legs[0].score,
        'Simpan skor Ganda 1 sebelum memulai Ganda 2.', 409);
      requireRule(activeCourts(session).includes(data.court) && ![...activeTournamentLegs(session),
        ...session.matches.filter(item => item.status === 'active')].some(item => item.court === data.court),
      'Lapangan sudah nonaktif atau masih dipakai.', 409);
      requireRule(!tournament.matches.some(other => other !== match && other.status !== 'done' &&
        other.sides.some(team => match.sides.includes(team)) && other.legs.some(leg => ['active', 'done'].includes(leg.status))),
      'Salah satu tim masih punya pertemuan yang harus diselesaikan.', 409);
      requireRule(canStart(club, session, leg), 'Semua pemain harus siap main dan bebas dari laga lain.', 409);
      leg.status = 'active';
      leg.started = true;
      session.tournamentStarted = true;
    }
    leg.court = data.court;
  } else if (action === 'tournamentStop') {
    requireRule(leg.status === 'active', 'Laga ganda sudah berhenti.', 409);
    leg.status = 'waiting';
  } else if (action === 'tournamentScore') {
    requireRule(leg.status === 'active', 'Mulai laga ganda sebelum memasukkan skor.', 409);
    validateTournamentScore(tournament, match, data);
    leg.finishedAt = now.toISOString();
    leg.finishOrder = ++club.sequence;
    leg.ratingVersion = 3;
    recordTournamentScore(tournament, match, leg, data.score);
    startReleasedQueues(club, session, leg, now);
  } else {
    throw new RuleError('Tindakan turnamen tidak dikenal.');
  }
  leg.revision++;
}

function archiveTournament(session) {
  const tournament = session.tournament;
  if (!tournament.matches.some(match => match.legs.some(leg => leg.score))) return;
  if (tournament.status !== 'finished') {
    tournament.status = 'cancelled';
    for (const match of tournament.matches) {
      if (!['done', 'bye'].includes(match.status)) match.status = 'cancelled';
      for (const leg of match.legs) if (leg.status !== 'done') leg.status = 'cancelled';
    }
  }
  (session.pastTournaments ??= []).push(tournament);
}

export function addSignup(club, data, now) {
  const date = signupTuesday(club, now);
  requireRule(data.date === date, 'Daftar sesi sudah berganti. Muat ulang halaman.', 409);
  requireRule(club.players.some(player => player.id === data.playerId && !player.archived), 'Pilih nama yang ada di roster.');
  const listed = club.signups[date] ??= [];
  if (!listed.includes(data.playerId)) listed.push(data.playerId);
}

export function requestReplacement(club, { sessionId, date, matchId, playerId }) {
  const session = club.sessions.find(item => item.id === sessionId && item.date === date && !item.closed);
  const match = session?.matches.find(item => item.id === matchId && item.status === 'queued');
  requireRule(match && match.teams.flat().includes(playerId), 'Nama ini sudah tidak ada di antrean.', 409);
  const requests = match.replacementRequests ??= [];
  if (!requests.includes(playerId)) requests.push(playerId);
}

export function clubView(club, now, host = false) {
  const currentMonth = day(now).slice(0, 7);
  const previousMonth = moveDay(currentMonth + '-01', -1).slice(0, 7);
  const awardMonths = host ? [] : [currentMonth, previousMonth];
  const strength = standings(club, awardMonths);
  const roster = club.players.slice().sort(byName).map(player => {
    const stats = strength.get(player.id);
    return {
      id: player.id, name: player.name, nickname: player.nickname, display: label(player), archived: player.archived,
      tier: visibleTier(stats),
      calibration: stats.calibrationTarget === null ? null : Math.min(stats.calibrationTarget, stats.games),
      calibrationTarget: stats.calibrationTarget, games: stats.games,
      wins: stats.wins, losses: stats.losses, history: stats.history,
      ...(host ? { initialTier: player.initialTier ?? null, gender: player.gender ?? null, tierAdjustments: player.tierAdjustments ?? [] } : {}),
    };
  });
  const active = roster.filter(player => !player.archived);
  const rosterById = new Map(roster.map(player => [player.id, player]));
  function tournamentView(tournament) {
    // Older draws interleaved team IDs across groups. Relabel them at display time without changing fixtures.
    const teams = tournament.groups ? tournament.groups.flat().map((id, index) => ({
      ...tournament.teams.find(team => team.id === id), name: tournamentTeamName(index),
    })) : tournament.teams;
    return {
      ...tournament, teams,
      ...(host ? { canEditTeams: !tournament.matches.some(hasTournamentPlay) } : {}),
      standings: tournament.groups?.map((_, i) => groupStandings(tournament, i)),
      matches: tournament.matches.map(match => ({ ...match,
        ...(tournament.scoring === 'relay' ? { totalScore: aggregate(tournament, match) } : {}),
        ...(host ? { matchRevision: tournamentMatchRevision(match), canResetLineup: canResetTournamentLineup(match) } : {}),
        legs: match.legs.map(({ audit, finishOrder, ratingVersion, ...leg }) => host ? { ...leg, audit } : leg) })),
      playerStats: Object.fromEntries(tournament.teams.flatMap(team => team.players).map(id => {
        const { name, nickname, tier, wins, games, gender } = rosterById.get(id);
        return [id, { shortName: nickname || name.split(' ')[0], tier, wins, games, ...(host ? { gender } : {}) }];
      })),
    };
  }
  const rankByTier = {};
  const ranked = active.slice().sort((left, right) => {
    if (left.tier === '?' && right.tier === '?') return byName(left, right);
    if (left.tier === '?' || right.tier === '?') return left.tier === '?' ? 1 : -1;
    return strength.get(right.id).rating - strength.get(left.id).rating || byName(left, right);
  })
    .map(player => ({ ...player, rank: player.tier === '?' ? null : rankByTier[player.tier] = (rankByTier[player.tier] ?? 0) + 1 }));
  const signup = courtPlan(club, signupTuesday(club, now));
  const sessionPlan = host ? courtPlan(club, nextTuesday(club, now)) : undefined;
  return {
    players: host ? roster : ranked,
    ...(host ? {} : { monthlyMvp: awardMonths.map(month => ({
      month, winners: mvpWinners(roster.map(player => ({name:player.display, gain:strength.get(player.id).monthly.get(month) ?? 0}))),
    })) }),
    ...(sessionPlan ? { sessionDate: sessionPlan.date, sessionMinDate: day(now), suggestedSessionCourts: sessionPlan.courts } : {}),
    signup,
    sessions: club.sessions.slice().reverse().map(session => ({
      id: session.id, date: session.date, courts: session.courts, activeCourts: activeCourts(session),
      tournamentCourts: tournamentCourts(session), regularPaused: regularPaused(session), tournament: session.tournament ? tournamentView(session.tournament) : null,
      pastTournaments: (session.pastTournaments ?? []).map(tournamentView), closed: session.closed,
      ...(host ? {} : { tournamentResults: ratedTournamentGames(session).map(({ score, court, finishedAt, teams }) => ({
        score, court, finishedAt, tournament: true, teams: teams.map(team => team.map(id => ({ id, display: rosterById.get(id).display }))),
      })) }),
      present: active.filter(player => ['ready', 'rest'].includes(session.attendance[player.id]?.status)).length,
      ...(host ? {
        attendance: session.attendance, registered: club.signups[session.date] ?? [],
        scheduledTournamentPlayerIds: [...scheduledTournamentIds(session)],
        eliminatedTournamentPlayerIds: eliminatedTournamentPlayers(session.tournament),
        playerGameCounts: Object.fromEntries(sessionGameCounts(session)),
        canReschedule: !session.closed && !session.tournamentStarted && !session.tournament && !session.pastTournaments?.length && !session.matches.some(match => match.startedAt),
      } : {}),
      matches: session.matches.filter(match => host || !match.scoreDeleted).map(match => ({
        id: match.id, court: match.court, status: match.status, finishedAt: match.finishedAt,
        teams: match.teams.map(team => team.map(playerId => {
          const player = roster.find(item => item.id === playerId);
          return { id: player.id, display: player.display, tier: player.tier };
        })),
        score: match.score,
        ...(host ? { scoreDeleted: Boolean(match.scoreDeleted), revision: match.revision, audit: match.audit,
          replacementRequests: match.status === 'queued' ? replacementIds(match, 'replacementRequests') : [],
          confirmedReplacements: match.status === 'queued' ? replacementIds(match, 'confirmedReplacements') : [] } : {}),
      })),
    })),
  };
}

import { root, esc, hero, dateText, empty, badge, tierBadge, run, genderIcon, winRateText } from './ui.js?v=18';

const formats = { single: 'Sekali kalah gugur', double: 'Upper & Lower Bracket', groups: 'Grup → semifinal → final' };
const statuses = { waiting: 'Menunggu hasil', ready: 'Siap disusun', paired: 'Dijadwalkan', tied: 'Perlu laga penentu',
  done: 'Selesai', bye: 'Lolos otomatis', active: 'Sedang main', cancelled: 'Batal' };
const matchCaption = match => match.legs.some(leg => leg.status === 'active') ? statuses.active :
  match.status === 'paired' && !match.legs.some(leg => leg.status === 'waiting' && leg.court) ? 'Siap dijadwalkan' : statuses[match.status];
let bracketObserver;

function playerMetadata(player, compact = false) {
  const tier = player?.tier ?? '?';
  const rate = winRateText(player);
  const label = player?.games ? 'Win rate ' + rate : 'Win rate belum tersedia';
  return tierBadge(tier) + ' <span aria-label="' + esc(label) + '">' + (compact ? 'WR ' : 'Win Rate ') + rate + '</span>';
}

function playerDetails(name, player) {
  return '<span class="tournament-player"><span>' + esc(name) + (player?.gender ? ' ' + genderIcon(player.gender) : '') +
    '</span><small>' + playerMetadata(player) + '</small></span>';
}

const shortName = (tournament, id) => tournament.playerStats?.[id]?.shortName ?? tournament.names[id];

function teamPlayer(tournament, id, compact = false) {
  return playerDetails(compact ? shortName(tournament, id) : tournament.names[id], tournament.playerStats?.[id]);
}

const teamName = index => 'Tim ' + (index < 26 ? '' : 'A') + String.fromCharCode(65 + index % 26);
const teamSizeOf = tournament => tournament.teamSize ?? 4;

function manualEditor(players, hidden = false, teamSize = 4) {
  return '<fieldset class="tournament-fields" data-team-editor="' + teamSize + '"' + (hidden ? ' hidden disabled' : '') +
    '><legend>Tempatkan pemain ke tim</legend><p class="muted" data-team-size-hint></p>' +
    '<div class="actions" data-team-counts role="status"></div><div class="tournament-entrants">' +
    players.map(({ id, name, detail, team }) => '<label class="tournament-assignment">' + detail +
      '<select aria-label="Tim untuk ' + esc(name) + '" data-person-team="' + esc(id) +
      '" data-initial-team="' + (team ?? '') + '" required></select></label>').join('') + '</div></fieldset>';
}

const funGamePauseChoice = checked => '<label class="attendance-check"><input type="checkbox" name="regularPaused"' +
  (checked ? ' checked' : '') + '>Jeda fun game</label>';

function setup(session, roster) {
  const players = roster.filter(player => !player.archived && session.registered.includes(player.id));
  const emptyCourts = session.activeCourts.filter(court =>
    !session.matches.some(match => match.court === court && ['active', 'queued'].includes(match.status)));
  if (players.length < 4) return empty('Minimal 4 pemain harus daftar di Sesi Selasa untuk membuka turnamen.');
  if (!emptyCourts.length) return empty('Butuh minimal satu lapangan kosong untuk turnamen.');
  const defaults = emptyCourts.slice(-Math.max(1, Math.min(2, session.courts - 1)));
  return '<form class="panel stack" data-tournament-form="tournamentOpen" data-session="' + esc(session.id) + '">' +
    '<h2>Buka turnamen</h2><label for="tournament-format">Format</label><select id="tournament-format" name="format">' + Object.entries(formats).map(([key, caption]) =>
      '<option value="' + key + '">' + esc(caption) + '</option>').join('') + '</select>' +
    '<label>Jumlah pemain per tim<select name="teamSize" aria-label="Jumlah pemain per tim">' +
    '<option value="4">4 orang · dua laga ganda</option><option value="2">2 orang · satu laga ganda</option></select></label>' +
    '<fieldset class="tournament-fields"><legend>Lapangan turnamen</legend><div class="actions">' +
    session.activeCourts.map(court => '<label class="attendance-check"><input type="checkbox" name="court" value="' + court + '"' +
      (defaults.includes(court) ? ' checked' : '') + (!emptyCourts.includes(court) ? ' disabled' : '') +
      '>Lapangan ' + court + (!emptyCourts.includes(court) ? ' · terpakai' : '') + '</label>').join('') +
    '</div>' + funGamePauseChoice(session.courts === 1) +
    '<p class="muted">Kalau fun game dibuka, sisakan minimal satu lapangan untuk fun game.</p></fieldset>' +
    '<fieldset class="tournament-fields"><legend>Peserta dari Daftar main</legend>' +
    '<p class="muted" data-tournament-minimum></p>' +
    '<p role="status" data-entrant-count>' + players.length + ' dipilih</p><div class="tournament-entrants">' +
    players.map(player => '<label class="attendance-check"><input type="checkbox" name="player" checked value="' + esc(player.id) + '">' +
      playerDetails(player.display, player) + '</label>').join('') +
    '</div></fieldset><label>Susunan tim<select name="teamMode" aria-label="Susunan tim">' +
    '<option value="auto">Otomatis · berdasarkan tier dan win rate</option><option value="manual">Manual · tentukan sendiri</option>' +
    '</select></label>' + manualEditor(players.map(player => ({
      id: player.id, name: player.display, detail: playerDetails(player.display, player),
    })), true) + '<button class="button solid align-start" data-open-tournament>Acak tim dan buka</button></form>';
}

const formStart = (session, match, action, leg, className = 'stack') => '<form class="' + className +
  '" data-tournament-form="' + action + '" data-session="' + esc(session.id) + '" data-tournament="' + esc(session.tournament.id) + '"' +
  (action === 'tournamentSetTeams' ? ' data-roster-revision="' + (session.tournament.rosterRevision ?? 0) + '"' : '') +
  (['tournamentForfeit', 'tournamentUnprepare'].includes(action) ? ' data-match-revision="' + esc(match.matchRevision) + '"' : '') +
  (match ? ' data-match="' + match.id + '"' : '') + (leg === undefined ? '' :
  ' data-leg="' + leg + '" data-revision="' + match.legs[leg].revision + '"') + '>';

function tournamentCourtSettings(session) {
  const t = session.tournament;
  const regularBusy = new Set(session.matches.filter(match => ['active', 'queued'].includes(match.status)).map(match => match.court));
  const active = new Set(t.matches.flatMap(match => match.legs.filter(leg => leg.status === 'active').map(leg => leg.court)));
  return formStart(session, null, 'tournamentSetCourts') +
    '<fieldset class="tournament-fields"><legend>Ubah lapangan turnamen</legend><div class="actions">' +
    session.activeCourts.map(court => {
      const chosen = t.courts.includes(court);
      const locked = active.has(court) || (!chosen && regularBusy.has(court));
      const state = active.has(court) ? ' · Laga aktif' : !chosen && regularBusy.has(court) ? ' · Fun game / antrean' : '';
      return '<label class="attendance-check"><input type="checkbox" name="court" value="' + court + '"' +
        (chosen ? ' checked' : '') + (locked ? ' disabled' : '') + '>Lapangan ' + court + state + '</label>';
    }).join('') + '</div>' + funGamePauseChoice(session.regularPaused) +
    '<p class="muted">Kalau fun game dibuka, sisakan minimal satu lapangannya. Laga turnamen di lapangan yang dilepas perlu dijadwalkan ulang.</p>' +
    '</fieldset><button class="button compact solid align-start">Simpan lapangan</button></form>';
}

function playerOption(tournament, id, label, attributes = '') {
  const player = tournament.playerStats?.[id];
  return '<option value="' + esc(id) + '" data-tier="' + esc(player?.tier ?? '?') + '" data-gender="' +
    esc(player?.gender ?? '') + '" data-wins="' + (player?.wins ?? 0) + '" data-games="' + (player?.games ?? 0) + '"' +
    attributes + '>' + esc(label) + '</option>';
}

function playerPicker({ id, name, label, options, selected, compact = false, required = false }) {
  const control = '<select id="' + id + '-select" name="' + name + '" aria-describedby="' + id + '" data-player-picker' +
    (compact ? ' data-compact' : '') + (required ? ' required' : '') + '>' + options + '</select>';
  return '<div class="tournament-slot"><label for="' + id + '-select">' + esc(label) + '</label>' +
    (compact ? '<div class="tournament-swap-picker">' + control +
      '<span data-swap-display aria-hidden="true">Pilih pemain</span></div>' : control) +
    '<small class="tournament-slot-details" id="' + id + '" aria-live="polite">' +
    (selected ? genderIcon(selected.gender) + playerMetadata(selected, compact) : '') + '</small></div>';
}

function swapPlayers(session) {
  const tournament = session.tournament;
  const options = tournament.teams.map(team => '<optgroup label="' + esc(team.name) + '">' +
    team.players.map(id => {
      const name = tournament.names[id];
      const player = tournament.playerStats?.[id];
      const gender = player?.gender === 'pria' ? '♂' : player?.gender === 'wanita' ? '♀' : '';
      const text = [name, 'WR ' + winRateText(player), player?.tier ?? '?', gender].filter(Boolean).join(' · ');
      return playerOption(tournament, id, text, ' data-team-id="' + team.id + '" data-short-name="' + esc(name) + '"');
    }).join('') + '</optgroup>').join('');
  return '<details class="panel"><summary>Tukar pemain antartim</summary>' +
    formStart(session, null, 'tournamentSwapPlayers') +
    '<p class="muted">Pilih dua pemain dari tim berbeda.</p>' +
    '<div class="form-grid tournament-swap-grid">' + [1, 2].map(i => playerPicker({
      id: 'swap-' + esc(tournament.id) + '-' + i, name: 'swapPlayer', label: 'Pemain ' + i,
      options: '<option value="">Pilih pemain</option>' + options, compact: true, required: true,
    })).join('') + '</div><button class="button solid align-start">Tukar pemain</button></form></details>';
}

function pairing(session, match, getTeam) {
  const tied = match.status === 'tied';
  const tournament = session.tournament;
  return formStart(session, match, tied ? 'tournamentTiebreak' : 'tournamentPairs', undefined, 'stack tournament-pair-form') +
    '<p class="muted">' + (tied ? 'Pilih masing-masing satu pasangan. Mulai dari 0–0 dan berhenti begitu satu tim unggul 2 poin.' :
      'Pilih dua pemain dari tiap tim untuk Ganda 1. Dua pemain lainnya otomatis masuk Ganda 2.' +
      (tournament.scoring === 'relay' ? ' Ganda 1 sampai 21 poin. Ganda 2 melanjutkan skor sampai 42 poin.' : '')) + '</p>' +
    '<div class="form-grid">' + match.sides.map((side, i) => {
      const team = getTeam(side);
      return '<fieldset class="tournament-fields"><legend>' + esc(team.name) + '</legend>' + [0, 1].map(slot => {
        const options = team.players.map((id, j) => {
          const player = tournament.playerStats?.[id];
          return playerOption(tournament, id, tournament.names[id] + ' · ' + (player?.tier ?? '?'), j === slot ? ' selected' : '');
        }).join('');
        return playerPicker({
          id: 'pair-info-' + esc(matchKey(session, match)) + '-' + i + '-' + slot, name: 'pair' + i, label: 'Pemain ' + (slot + 1),
          options, selected: tournament.playerStats?.[team.players[slot]],
        });
      }).join('') + '</fieldset>';
    }).join('') + '</div><button class="button align-start">' + (tied ? 'Simpan pasangan penentu' : 'Simpan pasangan') + '</button></form>';
}

function legCard(session, match, leg, i, editable, correctable) {
  const relay = session.tournament.scoring === 'relay';
  const carry = relay && i === 1 ? match.legs[0].score : null;
  const waitingForFirst = relay && i === 1 && !carry;
  let controls = '';
  if (editable && leg.status === 'waiting') {
    controls = formStart(session, match, 'tournamentAssign', i) +
      '<label>Lapangan<select name="court">' + session.tournament.courts.map(court =>
        '<option value="' + court + '"' + (leg.court === court ? ' selected' : '') + '>Lapangan ' + court + '</option>').join('') +
      '</select></label><div class="actions"><button class="button compact" value="tournamentAssign">Jadwalkan</button>' +
      '<button class="button solid compact" value="tournamentStart"' + (waitingForFirst ? ' disabled' : '') + '>Mulai</button>' +
      (leg.court ? '<button class="button compact" value="tournamentUnassign">Batalkan jadwal</button>' : '') + '</div></form>';
  }
  if (editable && leg.status === 'active') {
    controls = formStart(session, match, 'tournamentScore', i) + '<div class="score-fields">' +
      match.sides.map((side, index) => '<label>' + (carry ? 'Skor total ' : 'Skor ') + esc(session.tournament.teams.find(team => team.id === side).name) +
        '<input type="number" inputmode="numeric" min="' + (carry?.[index] ?? 0) + '" max="' + (relay && i === 0 ? 21 : 999) + '" required name="score' + index + '"></label>').join('') +
      '</div><div class="actions"><button class="button solid compact">Simpan skor</button>' +
      '<button class="button compact" value="tournamentStop" formnovalidate>Hentikan laga</button></div></form>';
  }
  if (correctable && !match.forfeit && leg.status === 'done' && !(relay && i === 0 && match.legs[1]?.status === 'active')) {
    controls = '<details><summary>Koreksi skor</summary>' + formStart(session, match, 'tournamentCorrectScore', i) +
      '<div class="score-fields">' + leg.score.map((points, side) => '<label>' + (carry ? 'Skor total ' : 'Skor ') +
        esc(session.tournament.teams.find(team => team.id === match.sides[side]).name) +
        '<input type="number" name="score' + side + '" min="' + (carry?.[side] ?? 0) + '" max="' + (relay && i === 0 ? 21 : 999) + '" required value="' + points + '"></label>').join('') +
      '</div><button class="button compact">Simpan koreksi</button></form></details>';
  }
  return '<section class="match"><div class="section-head"><h4>' + (i === 2 ? 'Ganda penentu' : teamSizeOf(session.tournament) === 2 ? 'Laga ganda' : 'Ganda ' + (i + 1)) + '</h4>' +
    badge(leg.status === 'waiting' ? (leg.court ? 'Terjadwal' : 'Belum dijadwalkan') : statuses[leg.status]) + '</div>' +
    (relay && i === 1 && leg.status !== 'done' && leg.status !== 'cancelled' ? '<p class="muted">' +
      (carry ? 'Mulai dari ' + carry.join('–') + '. Target 42. Kalau 41–41, lanjut sampai unggul 2 poin.' : 'Menunggu skor Ganda 1.') + '</p>' : '') +
    (i === 2 && leg.status !== 'done' ? '<p class="muted">Mulai 0–0. Tim pertama unggul 2 poin menang.</p>' : '') +
    (leg.court ? '<p class="muted">Lapangan ' + leg.court +
      (editable && leg.status === 'waiting' ? ' · Pemain diprioritaskan untuk turnamen' : '') + '</p>' : '') +
    '<div class="tournament-versus">' + leg.teams.map((team, index) => '<div class="tournament-pair">' +
      '<strong>' + esc(session.tournament.teams.find(item => item.id === match.sides[index]).name) + '</strong>' +
      team.map(id => teamPlayer(session.tournament, id, true)).join('') + '</div>').join('<b>vs</b>') + '</div>' +
    (leg.score ? '<p class="result">' + leg.score.join(' – ') + '</p>' : '') + controls + '</section>';
}

function standings(tournament, getTeam) {
  if (!tournament.standings) return '';
  return '<div class="form-grid">' + tournament.standings.map((rows, index) =>
    '<section class="panel"><h3>Klasemen Grup ' + (index ? 'B' : 'A') + '</h3><ul class="host-list">' +
    rows.map(row => '<li><strong>' + esc(getTeam(row.team).name) + '</strong><span>' + row.wins + ' menang · Selisih ' +
      row.diff + ' · ' + row.points + ' poin</span></li>').join('') +
    '</ul><p class="muted">Urutan: kemenangan, selisih poin, total poin, lalu urutan undian. Laga menyerah dihitung sebagai menang/kalah tanpa poin klasemen.</p></section>').join('') + '</div>';
}

const totals = match => match.totalScore ?? [0, 1].map(i => match.legs.slice(0, 2).reduce((sum, leg) => sum + (leg.score?.[i] ?? 0), 0));
function sourceName(tournament, source) {
  if ('team' in source) return tournament.teams.find(team => team.id === source.team)?.name ?? 'Bye';
  if (!source.match) return 'Peringkat ' + (source.rank + 1) + ' Grup ' + (source.group ? 'B' : 'A');
  const prior = tournament.matches.find(match => match.id === source.match);
  if (prior?.status === 'bye') return tournament.teams.find(team => team.id === prior[source.result])?.name ?? 'Bye';
  return (source.result === 'winner' ? 'Pemenang' : 'Tim kalah') + ' #' + source.match;
}
const matchKey = (session, match) => session.tournament.id + '-' + match.id;

const openFixture = match => ['ready', 'paired', 'tied'].includes(match.status);
const waitsForFirst = (tournament, match, index) => tournament.scoring === 'relay' && index === 1 && !match.legs[0]?.score;
const legPriority = ({ leg, blocked }) => leg?.status === 'active' ? 0 : blocked ? 3 : leg?.court ? 1 : 2;

function tournamentQueue(session) {
  const matchups = session.tournament.matches.filter(openFixture);
  const live = matchups.flatMap(match => match.legs.flatMap((leg, i) =>
    leg.status === 'active' ? [{ match, leg, i }] : []));
  const playing = new Set([...live.map(({ leg }) => leg.teams), ...session.matches.filter(match => match.status === 'active').map(match => match.teams)]
    .flat(2).map(player => player.id ?? player));
  const occupied = new Set([...live.map(({ leg }) => leg.court), ...session.matches.filter(match => match.status === 'active').map(match => match.court)]);
  const freeCourt = session.tournament.courts.some(court => session.activeCourts.includes(court) && !occupied.has(court));
  const locksTeams = match => match.legs.some(leg => ['active', 'done'].includes(leg.status));
  const next = matchups.flatMap(match => {
    const teamBusy = matchups.some(other => other !== match && locksTeams(other) && other.sides.some(id => match.sides.includes(id)));
    const waiting = match.legs.flatMap((leg, i) => leg.status === 'waiting' && !waitsForFirst(session.tournament, match, i)
      ? [{ match, leg, index: i, blocked: teamBusy || !freeCourt || leg.teams.flat().some(id => playing.has(id) || session.attendance[id]?.status !== 'ready') }]
      : []);
    if (waiting.length || !['ready', 'tied'].includes(match.status)) return waiting;
    const teamsReady = match.sides.every(side => session.tournament.teams.find(team => team.id === side).players
      .filter(id => !playing.has(id) && session.attendance[id]?.status === 'ready').length >= 2);
    return [{ match, blocked: teamBusy || !freeCourt || !teamsReady }];
  }).sort((a, b) => legPriority(a) - legPriority(b)).slice(0, 3);
  const teamNameById = new Map(session.tournament.teams.map(team => [team.id, team.name]));
  function list(title, rows) {
    return '<section class="panel tournament-list"><h2>' + title + '</h2>' +
      (rows.length ? '<ul class="host-list">' + rows.map(({ match, leg, i, index, blocked }) => '<li><div><strong>' +
        esc(match.sides.map(id => teamNameById.get(id)).join(' vs ')) + '</strong><small>' +
        (leg?.court ? 'Lapangan ' + leg.court : 'Lapangan belum ditentukan') + (blocked ? ' · Belum bisa mulai' : '') + '</small></div>' +
        '<div class="actions"><button type="button" class="button compact' + (i === undefined ? '' : ' solid') +
        '" data-fixture="' + esc(matchKey(session, match)) + '"' + (i === undefined ? '' : ' data-score-leg="' + i + '"') +
        '>' + (i === undefined ? 'Buka laga' : 'Isi skor') + '</button>' +
        (index !== undefined && leg.court ? formStart(session, match, 'tournamentUnassign', index) +
          '<button class="button compact">Batalkan jadwal</button></form>' : '') + '</div></li>').join('') + '</ul>' : empty('Belum ada laga yang siap.')) +
      '</section>';
  }
  return '<div class="tournament-first">' + (live.length ? list('Laga berlangsung', live) : '') + list('Laga berikutnya', next) + '</div>';
}

const searchKey = value => value.normalize('NFC').trim().toLocaleLowerCase('id').replaceAll('ς', 'σ').replace(/\s+/g, ' ');

function playerLookup(session, query, players) {
  const t = session.tournament;
  const roster = new Map(t.teams.map(team => [team.id, team]));
  const matches = t.matches.filter(openFixture);
  const results = t.teams.flatMap(team => team.players.filter(id => [t.names[id], shortName(t, id), players.get(id)?.display]
    .some(name => name && searchKey(name).includes(query))).map(id => {
    const sideMatches = matches.filter(match => match.sides.includes(team.id));
    const next = sideMatches.flatMap(match => {
      const legs = match.legs.flatMap((leg, i) => ['active', 'waiting'].includes(leg.status) && leg.teams.flat().includes(id)
        ? [{ match, leg, blocked: waitsForFirst(t, match, i) }] : []);
      return legs.length || match.legs.length && match.status !== 'tied' ? legs : [{ match }];
    }).sort((a, b) => legPriority(a) - legPriority(b))[0];
    const side = next?.match.sides.indexOf(team.id);
    const partners = (next?.leg?.teams[side] ?? team.players).filter(player => player !== id);
    const opponent = next && roster.get(next.match.sides[1 - side]);
    return '<li><div><strong>' + esc(players.get(id)?.display ?? t.names[id] ?? shortName(t, id)) + ' · ' + esc(team.name) + '</strong>' +
      '<small>' + (next?.leg || teamSizeOf(t) === 2 ? 'Pasangan' : 'Rekan setim') + ' · ' +
      esc(partners.map(player => shortName(t, player)).join(' & ')) + '</small>' +
      (opponent ? '<small>' + (next.leg?.status === 'active' ? 'Sedang main vs ' : 'Lawan berikutnya · ') + esc(opponent.name) +
        (next.leg?.court ? ' · Lapangan ' + next.leg.court : ' · Lapangan belum ditentukan') +
        (next.blocked ? ' · Menunggu skor Ganda 1' : '') + '</small>' : '<small>' +
        (t.status === 'finished' ? 'Turnamen selesai' : 'Belum ada lawan terjadwal') + '</small>') +
      '</div>' + (next ? '<button type="button" class="button compact" data-fixture="' + esc(matchKey(session, next.match)) +
        '">Lihat laga</button>' : '') + '</li>';
  }));
  return results.length ? '<ul class="host-list">' + results.join('') + '</ul>' : empty('Nama tidak ditemukan di turnamen ini.');
}

function fixture(session, match, getTeam, editable, correctable) {
  const names = match.sides.length ? match.sides.map(side => side ? getTeam(side).name : 'Bye') : match.sources.map(source => sourceName(session.tournament, source));
  return '<article class="panel stack" id="fixture-' + esc(matchKey(session, match)) + '" tabindex="-1">' +
    '<div class="section-head"><div><p class="muted">Pertemuan #' + match.id + '</p><h3>' +
    esc(names.join(' vs ')) + '</h3></div>' + badge(matchCaption(match)) + '</div>' +
    (match.legs.some(leg => leg.score) ? '<p class="result">' + (teamSizeOf(session.tournament) === 2 ? 'Skor ' : 'Total ') + totals(match).join(' – ') +
      (match.winner && !match.forfeit ? ' · ' + esc(getTeam(match.winner).name) + ' menang' : '') + '</p>' : '') +
    (match.forfeit ? '<p>' + esc(getTeam(match.forfeit).name) + ' menyerah · ' + esc(getTeam(match.winner).name) + ' menang</p>' : '') +
    (editable && ['ready', 'paired', 'tied'].includes(match.status) && !match.legs.some(leg => leg.status === 'active') ?
      '<details><summary>Nyatakan tim menyerah</summary>' + formStart(session, match, 'tournamentForfeit') +
      '<label>Tim yang menyerah<select name="forfeitTeam" required><option value="">Pilih tim</option>' +
      match.sides.map(side => '<option value="' + side + '">' + esc(getTeam(side).name) + '</option>').join('') +
      '</select></label><button class="button compact">Konfirmasi menyerah</button></form></details>' : '') +
    (editable && ['ready', 'tied'].includes(match.status) ? (teamSizeOf(session.tournament) === 2 ?
      formStart(session, match, 'tournamentPrepare') + '<button class="button align-start">Siapkan laga</button></form>' :
      pairing(session, match, getTeam)) : '') +
    (editable && match.canResetLineup ? formStart(session, match, 'tournamentUnprepare') +
      '<button class="button compact align-start">Batalkan susunan laga</button></form>' : '') +
    (match.legs.length ? '<div class="form-grid">' + match.legs.map((leg, i) => legCard(session, match, leg, i, editable, correctable)).join('') + '</div>' : '') +
    '</article>';
}

function bracket(session, rounds, getTeam) {
  if (!rounds.length) return '';
  const tournament = session.tournament;
  const shown = new Set(rounds.flatMap(round => round.matches.map(match => match.id)));
  function card(match) {
    const scores = match.legs.some(leg => leg.score) ? totals(match) : null;
    const slots = match.sides.length ? match.sides : [null, null];
    return '<li><button type="button" class="bracket-match" data-bracket-match="' + match.id +
      '" data-fixture="' + esc(matchKey(session, match)) + '">' +
      '<small>#' + match.id + ' · ' + matchCaption(match) + '</small>' + slots.map((id, i) => {
        const team = id ? getTeam(id) : null;
        const lineup = team ? (match.legs.length ? match.legs.slice(0, 2).map(leg => leg.teams[i]
          .map(playerId => shortName(tournament, playerId)).join(' & ')) :
          [team.players.map(playerId => shortName(tournament, playerId)).join(teamSizeOf(tournament) === 2 ? ' & ' : ' · ')]) : [];
        const label = team?.name ?? (match.sides.length ? 'Bye' : sourceName(tournament, match.sources[i]));
        const source = match.sources[i];
        const from = source?.match && shown.has(source.match) ? ' data-bracket-from="' + source.match + '"' : '';
        return '<span class="bracket-side' + (team && team.id === match.winner ? ' bracket-winner' : '') + '"' + from + '>' +
          '<span class="bracket-team"><strong>' + esc(label) + '</strong>' +
          (scores ? '<b>' + scores[i] + '</b>' : '') + '</span>' +
          lineup.map(names => '<span class="bracket-names">' + esc(names) + '</span>').join('') +
          (team && source?.match && !shown.has(source.match) ? '<small>' + esc(sourceName(tournament, source)) + '</small>' : '') + '</span>';
      }).join('') + '</button></li>';
  }
  return '<div class="bracket-scroll" role="region" aria-label="Bagan pertandingan, geser untuk melihat semua babak" tabindex="0">' +
    '<div class="bracket-rounds"><svg class="bracket-lines" aria-hidden="true"></svg>' +
    rounds.map(({ stage, matches }) => '<section class="bracket-round"><h3>' + esc(stage) + '</h3><ul>' +
      matches.map(card).join('') + '</ul></section>').join('') + '</div></div>';
}

function drawBracketLines(rounds) {
  const svg = rounds.querySelector('.bracket-lines');
  const frame = rounds.getBoundingClientRect();
  if (!frame.width) return;
  const cards = new Map([...rounds.querySelectorAll('[data-bracket-match]')].map(card => [card.dataset.bracketMatch, card]));
  svg.replaceChildren(...[...rounds.querySelectorAll('[data-bracket-from]')].map(slot => {
    const source = cards.get(slot.dataset.bracketFrom).getBoundingClientRect();
    const target = slot.getBoundingClientRect();
    const x = source.right - frame.left;
    const y = source.top + source.height / 2 - frame.top;
    const endX = target.left - frame.left - 8;
    const endY = target.top + target.height / 2 - frame.top;
    const middle = x + (endX - x) / 2;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M ' + x + ' ' + y + ' H ' + middle + ' V ' + endY + ' H ' + endX);
    return path;
  }));
}

const hasTournament = session => session.tournament && (session.tournament.status !== 'cancelled' ||
  session.tournament.matches.some(match => match.legs.some(leg => leg.score)));

export function tournamentPage(sessions, roster, host = false) {
  const current = sessions.find(session => !session.closed);
  const previous = sessions.flatMap(session => [
    ...(session === current || !hasTournament(session) ? [] : [session]),
    ...session.pastTournaments.slice().reverse().map(tournament => ({ ...session, tournament })),
  ]);
  function board(session, archived = false) {
    const t = session.tournament;
    const getTeam = id => t.teams.find(team => team.id === id);
    const editable = host && !archived && !session.closed && t.status === 'running';
    const canReset = host && !archived && !session.closed;
    const hasPrepared = t.matches.some(match => match.legs.length);
    const canEditTeams = editable && t.canEditTeams;
    const canRedraw = canEditTeams && !hasPrepared;
    const stages = [...new Set(t.matches.map(match => match.stage))].map(stage => ({
      stage, matches: t.matches.filter(match => match.stage === stage && (match.status !== 'bye' || match.winner)),
    })).filter(({ matches }) => matches.length);
    const lower = stages.filter(({ stage }) => stage.startsWith('Lower'));
    const main = stages.filter(({ stage }) => !stage.startsWith('Lower'));
    const title = '<header class="panel page-brief"><div><' + (archived ? 'h2' : 'h1') + '>' +
      (archived ? esc(formats[t.format]) : 'Turnamen Selasa') + '</' + (archived ? 'h2' : 'h1') + '><p class="muted">' +
      esc(dateText(session.date)) + (archived ? '' : ' · ' + esc(formats[t.format])) + '</p></div>' +
      badge(t.status === 'finished' ? 'Juara ' + getTeam(t.winner).name : t.status === 'cancelled' ? 'Dibatalkan' : 'Berlangsung') + '</header>';
    const lookup = !host && !archived ? '<section class="panel tournament-lookup"><label for="tournament-search">Cari pemain di turnamen' +
      '</label><input type="search" id="tournament-search" placeholder="Nama atau panggilan" autocomplete="off">' +
      '<div data-tournament-results aria-live="polite"></div></section>' : '';
    const management = '<dl class="tournament-meta"><div><dt>Tim</dt><dd>' + teamSizeOf(t) + ' pemain · ' +
      (teamSizeOf(t) === 2 ? 'Satu laga ganda' : t.scoring === 'relay' ? 'Dua laga ganda, skor estafet' : 'Dua laga ganda, skor dijumlah') + '</dd></div>' +
      '<div><dt>Turnamen</dt><dd>Lapangan ' + t.courts.join(', ') + '</dd></div>' +
      (t.status === 'running' ? '<div><dt>Fun game</dt><dd>' + (t.regularPaused ? 'Dijeda' :
        'Lapangan ' + session.activeCourts.filter(court => !t.courts.includes(court)).join(', ')) + '</dd></div>' : '') + '</dl>' +
      (editable ? tournamentCourtSettings(session) : '') +
      (canReset ? '<div class="actions">' + (canRedraw ? formStart(session, null, 'tournamentRedraw') +
        '<button class="button compact">Acak ulang tim</button></form>' : '') + formStart(session, null, 'tournamentCancel') +
        '<button class="button compact">' + (t.status === 'running' ? 'Batalkan &amp; reset' : 'Reset turnamen') + '</button></form></div>' : '');
    return '<div class="stack">' + title + (editable ? tournamentQueue(session) : '') + lookup +
      '<details class="panel"' + (canReset ? ' data-tournament-management="' + esc(t.id) + '"' : '') + '><summary>' + (canReset ? 'Kelola turnamen' : 'Info turnamen') + '</summary>' + management + '</details>' +
      (host && t.status === 'cancelled' ? formStart(session, null, 'tournamentDeleteCancelled') +
        '<button class="button compact align-start">Hapus turnamen dibatalkan</button></form>' : '') +
      (editable ? swapPlayers(session) : '') + (canEditTeams ? '<details class="panel"><summary>Atur tim manual</summary>' +
        formStart(session, null, 'tournamentSetTeams', undefined, hasPrepared ? 'stack tournament-reset-prepared' : 'stack') +
        (hasPrepared ? '<p class="muted">Menyimpan perubahan tim akan melepas jadwal dan susunan laga yang sudah disiapkan.</p>' : '') + manualEditor(t.teams.flatMap((team, index) => team.players.map(playerId => ({
          id: playerId, name: t.names[playerId], detail: teamPlayer(t, playerId), team: index + 1,
        }))), false, teamSizeOf(t)) + '<button class="button solid align-start">Simpan susunan tim</button></form></details>' : '') +
      '<details class="panel"><summary>Susunan tim (' + t.teams.length + ')</summary><div class="court-grid">' +
      t.teams.map(team => '<section class="match"><h3>' + esc(team.name) + '</h3><ul>' +
        team.players.map(id => '<li>' + teamPlayer(t, id) + '</li>').join('') + '</ul></section>').join('') +
      '</div></details>' + standings(t, getTeam) + '<section class="panel stack tournament-bracket"><h2>Bagan turnamen</h2>' +
      (host && ['finished', 'running'].includes(t.status) ? '<button type="button" class="button solid align-start" data-export-tournament="' +
        esc(t.id) + '">' + (t.status === 'running' ? 'Buat PNG jadwal' : 'Buat PNG bagan') + '</button>' : '') +
      '<p class="muted">Geser ke samping untuk melihat babak berikutnya.</p>' + bracket(session, main, getTeam) + bracket(session, lower, getTeam) + '</section>' +
      stages.map(({ stage, matches }) => {
        const open = editable && matches.some(match => ['ready', 'paired', 'tied'].includes(match.status));
        return '<details class="panel"' + (open ? ' open' : '') + '><summary>' + esc(stage) + '</summary><div class="stack">' +
          matches.map(match => fixture(session, match, getTeam, editable, host && !archived && !session.closed && t.status !== 'cancelled')).join('') + '</div></details>';
      }).join('') + '</div>';
  }
  return (current && hasTournament(current) ? '' : hero('Turnamen', 'Selasa', '')) +
    '<div class="stack">' + (current && hasTournament(current) ? board(current) :
      host && current ? setup(current, roster) : '<section class="panel">' +
        empty(host ? 'Buka Sesi Selasa sebelum membuat turnamen.' : 'Host belum membuka turnamen.') + '</section>') +
    previous.map(session => '<details class="panel"><summary>' + (session.tournament.status === 'cancelled' ? 'Turnamen dibatalkan' :
      'Turnamen sebelumnya') + ' · ' + esc(dateText(session.date)) + '</summary>' +
      board(session, true) + '</details>').join('') + '</div>';
}

function bindTeamEditor(form) {
  const editor = form.querySelector('[data-team-editor]');
  if (!editor) return;
  const mode = form.querySelector('[name="teamMode"]');
  const size = form.querySelector('[name="teamSize"]');
  const format = form.querySelector('[name="format"]');
  const entrants = [...form.querySelectorAll('[name="player"]')];
  const controls = [...editor.querySelectorAll('[data-person-team]')];
  const counts = editor.querySelector('[data-team-counts]');
  const hint = editor.querySelector('[data-team-size-hint]');
  const minimumHint = form.querySelector('[data-tournament-minimum]');
  let teamCount = 0;
  let teamSize = 4;
  function updateCounts() {
    const selected = controls.filter(control => !control.disabled).map(control => control.value);
    counts.innerHTML = Array.from({ length: teamCount }, (_, i) =>
      badge(teamName(i) + ' · ' + selected.filter(value => value === String(i + 1)).length + '/' + teamSize)).join('');
  }
  function updateRoster() {
    const selected = new Set(entrants.filter(entrant => entrant.checked).map(entrant => entrant.value));
    const total = mode ? selected.size : controls.length;
    teamSize = Number(size?.value ?? editor.dataset.teamEditor);
    const minimum = (format?.value && format.value !== 'single' ? 4 : 2) * teamSize;
    teamCount = total >= minimum && total <= 100 && total % teamSize === 0 ? total / teamSize : 0;
    hint.textContent = 'Isi tepat ' + teamSize + ' pemain di setiap tim.';
    if (minimumHint) minimumHint.textContent = 'Pilih minimal ' + minimum + ' pemain dalam kelipatan ' + teamSize + '.';
    const manual = !mode || mode.value === 'manual';
    editor.hidden = !manual;
    editor.disabled = !manual;
    const submit = form.querySelector('[data-open-tournament]');
    if (submit) submit.textContent = manual ? 'Buka turnamen' : 'Acak tim dan buka';
    const options = '<option value="">Pilih tim</option>' + Array.from({ length: teamCount }, (_, i) =>
      '<option value="' + (i + 1) + '">' + teamName(i) + '</option>').join('');
    for (const control of controls) {
      const before = control.value || control.dataset.initialTeam;
      control.closest('label').hidden = !teamCount || (mode && !selected.has(control.dataset.personTeam));
      control.disabled = control.closest('label').hidden || !manual;
      if (control.options.length !== teamCount + 1) {
        control.innerHTML = options;
        control.value = before;
        control.dataset.initialTeam = '';
      }
    }
    if (teamCount) updateCounts();
    else counts.textContent = 'Jumlah peserta belum sesuai.';
  }
  mode?.addEventListener('change', updateRoster);
  size?.addEventListener('change', updateRoster);
  format?.addEventListener('change', updateRoster);
  for (const entrant of entrants) entrant.addEventListener('change', updateRoster);
  for (const control of controls) control.addEventListener('change', updateCounts);
  updateRoster();
}

export function bindTournament(update, sessions = [], searchState, roster = []) {
  bracketObserver?.disconnect();
  bracketObserver = new ResizeObserver(entries => {
    const rounds = new Set(entries.map(entry => entry.target.closest('.bracket-rounds')));
    for (const item of rounds) drawBracketLines(item);
  });
  for (const rounds of root.querySelectorAll('.bracket-rounds')) {
    bracketObserver.observe(rounds);
    for (const card of rounds.querySelectorAll('[data-bracket-match]')) bracketObserver.observe(card);
    drawBracketLines(rounds);
  }
  function openFixtureCard(control) {
    const fixture = document.getElementById('fixture-' + control.dataset.fixture);
    if (!fixture) return;
    for (let parent = fixture.parentElement; parent && parent !== root; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    const score = control.dataset.scoreLeg;
    const scoreForm = score === undefined ? null : fixture.querySelector('form[data-tournament-form="tournamentScore"][data-leg="' + score + '"]');
    (scoreForm ?? fixture).scrollIntoView({ block: scoreForm ? 'center' : 'start' });
    (scoreForm?.querySelector('[name="score0"]') ?? fixture).focus({ preventScroll: true });
  }
  for (const card of root.querySelectorAll('[data-fixture]')) card.addEventListener('click', () => openFixtureCard(card));
  const search = root.querySelector('#tournament-search');
  const current = sessions.find(session => !session.closed);
  if (search && searchState && current && hasTournament(current)) {
    const results = root.querySelector('[data-tournament-results]');
    if (searchState.id !== current.tournament.id) Object.assign(searchState, { id: current.tournament.id, query: '' });
    const players = new Map(roster.map(player => [player.id, player]));
    search.value = searchState.query;
    function showResults() {
      searchState.query = search.value;
      const query = searchKey(search.value);
      results.innerHTML = query ? playerLookup(current, query, players) : '';
    }
    search.addEventListener('compositionstart', () => { searchState.composing = true; });
    for (const event of ['compositionend', 'blur']) search.addEventListener(event, () => { searchState.composing = false; });
    search.addEventListener('input', showResults);
    results.addEventListener('click', event => {
      const control = event.target.closest('[data-fixture]');
      if (control) openFixtureCard(control);
    });
    showResults();
  }
  if (!update) return;
  for (const control of root.querySelectorAll('[data-export-tournament]')) {
    control.addEventListener('click', () => run(control, async () => {
      const id = control.dataset.exportTournament;
      const session = sessions.find(item => item.tournament?.id === id || item.pastTournaments.some(t => t.id === id));
      const tournament = session.tournament?.id === id ? session.tournament : session.pastTournaments.find(item => item.id === id);
      if (!tournament || !['running', 'finished'].includes(tournament.status)) return;
      const { openTournamentImage } = await import('./tournament-image.js?v=12');
      await openTournamentImage(tournament, session.date, formats[tournament.format], tournament.status === 'running');
    }));
  }
  for (const form of root.querySelectorAll('[data-tournament-form]')) {
    bindTeamEditor(form);
    for (const select of form.querySelectorAll('[data-player-picker]')) {
      select.addEventListener('change', () => {
        const option = select.selectedOptions[0];
        const selected = option.dataset;
        const player = { tier: selected.tier, games: Number(selected.games), wins: Number(selected.wins) };
        const detail = document.getElementById(select.getAttribute('aria-describedby'));
        detail.innerHTML = option.value ? genderIcon(selected.gender) + playerMetadata(player, select.hasAttribute('data-compact')) : '';
        const display = select.parentElement.querySelector('[data-swap-display]');
        if (display) display.textContent = selected.shortName ?? 'Pilih pemain';
      });
    }
    const count = form.querySelector('[data-entrant-count]');
    if (count) form.addEventListener('change', () => {
      count.textContent = new FormData(form).getAll('player').length + ' dipilih';
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const action = event.submitter?.value || form.dataset.tournamentForm;
      if ((action === 'tournamentCancel' && !confirm('Reset turnamen ini? Jadwal aktif dibatalkan, lapangan kembali ke sesi reguler, dan skor yang sudah disimpan tetap ada di riwayat.')) ||
          (action === 'tournamentDeleteCancelled' && !confirm('Hapus permanen turnamen ini beserta skornya? Rating dan win rate akan dihitung ulang.')) ||
          (action === 'tournamentStop' && !confirm('Hentikan laga dan kembalikan ke jadwal?'))) return;
      const fields = new FormData(form);
      const payload = { action, sessionId: form.dataset.session, tournamentId: form.dataset.tournament };
      if (form.dataset.match) payload.matchId = Number(form.dataset.match);
      if (form.dataset.leg !== undefined) Object.assign(payload, {
        legIndex: Number(form.dataset.leg), revision: Number(form.dataset.revision),
      });
      if (action === 'tournamentOpen') Object.assign(payload, {
        format: fields.get('format'), playerIds: fields.getAll('player'), courts: fields.getAll('court').map(Number), teamMode: fields.get('teamMode'),
        teamSize: Number(fields.get('teamSize')), regularPaused: fields.has('regularPaused'),
      });
      if (action === 'tournamentSetCourts') {
        const session = sessions.find(session => session.id === payload.sessionId);
        payload.expectedCourts = session?.tournament?.courts;
        payload.expectedRegularPaused = Boolean(session?.regularPaused);
        payload.regularPaused = fields.has('regularPaused');
        payload.courts = [...form.querySelectorAll('[name="court"]:checked')].map(input => Number(input.value));
      }
      if (action === 'tournamentSetTeams') {
        const resetPrepared = form.classList.contains('tournament-reset-prepared');
        if (resetPrepared && !confirm('Simpan tim baru dan lepas jadwal laga yang sudah disiapkan?')) return;
        payload.rosterRevision = Number(form.dataset.rosterRevision);
        payload.resetPrepared = resetPrepared;
      }
      if (action === 'tournamentUnprepare') {
        if (!confirm('Batalkan susunan laga dan kosongkan jadwal lapangannya? Laga tetap ada di bagan.')) return;
        payload.matchRevision = form.dataset.matchRevision;
      }
      if (action === 'tournamentSetTeams' || payload.teamMode === 'manual') {
        const assigned = [...form.querySelectorAll('[data-person-team]:enabled')];
        const size = payload.teamSize ?? Number(form.querySelector('[data-team-editor]').dataset.teamEditor);
        payload.teamAssignments = Array.from({ length: assigned.length / size }, (_, i) =>
          assigned.filter(control => control.value === String(i + 1)).map(control => control.dataset.personTeam));
      }
      if (action === 'tournamentSwapPlayers') {
        const picks = [...form.querySelectorAll('[name="swapPlayer"]')].map(select => select.selectedOptions[0]);
        if (picks[0].dataset.teamId === picks[1].dataset.teamId) {
          run(event.submitter, () => { throw new Error('Pilih dua pemain dari tim yang berbeda.'); });
          return;
        }
        payload.players = picks.map(option => ({ playerId: option.value, teamId: Number(option.dataset.teamId) }));
      }
      if (action === 'tournamentPairs' || action === 'tournamentTiebreak') payload.pairs = [fields.getAll('pair0'), fields.getAll('pair1')];
      if (action === 'tournamentAssign' || action === 'tournamentStart') payload.court = Number(fields.get('court'));
      if (action === 'tournamentForfeit') {
        const pick = form.querySelector('[name="forfeitTeam"]').selectedOptions[0];
        if (!pick?.value || !confirm(pick.textContent + ' menyerah? Tim lawan akan menang dan skor yang tersimpan tetap ada.')) return;
        payload.teamId = Number(pick.value);
        payload.matchRevision = form.dataset.matchRevision;
      }
      if (action === 'tournamentScore' || action === 'tournamentCorrectScore') {
        payload.score = [Number(fields.get('score0')), Number(fields.get('score1'))];
        const names = [...form.querySelectorAll('.score-fields label')].map(label => label.textContent);
        if (!confirm(names.map((name, i) => name + ' ' + payload.score[i]).join(' · ') + '\nSahkan skor ini?')) return;
      }
      run(event.submitter, () => update(payload));
    });
  }
}

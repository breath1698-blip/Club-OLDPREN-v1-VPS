import { api, root, layout, nav, memberNav, hero, esc, page, dateText, dateShort, tiers, tierBadge, tierCaption, empty, teams, matchStatus, badge, scoreText, bindForm, feedback, popup, run, clipboard, field, button, genderIcon, genderLabels } from './ui.js?v=18';
import { tournamentPage, bindTournament } from './tournament.js?v=32';

const endpoint = '/api/host';
const tabs = [['sesi', 'Sesi Selasa'], ['turnamen', 'Turnamen'], ['skor', 'Skor'], ['roster', 'Roster'], ['akun', 'Akun']];
const attendanceLabels = { absent: 'Belum datang', ready: 'Siap main', rest: 'Istirahat', left: 'Sudah pulang' };
const actionButton = (label, payload, style = 'button') =>
  button(label, 'type="button" data-action="' + esc(JSON.stringify(payload)) + '"', style);
const needsScore = match => ['finished', 'unscored'].includes(match.status) && !match.score && !match.scoreDeleted;
const sessionGames = session => session.playerGameCounts ?? {};

function tierField(player, initial) {
  const calibrating = player && player.calibration !== null && player.calibration < player.calibrationTarget;
  const selected = initial ? player?.initialTier : calibrating ? null : player?.tier;
  const options = tiers.slice().reverse().map(tier => '<option value="' + tier + '"' +
    (tier === selected ? ' selected' : '') + '>Tier ' + tier + '</option>').join('');
  const calibrate = '<option value="">' + (initial ? 'Kalibrasi otomatis' :
    'Lanjutkan kalibrasi (' + player.calibration + '/' + player.calibrationTarget + ')') + '</option>';
  return '<label>' + (initial ? 'Tier awal' : 'Tier saat ini') + '<select name="tier">' +
    (initial || !selected ? calibrate : '') + options + '</select></label>';
}

const activePlayerCourts = session => new Map([
  ...session.matches.filter(match => match.status === 'active').flatMap(match => match.teams.flat().map(player => [player.id, match.court])),
  ...(session.tournament?.matches ?? []).flatMap(match => match.legs.filter(leg => leg.status === 'active')
    .flatMap(leg => leg.teams.flat().map(id => [id, leg.court]))),
]);
const emptyCourts = session => session.activeCourts.filter(court =>
  !session.tournamentCourts.includes(court) &&
  !session.matches.some(match => match.court === court && ['active', 'queued'].includes(match.status)));
function queueBlockers(session, match, playing) {
  return match.teams.flat().flatMap(player => {
    if (playing.has(player.id)) return [player.display + ' masih main di Lapangan ' + playing.get(player.id)];
    if (session.scheduledTournamentPlayerIds?.includes(player.id)) return [player.display + ' terjadwal di turnamen'];
    return session.attendance[player.id]?.status === 'ready' ? [] : [player.display + ' belum siap'];
  });
}

export async function host() {
  let data;
  let attendanceOpen = !matchMedia('(max-width: 660px)').matches;
  let attendanceQuery = '';
  let attendanceFilter = 'all';
  let attendanceSessionId;
  const selectedAttendance = new Set();
  try { data = await api(endpoint); }
  catch (error) { if (error.status !== 401) throw error; }

  function statusOption(status) {
    return Object.entries(attendanceLabels).map(([value, caption]) =>
      '<option value="' + value + '"' + (value === status ? ' selected' : '') + '>' + caption + '</option>').join('');
  }

  function roster() {
    return '<section class="roster-page"><div class="roster-heading"><h1>Roster pemain</h1>' +
      button('Tambah pemain', 'type="button" id="open-add-player"', 'button solid') + '</div>' +
      '<div class="panel roster-panel"><div class="section-head"><h2>Daftar pemain</h2>' +
      badge(data.players.filter(player => !player.archived).length + ' aktif') + '</div>' +
      (data.players.length ? '<ul class="roster-list">' + data.players.map(player =>
        '<li><div><strong class="roster-name"><span>' + esc(player.display) + '</span>' + genderIcon(player.gender) +
        '</strong><small>' + (player.archived ? 'Diarsipkan' : tierCaption(player)) + '</small></div>' +
        tierBadge(player.tier) + button('Edit', 'type="button" data-edit="' + esc(player.id) + '"', 'button compact roster-edit') + '</li>').join('') +
        '</ul>' : empty('Tambahkan nama pemain untuk mulai mengisi roster.')) + '</div></section>';
  }

  function signups() {
    const names = data.players.filter(player => data.signup.playerIds.includes(player.id));
    return '<section class="panel"><div class="section-head"><div><h2>Daftar main</h2><p>' + esc(dateText(data.signup.date)) + ' · Saran ' + data.signup.courts + ' lapangan</p></div>' + badge(names.length + ' terdaftar') +
      '</div>' + (names.length ? '<ul class="host-list">' + names.map(player => '<li><strong>' + esc(player.display) + '</strong>' +
        actionButton('Keluarkan', { action: 'removeSignup', date: data.signup.date, playerId: player.id }, 'button compact') + '</li>').join('') +
        '</ul>' : empty('Belum ada yang mendaftar dari link grup.')) + '</section>';
  }

  function attendance(session) {
    const registered = new Set(session.registered);
    const groups = [[], []];
    for (const player of data.players) {
      if (player.archived) continue;
      if (registered.has(player.id)) groups[0].push(player);
      else if (session.attendance[player.id] && session.attendance[player.id].status !== 'absent') groups[1].push(player);
    }
    const played = sessionGames(session);
    const counts = { all: 0, absent: 0, ready: 0, rest: 0, left: 0 };
    for (const player of groups.flat()) {
      counts.all++;
      counts[session.attendance[player.id]?.status || 'absent']++;
    }
    const filters = ['all', 'absent', 'ready', 'rest'].map(key => button(
      (key === 'all' ? 'Semua' : attendanceLabels[key]) + ' (' + counts[key] + ')',
      'type="button" data-attendance-filter="' + key + '" aria-pressed="' + (attendanceFilter === key) + '"', 'button compact'
    )).join('');
    const rows = groups.map((players, index) => players.length ? '<div data-attendance-group>' +
      (index ? '<h3>Belum daftar</h3>' : '') + '<ul class="host-list">' + players.map(player => {
        const status = session.attendance[player.id]?.status || 'absent';
        return '<li data-attendance-name="' + esc(player.display) + '" data-attendance-status="' + status + '"><div class="attendance-person"><label class="attendance-check">' +
          '<input type="checkbox" data-attendance-select="' + esc(player.id) + '"><span class="sr">Pilih ' + esc(player.display) + '</span></label>' +
          '<div><strong>' + esc(player.display) + '</strong> <span class="muted">' + (played[player.id] ?? 0) + 'x main</span></div></div>' +
          tierBadge(player.tier) + '<label class="compact-label"><span class="sr">Kehadiran ' + esc(player.display) + '</span><select data-attendance="' + esc(player.id) +
          '"' + (status === 'ready' ? ' class="attendance-ready"' : '') + '>' + statusOption(status) + '</select></label></li>';
      }).join('') + '</ul></div>' : '').join('');
    return '<details class="panel" id="attendance-panel"' + (attendanceOpen ? ' open' : '') +
      '><summary>Kehadiran pemain <span class="muted">(' + session.present + ' hadir)</span></summary>' +
      (rows ? '<div class="attendance-filters actions" role="group" aria-label="Filter kehadiran">' + filters + '</div>' +
        field('search-attendance', 'Cari pemain', 'type="search" placeholder="Nama atau panggilan" value="' + esc(attendanceQuery) + '" autocomplete="off"') +
        '<label class="attendance-check"><input type="checkbox" id="select-visible-attendance">Pilih semua hasil</label>' +
        '<form id="bulk-attendance" class="attendance-bulk"><div><label for="bulk-attendance-status">Status pilihan</label>' +
        '<select id="bulk-attendance-status" name="status" required><option value="">Pilih status</option>' + statusOption() + '</select></div>' +
        '<button class="button solid" disabled>Terapkan (0)</button></form>' +
        '<p class="empty" id="no-attendance-results" hidden>Tidak ada pemain yang cocok.</p>' + rows : empty('Belum ada pemain yang daftar main untuk sesi ini.')) + '</details>';
  }

  function courtMatch(session, match, nicknames, queuePosition, startAllowed, blockers = []) {
    const common = { sessionId: session.id, matchId: match.id, revision: match.revision };
    const confirmed = match.confirmedReplacements ?? [];
    const held = confirmed.length > 0;
    const paused = queuePosition > 0 && session.regularPaused;
    const requests = paused ? [] : (match.replacementRequests ?? []).map(id => match.teams.flat().find(player => player.id === id)).filter(Boolean);
    return '<section class="match"><div class="section-head">' + badge(queuePosition ? 'Antrean ' + queuePosition : matchStatus[match.status]) +
      (paused ? badge('Dijeda') : blockers.length ? badge('Menunggu pemain') : '') + '</div>' + teams(match, { withTier: true, nicknames }) +
      (blockers.length ? '<p class="muted">' + esc(blockers.join(' · ')) + '</p>' : '') +
      requests.map(player => '<div class="actions"><span>' + esc(player.display) + ' minta pengganti</span>' +
        (confirmed.includes(player.id) ? badge('Dikonfirmasi host') :
          actionButton('Konfirmasi dan tahan laga', { ...common, action: 'confirmReplacement', playerId: player.id }, 'button compact')) +
        actionButton('Abaikan permintaan', { ...common, action: 'dismissReplacement', playerId: player.id }, 'button compact') + '</div>').join('') +
      '<div class="actions">' +
      (match.status === 'active' ? actionButton('Selesaikan laga', { ...common, action: 'finishMatch' }, 'button solid compact') :
        !paused && startAllowed && !blockers.length ? actionButton(held ? 'Tetap mulai tanpa pengganti' : queuePosition > 1 ? 'Mulai laga ini dulu' : 'Mulai laga',
          { ...common, action: 'startMatch', skipBlocked: queuePosition > 1, startWithReplacement: held }, 'button solid compact') : '') +
      (queuePosition && !paused ? button('Ganti pemain', 'type="button" data-edit-queue="' + esc(match.id) + '"', 'button compact') : '') +
      (queuePosition && !paused && match.confirmedReplacements && emptyCourts(session).length ? button('Pindah lapangan', 'type="button" data-move-queue="' + esc(match.id) + '"', 'button compact') : '') +
      actionButton('Batalkan', { ...common, action: 'cancelMatch', expectedStatus: match.status }, 'button compact') + '</div></section>';
  }

  function courts(session) {
    const played = sessionGames(session);
    const playing = activePlayerCourts(session);
    const occupied = new Set(session.matches.filter(match => match.status === 'active').map(match => match.court));
    const queued = session.matches.filter(match => match.status === 'queued');
    const courtOrder = session.activeCourts.filter(court => !session.tournamentCourts.includes(court) &&
      (!session.regularPaused || occupied.has(court) || queued.some(match => match.court === court)))
      .sort((a, b) => Number(occupied.has(b)) - Number(occupied.has(a)));
    const nicknames = new Map(data.players.map(player => [
      player.id, (player.nickname || player.name) + ' · ' + (played[player.id] ?? 0) + 'x main',
    ]));
    const pendingCount = data.sessions.reduce((count, item) => count + item.matches.filter(needsScore).length, 0);
    return '<section><div class="section-head"><h2>' + (session.tournamentCourts.length ? 'Lapangan fun game' : 'Lapangan') +
      ' (' + (session.regularPaused ? 0 : courtOrder.length) + ')</h2><div class="actions"><button type="button" class="button compact" id="manage-courts">Kelola Lapangan</button><a class="button compact" href="#skor">Skor belum diisi (' + pendingCount + ')</a></div></div>' +
      (session.tournamentCourts.length ? '<p class="muted"><a href="#turnamen">Lapangan turnamen · ' + session.tournamentCourts.join(', ') + '</a></p>' : '') +
      (session.regularPaused ? empty('Fun game dijeda untuk turnamen. Antrean tetap tersimpan.') : !courtOrder.length ? empty('Belum ada lapangan aktif.') : '') + '<div class="court-grid">' + courtOrder.map(court => {
        const active = session.matches.find(match => match.court === court && match.status === 'active');
        const queue = queued.filter(match => match.court === court);
        const blockers = queue.map(match => session.regularPaused ? [] : queueBlockers(session, match, playing));
        return '<article class="panel court"><h3>Lapangan ' + court + '</h3>' +
          (active ? courtMatch(session, active, nicknames, 0, false) : empty('Lapangan kosong.')) +
          (queue.length ? '<h4>Antrean (' + queue.length + '/2)</h4>' + queue.map((match, index) => courtMatch(session,
            match, nicknames, index + 1, !active && (index === 0 || blockers[0].length > 0 || queue[0].confirmedReplacements?.length > 0), blockers[index])).join('') : '') +
          (!session.regularPaused && queue.length < 2 ? button('Susun laga', 'type="button" data-court="' + court + '"', 'button full') : '') + '</article>';
      }).join('') + '</div></section>';
  }

  function moveQueue(session, match) {
    const blockers = queueBlockers(session, match, activePlayerCourts(session));
    const pending = match.confirmedReplacements?.length > 0;
    const dialog = popup('Pindah dari Lapangan ' + match.court, '<form class="stack" id="move-queue">' +
      '<label>Lapangan kosong<select name="court">' + emptyCourts(session).map(court =>
        '<option value="' + court + '">Lapangan ' + court + '</option>').join('') + '</select></label>' +
      (blockers.length ? '<p class="muted">' + esc(blockers.join(' · ')) + '</p>' :
        '<label class="attendance-check"><input type="checkbox" name="start">' +
          (pending ? 'Tetap mulai tanpa pengganti setelah pindah' : 'Langsung mulai setelah pindah') + '</label>') +
      '<button class="button solid">Pindah lapangan</button></form>');
    bindForm('move-queue', form => update({ action: 'moveQueuedMatch', sessionId: session.id, matchId: match.id,
      revision: match.revision, court: Number(form.get('court')), start: form.has('start'), startWithReplacement: pending && form.has('start') }, dialog), dialog);
  }

  function manageCourts(session) {
    const numbers = session.activeCourts;
    const available = Array.from({length:20}, (_,i) => i+1).filter(n => !numbers.includes(n));
    const rows = numbers.map(n => {
      const busyCourt = session.matches.some(m => m.court === n && ['active','queued'].includes(m.status));
      const reserved = session.tournamentCourts.includes(n) || (!session.regularPaused && session.tournamentCourts.length && session.courts - session.tournamentCourts.length === 1);
      return '<li><strong>Lapangan ' + n + '</strong>' + (reserved ? badge('Dialokasikan selama turnamen') : busyCourt ?
        badge('Ada laga aktif / antre') : button('Nonaktifkan', 'type="button" data-disable-court="' + n + '"', 'button compact')) + '</li>';
    }).join('');
    const dialog = popup('Kelola Lapangan', '<p>' + esc(dateText(session.date)) + ' · Perubahan hanya untuk sesi ini.</p>' +
      (rows ? '<ul class="host-list">' + rows + '</ul>' : empty('Belum ada lapangan aktif.')) +
      (available.length ? '<form class="stack" id="enable-court"><label>Nomor lapangan<select name="court">' + available.map(n => '<option value="' + n + '">Lapangan ' + n + '</option>').join('') + '</select></label><button class="button solid">Tambah / aktifkan lapangan</button></form>' : empty('Semua nomor lapangan sudah aktif.')));
    bindForm('enable-court', form => update({action:'activateCourt', sessionId:session.id, court:Number(form.get('court'))}, dialog), dialog);
    dialog.querySelectorAll('[data-disable-court]').forEach(control => control.addEventListener('click', () => {
      const court = Number(control.dataset.disableCourt);
      if (confirm(`Nonaktifkan Lapangan ${court} untuk sesi ini? Riwayat laga tetap tersimpan.`)) run(control, () => update({action:'deactivateCourt', sessionId:session.id, court}, dialog));
    }));
  }

  function sessionPage(session) {
    const dateField = sessionDateField(data.sessionDate);
    const title = session ? '<header class="panel page-brief"><div><h1>Sesi Selasa</h1><p class="muted">' + esc(dateText(session.date)) + '</p></div>' +
      '<div class="actions">' + (session.canReschedule ? button('Ubah tanggal', 'type="button" id="reschedule-session"', 'button compact') : '') +
      actionButton('Tutup sesi', { action: 'closeSession', sessionId: session.id }, 'button compact') + '</div></header>' : '';
    return (session ? '' : hero('Operasional', 'Selasa', '')) + '<div class="stack">' + title +
      '<div class="host-frame"><div class="stack">' +
      (session ? attendance(session) + courts(session) :
        '<form class="panel stack" id="open-session"><h2>Buka sesi</h2><div class="form-grid session-fields">' + dateField +
        field('courts', 'Jumlah lapangan', 'type="number" min="1" max="20" placeholder="Otomatis"') +
        '</div><p class="muted">Kalau jumlah lapangan kosong, saran dihitung dari daftar main untuk tanggal itu.</p><button class="button solid align-start">Buka sesi</button></form>') +
      '</div><aside class="stack"><section class="panel"><h2>Tautan anggota</h2><p>Untuk tierlist dan daftar main.</p><div class="actions">' +
      '<a class="button compact" href="' + esc(data.groupUrl) + '" target="_blank" rel="noopener noreferrer">Buka dashboard</a>' +
      button('Salin link', 'type="button" id="copy-group"', 'button compact') + '</div></section>' + signups() + '</aside></div></div>';
  }

  function sessionDateField(date) {
    return field('date', 'Tanggal sesi', 'type="date" min="' + esc(data.sessionMinDate) + '" value="' + esc(date) + '" required');
  }

  function rescheduleDialog(session) {
    const dialog = popup('Ubah tanggal sesi', '<form class="stack" id="change-session-date">' +
      sessionDateField(session.date >= data.sessionMinDate ? session.date : data.sessionDate) +
      '<p class="muted">Pilih hari Selasa. Daftar main tersimpan sesuai tanggal yang dipilih tiap anggota.</p>' +
      '<button class="button solid">Simpan tanggal</button></form>');
    bindForm('change-session-date', form => update({
      action: 'rescheduleSession', sessionId: session.id, date: form.get('date'),
    }, dialog), dialog);
  }

  function scores() {
    function card(session, match) {
      const common = { sessionId: session.id, matchId: match.id, revision: match.revision };
      const audit = match.audit.length ? '<details class="audit"><summary>Riwayat pengesahan</summary><ul class="history">' +
        match.audit.slice().reverse().map(row => '<li><time>' + esc(dateShort(row.at)) + '</time><span>' + esc(row.host) + ' · ' +
          (row.previous ? scoreText(row.previous) + ' → ' : '') + (row.score ? scoreText(row.score) : 'Skor dihapus') + '</span></li>').join('') + '</ul></details>' : '';
      return '<article class="match review"><div class="section-head"><div><h3>Lapangan ' + match.court + '</h3><p>' + esc(dateShort(session.date)) + '</p></div>' +
        badge(match.scoreDeleted ? 'Skor dihapus' : match.score ? 'Skor resmi' : matchStatus[match.status]) + '</div>' + teams(match) +
        (match.score ? '<p class="result">' + scoreText(match.score) + '</p>' : '') +
        '<div class="actions">' +
        button(match.score ? 'Koreksi skor' : 'Isi skor', 'type="button" data-score="' + esc(JSON.stringify(common)) + '"') +
        (match.score ? actionButton('Hapus skor', { ...common, action: 'deleteScore' }, 'button compact') : '') +
        actionButton('Hapus laga', { ...common, action: 'deleteMatch' }, 'button compact') + '</div>' + audit + '</article>';
    }
    const pending = data.sessions.flatMap(session => session.matches.filter(needsScore).reverse().map(match => card(session, match)));
    const history = data.sessions.map(session => {
      const matches = session.matches.filter(match => ['finished', 'unscored'].includes(match.status) && !needsScore(match));
      return matches.length ? '<details class="panel"><summary>' + esc(dateText(session.date)) + '</summary><div class="court-grid">' +
        matches.reverse().map(match => card(session, match)).join('') + '</div></details>' : '';
    }).join('');
    return hero('Kelola', 'Skor', '') + '<div class="stack"><section><h2>Skor belum diisi (' + pending.length + ')</h2>' +
      (pending.length ? '<div class="court-grid">' + pending.join('') + '</div>' : empty('Semua skor sudah dibereskan.')) +
      '</section>' + (history ? '<h2>Riwayat pengisian skor</h2>' + history : '') + '</div>';
  }

  let busy = false;
  async function update(payload, dialog) {
    if (busy) return;
    busy = true;
    try {
      data = await api(endpoint, payload);
      if (payload.action === 'bulkAttendance') selectedAttendance.clear();
      dialog?.close();
      render();
      if (payload.action === 'finishMatch') {
        const session = data.sessions.find(item => item.id === payload.sessionId);
        const match = session.matches.find(item => item.id === payload.matchId);
        const next = session.matches.some(item => item.court === match.court && item.status === 'active');
        feedback((next ? 'Laga berikutnya dimulai. ' : 'Laga selesai. ') + 'Skor bisa diisi belakangan.');
      } else {
        const captions = { deleteMatch: 'Laga telah dihapus.', deleteScore: 'Skor dihapus dari Riwayat dan statistik pemain.', score: 'Skor resmi disimpan.', addPlayer: 'Pemain ditambahkan.', editPlayer: 'Pemain diperbarui.', editQueuedMatch: 'Susunan antrean diperbarui.', removeSignup: 'Nama dikeluarkan dari daftar.', rescheduleSession: 'Tanggal sesi diperbarui.', moveQueuedMatch: payload.start ? 'Laga dipindah dan dimulai.' : 'Antrean dipindah.', confirmReplacement: 'Permintaan dikonfirmasi. Laga ditahan.', dismissReplacement: 'Permintaan diabaikan.' };
        if (payload.action === 'tournamentSetCourts') feedback('Pembagian lapangan disimpan.');
        if (payload.action === 'tournamentUnprepare') feedback('Susunan dibatalkan. Laga bisa disiapkan ulang.');
        if (payload.action === 'tournamentUnassign') feedback('Jadwal dibatalkan. Laga tetap ada di bagan.');
        if (payload.action === 'tournamentSwapPlayers') feedback('Pemain sudah ditukar.');
        if (payload.action === 'tournamentDeleteCancelled') feedback('Turnamen dibatalkan sudah dihapus dari riwayat.');
        if (captions[payload.action]) feedback(captions[payload.action]);
        if (payload.action === 'bulkAttendance') feedback('Status ' + payload.playerIds.length + ' pemain diperbarui.');
        if (payload.action === 'archivePlayer') feedback(payload.archived ? 'Pemain diarsipkan.' : 'Pemain diaktifkan kembali.');
      }
    } catch (error) {
      if (error.status === 401) { data = undefined; dialog?.close(); render(); }
      if (error.status === 409 && payload.action === 'createMatch') {
        data = await api(endpoint); dialog?.close(); render();
        throw new Error(error.message + ' Buka Susun laga lagi untuk saran terbaru.');
      }
      if (error.status === 409 && (payload.revision !== undefined || payload.tierRevision !== undefined || ['tournamentSetCourts', 'tournamentSetTeams', 'tournamentUnprepare'].includes(payload.action))) {
        data = await api(endpoint); dialog?.close(); render();
      }
      throw error;
    } finally { busy = false; }
  }

  function playerDialog(player) {
    const title = player ? 'Edit pemain' : 'Tambah pemain';
    const history = player?.tierAdjustments ?? [];
    const initialTier = !player || !player.games && !history.length;
    const canAdjustTier = !initialTier && Array.isArray(player?.tierAdjustments);
    const tierInput = initialTier || canAdjustTier ? tierField(player, initialTier) : '';
    const dialog = popup(title, '<form id="player-form" class="stack">' +
      field('name', 'Nama lengkap', 'maxlength="100" required value="' + esc(player?.name) + '"') +
      field('nickname', 'Nama panggilan (opsional)', 'maxlength="50" value="' + esc(player?.nickname) + '"') +
      '<label>Gender (opsional)<select name="gender"><option value="">Belum diisi</option>' +
      Object.entries(genderLabels).map(([value, label]) => '<option value="' + value + '"' +
        (value === player?.gender ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>' +
      tierInput +
      (canAdjustTier ? '<div id="tier-reason" hidden>' + field('tierReason', 'Alasan penyesuaian tier', 'maxlength="200" disabled') +
        '<p class="muted">Penyesuaian berlaku setelah laga yang sudah selesai.</p></div>' : '') +
      '<button class="button solid full">' + (player ? 'Simpan pemain' : title) + '</button></form>' +
      (history.length ? '<details><summary>Riwayat penyesuaian tier</summary><ul class="history">' +
        history.slice().reverse().map(entry => '<li><time>' + esc(dateShort(entry.at)) + '</time><span>' +
          esc(entry.tier + ' · ' + entry.host + ' · ' + entry.reason) + '</span></li>').join('') + '</ul></details>' : '') +
      (player ? button(player.archived ? 'Aktifkan kembali' : 'Arsipkan pemain', 'type="button" id="archive-player"', 'quiet roster-archive') : ''));
    const tierControl = dialog.querySelector('[name="tier"]');
    if (canAdjustTier) {
      const reason = dialog.querySelector('[name="tierReason"]');
      tierControl.addEventListener('change', () => {
        const changed = Boolean(tierControl.value) && (tierControl.value !== player.tier ||
          (player.calibration ?? Infinity) < player.calibrationTarget);
        reason.disabled = !changed;
        reason.required = changed;
        dialog.querySelector('#tier-reason').hidden = !changed;
      });
    }
    bindForm('player-form', form => {
      const changes = { action: player ? 'editPlayer' : 'addPlayer', playerId: player?.id };
      for (const field of ['name', 'nickname']) {
        if (!player || form.get(field) !== player[field]) changes[field] = form.get(field);
      }
      const gender = form.get('gender') || null;
      if (gender !== (player?.gender ?? null)) changes.gender = gender;
      const tier = form.get('tier') || null;
      if (initialTier && tier !== player?.initialTier) changes.initialTier = tier;
      if (form.has('tierReason')) Object.assign(changes, {
        tier, tierReason: form.get('tierReason'), tierRevision: history.length,
      });
      return update(changes, dialog);
    }, dialog);
    dialog.querySelector('#archive-player')?.addEventListener('click', event => run(event.currentTarget, () =>
      update({ action: 'archivePlayer', playerId: player.id, archived: !player.archived }, dialog)));
  }

  function compose(session, court, queuedMatch) {
    const current = queuedMatch?.teams.flat().map(player => player.id) ?? [];
    const taken = new Set(session.matches.filter(match => match !== queuedMatch && match.status === 'queued').flatMap(match => match.teams.flat().map(player => player.id)));
    const playing = activePlayerCourts(session);
    const choices = data.players.filter(player => !player.archived && !taken.has(player.id) &&
      (current.includes(player.id) || (session.attendance[player.id]?.status === 'ready' &&
        !session.scheduledTournamentPlayerIds?.includes(player.id))));
    if (choices.length < 4) {
      feedback('Butuh empat pemain siap yang belum terjadwal.', true);
      return;
    }
    const played = sessionGames(session);
    const select = index => '<select aria-label="Pemain ' + (index % 2 + 1) + ' Tim ' + (index < 2 ? 'A' : 'B') + '" name="p' + index +
      '" required></select>';
    const dialog = popup((queuedMatch ? 'Edit antrean' : 'Susun laga') + ' · Lapangan ' + court, '<form id="compose" class="stack"><p class="muted">' +
      (queuedMatch ? 'Ganti pemain yang belum siap. Posisi laga di antrean tetap sama.' : 'Pilihan manual tetap di slotnya. Pilih baris kosong untuk melepasnya. Klik lagi untuk melihat alternatif sebelum menyimpan.') + '</p>' +
      field('search', 'Cari pemain', 'type="search" placeholder="Cari nama atau panggilan" autocomplete="off"') +
      '<div class="compose-teams"><fieldset><legend>Tim A</legend>' + select(0) + select(1) + '</fieldset><fieldset><legend>Tim B</legend>' + select(2) + select(3) +
      '</fieldset></div>' + (queuedMatch ? '<button class="button solid">Simpan antrean</button>' :
        '<div class="compose-actions">' + button('Cari susunan seimbang', 'type="button" id="suggest"') +
        '<button class="button solid">Simpan laga</button></div>') + '</form>');
    const selectors = [...dialog.querySelectorAll('select')];
    const search = dialog.querySelector('[name="search"]');
    function refreshOptions() {
      const values = selectors.map(control => control.value);
      const query = search.value.trim().toLocaleLowerCase('id');
      selectors.forEach((control, index) => {
        const chosen = values[index];
        const available = choices.filter(player => player.id === chosen ||
          (!values.includes(player.id) && player.display.toLocaleLowerCase('id').includes(query)));
        control.innerHTML = '<option value="">' + (available.length ? 'Pilih pemain ' + (index % 2 + 1) : 'Tidak ada pemain cocok') + '</option>' +
          available.map(player => '<option value="' + esc(player.id) + '">' + esc(player.display) +
            ' · ' + player.tier + ' · ' + (played[player.id] ?? 0) + 'x main' +
            (playing.has(player.id) ? ' · Main di Lap. ' + playing.get(player.id) :
              session.scheduledTournamentPlayerIds?.includes(player.id) ? ' · Terjadwal di turnamen' :
                session.attendance[player.id]?.status !== 'ready' ? ' · Belum siap' :
                  session.eliminatedTournamentPlayerIds?.includes(player.id) ? ' · Gugur turnamen' : '') + '</option>').join('');
        control.value = chosen;
      });
    }
    search.addEventListener('input', refreshOptions);
    refreshOptions();
    current.forEach((playerId, index) => { selectors[index].value = playerId; });
    refreshOptions();
    bindForm('compose', form => update({
      ...(queuedMatch ? { action: 'editQueuedMatch', matchId: queuedMatch.id, revision: queuedMatch.revision } : { action: 'createMatch', court }),
      sessionId: session.id,
      teams: [[form.get('p0'), form.get('p1')], [form.get('p2'), form.get('p3')]],
    }, dialog), dialog);
    if (queuedMatch) {
      selectors.forEach(control => control.addEventListener('change', refreshOptions));
      return;
    }
    const pins = selectors.map(() => null);
    const indicator = document.createElement('small');
    indicator.setAttribute('role', 'status');
    dialog.querySelector('.compose-actions').before(indicator);
    let options = [], next = 0, generation = 0;
    selectors.forEach((control, index) => control.addEventListener('change', () => {
      pins[index] = control.value || null;
      options = []; next = 0; generation++; indicator.textContent = '';
      refreshOptions();
    }));
    dialog.querySelector('#suggest').addEventListener('click', event => run(event.currentTarget, async () => {
      if (!options.length) {
        const requested = generation;
        const suggestion = await api(endpoint + '/suggest', { sessionId: session.id, locked: pins, allowBusy: true });
        if (requested !== generation || !dialog.open) return;
        options = suggestion.alternatives;
      }
      const lineup = options[next].flat();
      if (lineup.some(id => !choices.some(player => player.id === id))) {
        data = await api(endpoint);
        dialog.close();
        render();
        throw new Error('Daftar pemain siap sudah berubah. Buka Susun laga lagi.');
      }
      search.value = '';
      for (const control of selectors) control.value = '';
      refreshOptions();
      lineup.forEach((playerId, index) => { selectors[index].value = playerId; });
      indicator.textContent = options.length === 1 ? 'Hanya satu susunan sesuai giliran, keseimbangan, dan pilihan manual.' : `Pilihan ${next + 1} dari ${options.length}`;
      next = (next + 1) % options.length;
      refreshOptions();
    }));
  }

  function manualScore(common) {
    const match = data.sessions.find(session => session.id === common.sessionId).matches.find(item => item.id === common.matchId);
    const value = index => 'required type="number" inputmode="numeric" min="0" step="1" value="' + (match.score?.[index] ?? '') + '"';
    const dialog = popup(match.score ? 'Koreksi skor resmi' : 'Isi skor resmi', teams(match) + '<form id="manual-score" class="stack">' +
      '<div class="score-fields">' + field('a', 'Skor Tim A', value(0)) + field('b', 'Skor Tim B', value(1)) +
      '</div><button class="button solid">Sahkan skor</button></form>');
    bindForm('manual-score', form => update({ ...common, action: 'score', score: [Number(form.get('a')), Number(form.get('b'))] }, dialog), dialog);
  }

  function accountPage() {
    return '<div class="narrow">' + hero('Akun', 'Host', '') +
      '<form id="credentials" class="panel stack account-form"><h2>Ubah akun</h2>' +
      field('username', 'Username', 'required minlength="2" maxlength="40" autocomplete="username" autocapitalize="none" spellcheck="false" value="' + esc(data.host) + '"') +
      field('currentPassword', 'Password saat ini', 'required maxlength="256" type="password" autocomplete="current-password"') +
      '<div class="form-grid">' +
      field('password', 'Password baru', 'minlength="14" maxlength="256" type="password" autocomplete="new-password"') +
      field('confirmation', 'Ulangi password baru', 'minlength="14" maxlength="256" type="password" autocomplete="new-password"') +
      '</div><p class="muted">Isi minimal 14 karakter untuk password baru. Kosongkan kedua kolom kalau hanya mengubah username.</p>' +
      '<button class="button solid align-start">Simpan perubahan</button></form></div>';
  }

  function render() {
    if (!data) {
      layout('<div class="narrow">' + hero('Masuk', 'Host', '') +
        '<form id="login" class="panel stack">' + field('username', 'Username', 'required maxlength="40" autocomplete="username"') +
        field('password', 'Password', 'required maxlength="256" type="password" autocomplete="current-password"') +
        '<button class="button solid">Masuk</button></form></div>', memberNav('host', true), '/');
      bindForm('login', async form => {
        await api(endpoint + '/login', { username: form.get('username'), password: form.get('password') });
        data = await api(endpoint);
        render();
      });
      return;
    }
    const selected = tabs.some(([id]) => id === page()) ? page() : 'sesi';
    const session = data.sessions.find(item => !item.closed);
    if (attendanceSessionId !== session?.id) {
      attendanceSessionId = session?.id;
      attendanceQuery = '';
      attendanceFilter = 'all';
      selectedAttendance.clear();
    }
    const openManagement = root.querySelector('[data-tournament-management][open]')?.dataset.tournamentManagement;
    const content = selected === 'turnamen' ? tournamentPage(data.sessions, data.players, true) :
      selected === 'akun' ? accountPage() : selected === 'roster' ? roster() : selected === 'skor' ? scores() : sessionPage(session);
    layout(content, '<div class="host-nav">' + nav([...tabs, ['tierlist', 'Tierlist', '/?tab=tierlist']], selected) +
      '</div>', '/host', button('Keluar', 'type="button" id="logout"', 'button compact'));
    if (selected === 'turnamen') {
      const management = root.querySelector('[data-tournament-management]');
      if (management && management.dataset.tournamentManagement === openManagement) management.open = true;
      bindTournament(update, data.sessions);
    }
    root.querySelector('#attendance-panel')?.addEventListener('toggle', event => { attendanceOpen = event.currentTarget.open; });
    const attendanceSearch = root.querySelector('[name="search-attendance"]');
    if (attendanceSearch) {
      const rows = [...root.querySelectorAll('[data-attendance-name]')];
      const noResults = root.querySelector('#no-attendance-results');
      const checks = rows.map(row => row.querySelector('[data-attendance-select]'));
      const selectVisible = root.querySelector('#select-visible-attendance');
      const apply = root.querySelector('#bulk-attendance button');
      const knownIds = new Set(checks.map(check => check.dataset.attendanceSelect));
      for (const id of selectedAttendance) {
        if (!knownIds.has(id)) selectedAttendance.delete(id);
      }
      const visibleChecks = () => checks.filter((_, index) => !rows[index].hidden);
      function syncChecks() {
        for (const check of checks) check.checked = selectedAttendance.has(check.dataset.attendanceSelect);
        const visible = visibleChecks();
        const checked = visible.filter(check => check.checked).length;
        selectVisible.checked = visible.length > 0 && checked === visible.length;
        selectVisible.indeterminate = checked > 0 && checked < visible.length;
        selectVisible.disabled = visible.length === 0;
        apply.disabled = selectedAttendance.size === 0;
        apply.textContent = 'Terapkan (' + selectedAttendance.size + ')';
      }
      function selectCheck(check, checked) {
        const id = check.dataset.attendanceSelect;
        if (checked) selectedAttendance.add(id);
        else selectedAttendance.delete(id);
      }
      const filterAttendance = () => {
        attendanceQuery = attendanceSearch.value;
        const query = attendanceQuery.trim().toLocaleLowerCase('id');
        for (const row of rows) {
          row.hidden = (attendanceFilter !== 'all' && attendanceFilter !== row.dataset.attendanceStatus) ||
            !row.dataset.attendanceName.toLocaleLowerCase('id').includes(query);
        }
        for (const [index, check] of checks.entries()) {
          if (attendanceFilter !== 'all' && attendanceFilter !== rows[index].dataset.attendanceStatus) {
            selectedAttendance.delete(check.dataset.attendanceSelect);
          }
        }
        for (const group of root.querySelectorAll('[data-attendance-group]')) group.hidden = !group.querySelector('[data-attendance-name]:not([hidden])');
        noResults.hidden = rows.some(row => !row.hidden);
        syncChecks();
      };
      for (const check of checks) check.addEventListener('change', () => {
        selectCheck(check, check.checked);
        syncChecks();
      });
      selectVisible.addEventListener('change', () => {
        for (const check of visibleChecks()) selectCheck(check, selectVisible.checked);
        syncChecks();
      });
      attendanceSearch.addEventListener('input', filterAttendance);
      const filters = root.querySelectorAll('[data-attendance-filter]');
      for (const control of filters) control.addEventListener('click', () => {
        attendanceFilter = control.dataset.attendanceFilter;
        for (const item of filters) item.setAttribute('aria-pressed', item === control);
        filterAttendance();
      });
      filterAttendance();
    }
    bindForm('bulk-attendance', form => update({
      action: 'bulkAttendance', sessionId: session.id, playerIds: [...selectedAttendance], status: form.get('status'),
    }));
    clipboard('copy-group', data.groupUrl);
    root.querySelector('#logout').addEventListener('click', event => run(event.currentTarget, async () => {
      await api(endpoint + '/logout', {});
      data = undefined;
      render();
    }));
    root.querySelector('#open-add-player')?.addEventListener('click', () => playerDialog());
    bindForm('credentials', async form => {
      const password = form.get('password');
      if (password !== form.get('confirmation')) throw new Error('Ulangi password baru dengan benar.');
      await api(endpoint + '/credentials', {
        username: form.get('username').trim(),
        currentPassword: form.get('currentPassword'),
        password: password || undefined,
      });
      data = undefined;
      render();
      feedback('Akun sudah diubah. Masuk lagi dengan akun baru.');
    });
    bindForm('open-session', form => {
      const courts = form.get('courts');
      return update({ action: 'openSession', date: form.get('date'), courts: courts ? Number(courts) : undefined });
    });
    root.querySelector('#manage-courts')?.addEventListener('click', () => manageCourts(session));
    root.querySelector('#reschedule-session')?.addEventListener('click', () => rescheduleDialog(session));
    root.querySelectorAll('[data-action]').forEach(control => control.addEventListener('click', () => {
      const payload = JSON.parse(control.dataset.action);
      const questions = { closeSession: 'Tutup sesi ini? Antrean yang belum dimainkan akan dibatalkan.', cancelMatch: 'Batalkan pertandingan ini?' };
      if (payload.action === 'deleteScore' || payload.action === 'deleteMatch') {
        const chosen = data.sessions.find(s => s.id === payload.sessionId);
        const match = chosen?.matches.find(m => m.id === payload.matchId);
        if (!match || (payload.action === 'deleteScore' && !match.score)) return;
        const fixture = `${dateText(chosen.date)} · Lapangan ${match.court}\n${match.teams.map(team => team.map(p => p.display).join(' & ')).join(' vs ')}`;
        questions.deleteScore = `Hapus skor ${scoreText(match.score)}?\n${fixture}\nLaga ini tidak akan tampil di Riwayat anggota dan skornya tidak lagi dihitung dalam tierlist.`;
        questions.deleteMatch = `Hapus laga ini secara permanen?\n${fixture}\nSkor: ${scoreText(match.score)}\nLaga, skor, dan semua laporannya akan dihapus. Tindakan ini tidak dapat dibatalkan.`;
      }
      if (questions[payload.action] && !confirm(questions[payload.action])) return;
      run(control, () => update(payload));
    }));
    root.querySelectorAll('[data-attendance]').forEach(control => control.addEventListener('change', () => run(control, async () => {
      try { await update({ action: 'attendance', sessionId: session.id, playerId: control.dataset.attendance, status: control.value }); }
      finally { if (control.isConnected) render(); }
    })));
    root.querySelectorAll('[data-edit]').forEach(control => control.addEventListener('click', () =>
      playerDialog(data.players.find(player => player.id === control.dataset.edit))));
    root.querySelectorAll('[data-court]').forEach(control => control.addEventListener('click', () => compose(session, Number(control.dataset.court))));
    root.querySelectorAll('[data-edit-queue]').forEach(control => control.addEventListener('click', () => {
      const match = session.matches.find(item => item.id === control.dataset.editQueue);
      compose(session, match.court, match);
    }));
    root.querySelectorAll('[data-move-queue]').forEach(control => control.addEventListener('click', () =>
      moveQueue(session, session.matches.find(match => match.id === control.dataset.moveQueue))));
    root.querySelectorAll('[data-score]').forEach(control => control.addEventListener('click', () => manualScore(JSON.parse(control.dataset.score))));
  }

  render();
  addEventListener('hashchange', render);
  setInterval(async () => {
    if (!data || document.hidden || busy || !['sesi', 'skor', 'turnamen', ''].includes(page()) || document.querySelector('dialog') || root.querySelector('form :focus, #attendance-panel :focus')) return;
    try {
      const updated = await api(endpoint);
      if (!busy && JSON.stringify(updated) !== JSON.stringify(data) && !document.querySelector('dialog') && !root.querySelector('form :focus, #attendance-panel :focus')) {
        data = updated;
        render();
      }
    } catch (error) {
      if (error.status === 401 && !busy) { data = undefined; render(); }
    }
  }, 8000);
}

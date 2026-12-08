import { api, root, layout, memberNav, hero, esc, page, dateText, dateShort, tiers, tierBadge, tierCaption, empty, teams, matchStatus, badge, scoreText, bindForm, feedback, popup, winRateText } from './ui.js?v=18';
import { tournamentPage, bindTournament } from './tournament.js?v=32';

const monthLabel = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
const winRate = player => player.games ? winRateText(player) : '<span aria-label="Belum ada hasil resmi">–</span>';

export async function member(path) {
  const endpoint = '/api/club/' + path.split('/')[2];
  let data = await api(endpoint);
  let selectedTier = 'all';
  let tierQuery = '';
  const tournamentSearch = { id: null, query: '', composing: false };
  let dismissSignup;
  let signupPending = false;
  let signupDraft;
  // Dismiss after activation so collapsing in-flow results cannot move the click target.
  document.addEventListener('click', event => dismissSignup?.(event.target));

  function signup(choices) {
    const listed = data.players.filter(player => data.signup.playerIds.includes(player.id)).sort((a, b) => a.display.localeCompare(b.display, 'id'));
    return '<section class="panel signup-panel"><div class="section-head"><div><h2>Daftar main</h2><p>Saran ' + data.signup.courts + ' lapangan</p></div>' + badge(listed.length + ' terdaftar') + '</div>' +
      (choices.length ? '<form class="signup-form" id="signup"><label>Nama lo<input type="search" name="nama" ' +
        'placeholder="Ketik nama atau panggilan" autocomplete="off" maxlength="160"></label>' +
        '<div class="signup-results"><p id="signup-search-status" class="muted" role="status"></p>' +
        '<button type="button" class="button compact signup-tab-results" aria-pressed="false" hidden>Pilih dengan Tab</button>' +
        '<ul class="signup-matches" aria-label="Hasil pencarian nama" tabindex="-1" hidden></ul></div>' +
        '<button type="submit" class="button solid" aria-describedby="signup-search-status" disabled>Daftar main</button></form>' :
        empty(data.players.length ? 'Semua nama di roster sudah terdaftar.' : 'Host belum mengisi roster pemain.')) +
      (listed.length ? '<ul class="name-list">' + listed.map(player => '<li>' + esc(player.display) + '</li>').join('') + '</ul>' : '<p class="muted">Belum ada yang daftar.</p>') +
      '</section>';
  }

  function bindSignup(choices, date) {
    const form = root.querySelector('#signup');
    dismissSignup = undefined;
    if (!form) return;
    const search = form.elements.nama;
    const submit = form.querySelector('button[type="submit"]');
    const results = form.querySelector('.signup-matches');
    const status = form.querySelector('#signup-search-status');
    const tabResults = form.querySelector('.signup-tab-results');
    function setTabMode(enabled) {
      tabResults.setAttribute('aria-pressed', String(enabled));
      results.querySelectorAll('button').forEach(button => { button.tabIndex = enabled ? 0 : -1; });
    }
    function closeMatches() {
      setTabMode(false);
      tabResults.hidden = results.hidden = true;
      status.textContent = '';
    }
    tabResults.addEventListener('click', () => setTabMode(tabResults.getAttribute('aria-pressed') !== 'true'));
    dismissSignup = target => {
      if (!selectedId && !form.contains(target)) closeMatches();
    };
    // Fold final sigma too: lowercasing names and queries separately is contextual.
    const searchKey = value => value.normalize('NFC').trim().toLocaleLowerCase('id').replaceAll('ς', 'σ').replace(/\s+/g, ' ');
    const names = choices.map(player => ({ player, key: searchKey(player.display) }));
    let selectedId;
    if (signupDraft?.date !== date) signupDraft = { date, query: '' };
    search.value = signupDraft.query;
    const restored = choices.find(player => player.id === signupDraft.selectedId);
    if (restored) selectPlayer(restored);
    else if (signupDraft.selectedId) {
      search.value = '';
      signupDraft = { date, query: '' };
    }

    function showMatches() {
      const query = searchKey(search.value);
      const matches = names.filter(({ key }) => key.includes(query));
      results.innerHTML = matches.map(({ player }) => '<li><button type="button" tabindex="-1" data-signup-player="' +
        esc(player.id) + '">' + esc(player.display) + '</button></li>').join('');
      results.hidden = tabResults.hidden = matches.length === 0;
      setTabMode(tabResults.getAttribute('aria-pressed') === 'true');
      status.textContent = matches.length ? matches.length + (query ? ' nama cocok.' : ' nama tersedia.') +
        ' Gunakan tombol panah atau aktifkan Pilih dengan Tab.' : 'Nama tidak ditemukan.';
    }

    function browseRoster() {
      if (!selectedId && results.hidden) showMatches();
    }
    search.addEventListener('focus', browseRoster);
    search.addEventListener('click', browseRoster);
    search.addEventListener('input', () => {
      selectedId = undefined;
      signupDraft = { date, query: search.value };
      submit.disabled = true;
      showMatches();
    });
    const composing = event => event.isComposing || event.keyCode === 229;
    form.addEventListener('keydown', event => {
      if (composing(event)) return;
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
      if (event.key === 'Escape' && !selectedId && status.textContent) {
        event.preventDefault();
        search.focus({ preventScroll: true });
        closeMatches();
      }
    }, { capture: true });
    form.addEventListener('keydown', event => {
      if (event.defaultPrevented || composing(event) || selectedId ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !['ArrowDown', 'ArrowUp'].includes(event.key) ||
          (event.target !== search && !results.contains(event.target))) return;
      if (results.hidden) showMatches();
      if (results.hidden) return;
      event.preventDefault();
      const buttons = Array.from(results.querySelectorAll('button'));
      const current = buttons.indexOf(event.target);
      const next = event.key === 'ArrowDown' ? Math.min(current + 1, buttons.length - 1)
        : current < 0 ? buttons.length - 1 : current - 1;
      (buttons[next] ?? search).focus();
    });
    search.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.key !== 'Enter' || composing(event) || selectedId) return;
      if (results.hidden) {
        event.preventDefault();
        showMatches();
      } else if (searchKey(search.value) && results.childElementCount === 1) {
        event.preventDefault();
        results.querySelector('button').click();
      }
    });
    results.addEventListener('click', event => {
      const id = event.target.closest('button')?.dataset.signupPlayer;
      const player = choices.find(item => item.id === id);
      if (player) selectPlayer(player, true);
    });
    function selectPlayer(player, focus = false) {
      search.value = player.display;
      selectedId = player.id;
      signupDraft = { date, query: player.display, selectedId };
      submit.disabled = false;
      closeMatches();
      status.textContent = 'Nama dipilih: ' + player.display;
      if (focus) submit.focus();
    }
    bindForm('signup', async () => {
      if (!selectedId || signupPending) return;
      signupPending = true;
      search.readOnly = true;
      try {
        data = await api(endpoint + '/signup', { date, playerId: selectedId });
      } catch (error) {
        if (error.status === 409) {
          data = await api(endpoint);
          render();
        }
        throw error;
      } finally {
        signupPending = false;
        search.readOnly = false;
      }
      signupDraft = undefined;
      render();
      feedback('Nama sudah masuk daftar main.');
    });
  }

  function sessionSummary() {
    const session = data.sessions.find(item => item.date === data.signup.date && !item.closed);
    const live = data.sessions.find(item => !item.closed && item.date !== data.signup.date);
    return '<aside class="panel side-card"><h2>Sesi Selasa</h2><div class="accent-line"></div><dl>' +
      '<div><dt>Daftar main untuk</dt><dd>' + esc(dateText(data.signup.date)) + '</dd></div>' +
      '<div><dt>' + (session ? 'Lapangan sesi' : 'Saran lapangan') + '</dt><dd>' + (session?.courts ?? data.signup.courts) + ' lapangan</dd></div>' +
      (live ? '<div><dt>Lapangan sesi berjalan</dt><dd>' + live.courts + ' lapangan</dd></div>' : '') +
      '<div><dt>Pemain terdaftar</dt><dd>' + data.signup.playerIds.length + ' pemain</dd></div></dl>' +
      '<a class="button solid full" href="#sesi">Lihat Sesi Selasa <span aria-hidden="true">→</span></a></aside>';
  }

  function standings() {
    const pending = data.players.some(player => player.tier === '?');
    const filters = pending ? [...tiers, '?'] : tiers;
    if (selectedTier === '?' && !pending) selectedTier = 'all';
    const all = selectedTier === 'all';
    const buttons = ['all', ...filters].map(tier =>
      '<button type="button" data-tier="' + tier + '" aria-pressed="' + (selectedTier === tier) + '">' + (tier === 'all' ? 'Semua' : tier) + '</button>').join('');
    const groups = (all ? filters : [selectedTier]).map(tier => {
      const players = data.players.filter(player => player.tier === tier);
      if (!players.length) return '';
      const heading = all ? '<tr class="tier-group"><th scope="rowgroup" colspan="6">' + (tier === '?' ? 'Sedang kalibrasi' : 'Tier ' + tier) + '</th></tr>' : '';
      const rows = players.map(player => {
        const record = player.wins + '–' + player.losses;
        const rate = winRate(player);
        const calibrating = player.calibration !== null && player.calibration < (player.calibrationTarget ?? 5);
        const calibration = calibrating ? tierCaption(player) : '';
        return '<tr data-rank-name="' + esc(player.display) + '"><td>' + (player.rank ?? '–') + '</td><th scope="row"><button class="player-link" data-player="' + esc(player.id) + '">' + esc(player.display) +
          '</button><div class="mobile rank-details"><span>M–K ' + record + '</span><span>Win Rate ' + rate + '</span>' +
          (calibrating ? '<small>' + calibration + '</small>' : '') + '</div>' +
          '</th><td>' + tierBadge(player.tier) + '</td><td class="desktop">' + (calibration || '–') +
          '</td><td class="desktop numeric">' + record + '</td><td class="desktop numeric">' + rate + '</td></tr>';
      }).join('');
      return '<tbody>' + heading + rows + '</tbody>';
    }).join('');
    const caption = all ? 'Peringkat semua tier' : 'Peringkat Tier ' + selectedTier;
    return hero('Tierlist', 'Klub', '', true) +
      '<div class="board"><section aria-label="Peringkat pemain">' +
      '<label class="tier-search">Cari pemain<input type="search" id="tier-search" placeholder="Nama atau panggilan" value="' +
      esc(tierQuery) + '" autocomplete="off"></label><div class="tier-tabs' + (pending ? ' has-pending' : '') + '" role="group" aria-label="Pilih tier">' + buttons +
      '</div><div class="ranking"><table><caption class="sr">' + caption + '</caption><thead><tr><th scope="col">#</th><th scope="col">Pemain</th><th scope="col">Tier</th><th scope="col" class="desktop">Kalibrasi</th><th scope="col" class="desktop">M–K</th><th scope="col" class="desktop">Win Rate</th></tr></thead>' +
      (groups || '<tbody><tr><td colspan="6">' + empty(all ? 'Belum ada pemain.' : 'Belum ada pemain di Tier ' + selectedTier + '.') + '</td></tr></tbody>') +
      '</table></div><p class="empty" id="tier-search-empty" role="status" hidden>Nama tidak ditemukan di pilihan tier ini.</p></section>' + sessionSummary() + '</div>';
  }

  function memberMatch(match, nicknames, queuePosition) {
    return '<article class="match"><div class="section-head">' + badge(queuePosition ? 'Antrean ' + queuePosition : match.score ? 'Skor resmi' : matchStatus[match.status]) +
      (match.score ? '<strong class="result">' + scoreText(match.score) + '</strong>' : '') + '</div>' + teams(match, { nicknames }) +
      (queuePosition ? '<button type="button" class="button compact" data-request-replacement="' + esc(match.id) + '">Minta pengganti</button>' : '') + '</article>';
  }

  function courts(session) {
    const nicknames = new Map(data.players.map(player => [player.id, player.nickname]));
    const regular = session.activeCourts.filter(court => session.regularPaused ?
      session.matches.some(match => match.court === court && match.status === 'active') : !session.tournamentCourts.includes(court));
    return '<section class="member-courts"><div class="section-head"><div><h2>' +
      (session.tournamentCourts.length ? 'Lapangan fun game' : 'Lapangan') + '</h2><p>' + esc(dateText(session.date)) + '</p></div>' +
      badge((session.regularPaused ? 'Dijeda' : regular.length + ' lapangan') + ' · ' + session.present + ' hadir') + '</div>' +
      (session.tournamentCourts.length ? '<p class="muted"><a href="#turnamen">Lapangan turnamen · ' + session.tournamentCourts.join(', ') + '</a></p>' : '') +
      (session.regularPaused ? empty('Fun game dijeda untuk turnamen.') : '') + '<div class="court-grid">' + regular.map(court => {
        const matches = session.matches.filter(match => match.court === court && (match.status === 'active' || (!session.regularPaused && match.status === 'queued')));
        let queuePosition = 0;
        return '<article class="panel member-court"><h3>Lapangan ' + court + '</h3>' + (matches.length ? matches.sort((a, b) => a.status.localeCompare(b.status)).map(match => memberMatch(match, nicknames, match.status === 'queued' ? ++queuePosition : 0)).join('') : empty('Belum ada pertandingan.')) + '</article>';
      }).join('') + '</div></section>';
  }

  function replacementDialog(session, match) {
    const dialog = popup('Minta pengganti · Lapangan ' + match.court, '<form class="stack" id="request-replacement">' +
      '<label>Nama lo<select name="playerId" required><option value="">Pilih nama</option>' +
      match.teams.flat().map(player => '<option value="' + esc(player.id) + '">' + esc(player.display) + '</option>').join('') +
      '</select></label><p class="muted">Host akan cek permintaan dan pilih pengganti.</p>' +
      '<button class="button solid">Kirim ke host</button></form>');
    bindForm('request-replacement', async form => {
      try {
        await api(endpoint + '/replacement', { sessionId: session.id, date: session.date, matchId: match.id, playerId: form.get('playerId') });
      } catch (error) {
        if (error.status !== 409) throw error;
        data = await api(endpoint);
        dialog.close();
        render();
        feedback(error.message, true);
        return;
      }
      dialog.close();
      feedback('Permintaan dikirim ke host.');
    }, dialog);
  }

  function history() {
    const recorded = data.sessions.filter(session => session.matches.some(match => ['finished', 'unscored'].includes(match.status)));
    return hero('Riwayat', 'Selasa', '') +
      (recorded.length ? '<div class="stack">' + recorded.map((session, index) => '<details class="panel"' + (index ? '' : ' open') + '><summary>' + esc(dateText(session.date)) +
        '</summary><div class="court-grid">' + session.matches.filter(match => ['finished', 'unscored'].includes(match.status)).slice().reverse().map(match =>
          '<div><h3>Lapangan ' + match.court + '</h3>' + memberMatch(match) + '</div>').join('') + '</div></details>').join('') + '</div>' :
        '<section class="panel">' + empty('Belum ada pertandingan yang tercatat.') + '</section>');
  }

  function playerMatchHistory(playerId) {
    const sessions = data.sessions.map(session => ({
      date: session.date,
      matches: [...session.matches, ...(session.tournamentResults ?? [])].flatMap(match => {
        if (!match.score) return [];
        const side = match.teams.findIndex(team => team.some(player => player.id === playerId));
        return side < 0 ? [] : [{ match, side }];
      }).sort((a, b) => b.match.finishedAt.localeCompare(a.match.finishedAt)),
    })).filter(session => session.matches.length).sort((a, b) => b.date.localeCompare(a.date));

    if (!sessions.length) return empty('Belum ada pertandingan dengan skor resmi.');

    return '<div class="stack">' + sessions.map(({ date, matches }, index) =>
      '<details class="profile-session"' + (index === 0 ? ' open' : '') + '><summary>' + esc(dateText(date)) + '</summary>' +
      matches.map(({ match, side }) => {
        const score = [match.score[side], match.score[1 - side]];
        const partners = match.teams[side].filter(player => player.id !== playerId).map(player => player.display).join(', ');
        const opponents = match.teams[1 - side].map(player => player.display).join(', ');
        return '<article class="match"><div class="actions">' + badge(score[0] > score[1] ? 'Menang' : 'Kalah') +
          '<strong class="result">' + scoreText(score) + '</strong><span>Lapangan ' + match.court + '</span>' +
          (match.tournament ? badge('Turnamen') : '') + '</div>' +
          '<p>Partner: ' + esc(partners) + '</p><p>Lawan: ' + esc(opponents) + '</p></article>';
      }).join('') + '</details>'
    ).join('') + '</div>';
  }

  function profile(playerId) {
    const player = data.players.find(item => item.id === playerId);
    if (!player) return;
    const history = player.history.length ? '<ul class="history">' + player.history.slice().reverse().map(row =>
      '<li><time>' + esc(dateShort(row.date)) + '</time><div>' + tierBadge(row.from) + ' → ' + tierBadge(row.to) + '</div></li>').join('') + '</ul>' :
      empty('Belum ada perubahan tier.');
    popup(player.display, '<div class="profile-tier">' + tierBadge(player.tier) + ' ' + tierCaption(player) + '</div><dl class="stat-row">' +
      '<div><dt>Main</dt><dd>' + player.games + '</dd></div><div><dt>Menang</dt><dd>' + player.wins + '</dd></div><div><dt>Kalah</dt><dd>' + player.losses +
      '</dd></div><div><dt>Win Rate</dt><dd>' + winRate(player) + '</dd></div></dl><h3>Perubahan tier</h3>' + history +
      '<section class="profile-matches"><h3>Riwayat pertandingan</h3>' + playerMatchHistory(playerId) + '</section>');
  }

  function render() {
    const tab = ['sesi', 'riwayat', 'mvp', 'turnamen'].includes(page()) ? page() : 'tierlist';
    const current = data.sessions.find(item => !item.closed);
    const choices = tab === 'sesi' ? data.players.filter(player => !data.signup.playerIds.includes(player.id))
      .sort((a, b) => a.display.localeCompare(b.display, 'id')) : [];
    const body = tab === 'sesi' ? hero('Sesi', 'Selasa', 'Pendaftaran untuk ' + dateText(data.signup.date) + ' (WIB)') + '<div class="stack">' + signup(choices) +
      (current ? courts(current) : '<section class="panel"><h2>Lapangan</h2>' + empty('Host belum membuka sesi.') + '</section>') + '</div>' :
      tab === 'turnamen' ? tournamentPage(data.sessions, data.players) :
        tab === 'riwayat' ? history() : tab === 'mvp' ? monthlyMvp() : standings();
    const focused = document.activeElement;
    const keepSearchFocus = focused?.id === 'tournament-search' && tournamentSearch.id === current?.tournament?.id;
    const selection = keepSearchFocus ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
    layout('<div class="member-' + tab + '">' + body + '</div>', memberNav(tab), path);
    if (tab === 'turnamen') {
      bindTournament(undefined, data.sessions, tournamentSearch, data.players);
      const search = root.querySelector('#tournament-search');
      if (search && selection) {
        search.focus({ preventScroll: true });
        search.setSelectionRange(...selection);
      }
    }
    const search = root.querySelector('#tier-search');
    if (search) {
      const groups = [...root.querySelectorAll('.ranking tbody')];
      const emptyResults = root.querySelector('#tier-search-empty');
      function filterRanks() {
        tierQuery = search.value;
        const query = tierQuery.trim().toLocaleLowerCase('id');
        for (const group of groups) {
          const rows = [...group.querySelectorAll('[data-rank-name]')];
          rows.forEach(row => { row.hidden = !row.dataset.rankName.toLocaleLowerCase('id').includes(query); });
          group.hidden = Boolean(query) && !rows.some(row => !row.hidden);
        }
        emptyResults.hidden = !query || groups.some(group => !group.hidden);
      }
      search.addEventListener('input', filterRanks);
      filterRanks();
    }
    root.querySelectorAll('[data-tier]').forEach(control => control.addEventListener('click', () => {
      selectedTier = control.dataset.tier;
      render();
      root.querySelector('[data-tier="' + selectedTier + '"]')?.focus();
    }));
    root.querySelectorAll('[data-player]').forEach(control => control.addEventListener('click', () => profile(control.dataset.player)));
    root.querySelectorAll('[data-request-replacement]').forEach(control => control.addEventListener('click', () =>
      replacementDialog(current, current.matches.find(match => match.id === control.dataset.requestReplacement))));
    bindSignup(choices, data.signup.date);
  }

  function monthlyMvp() {
    return hero('Player of the', 'Month', 'Pemain dengan kenaikan bersih tertinggi dari hasil resmi bulan itu.') +
      '<div class="court-grid">' + data.monthlyMvp.map(({ month, winners }, index) =>
        '<section class="panel mvp-panel"><div class="section-head"><h2>' +
        esc(monthLabel.format(new Date(month + '-01T00:00:00Z'))) + '</h2>' + badge(index ? 'Bulan lalu' : 'Sementara') + '</div>' +
        (winners.length ? '<ul class="mvp-winners">' + winners.map(name => '<li>' + esc(name) + '</li>').join('') + '</ul>' :
          empty('Belum ada pemain dengan kenaikan rating.')) + '</section>').join('') + '</div>';
  }

  render();
  addEventListener('hashchange', render);
  setInterval(async () => {
    if (signupPending || tournamentSearch.composing || document.hidden || document.querySelector('dialog') || root.querySelector('form :focus, #tier-search:focus, [data-tournament-results] :focus')) return;
    try {
      const previous = data;
      const updated = await api(endpoint);
      if (!signupPending && !tournamentSearch.composing && data === previous && JSON.stringify(updated) !== JSON.stringify(data) && !document.querySelector('dialog') && !root.querySelector('form :focus, #tier-search:focus, [data-tournament-results] :focus')) {
        data = updated;
        render();
      }
    } catch { /* Tampilkan data sebelumnya sampai sambungan pulih. */ }
  }, 15000);
}

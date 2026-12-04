const bg = '#101e29', panel = '#162936', ink = '#eef4f2', muted = '#bcd0d9';
const accent = '#c5e588', lowerAccent = '#80c0d5';
const margin = 32, cardWidth = 218, cardHeight = 99, gap = 36, row = 118;

export function renderBracketPoster(tournament, date, format, logo, schedule = false) {
  const byId = new Map(tournament.teams.map(team => [team.id, team]));
  const matches = tournament.matches.filter(match => match.status !== 'bye' || match.winner)
    .map(match => ({ ...match, sides: match.sides.length ? match.sides : match.sources.map(source => {
      if ('team' in source) return source.team;
      const from = tournament.matches.find(item => item.id === source.match);
      return from?.status === 'bye' ? from[source.result] : undefined;
    }) }));
  const rounds = list => [...new Set(list.map(match => match.stage))].map(title => ({
    title, matches: list.filter(match => match.stage === title),
  }));
  const upper = rounds(matches.filter(match => match.stage.startsWith('Upper')));
  const lower = rounds(matches.filter(match => match.stage.startsWith('Lower')));
  const single = rounds(matches);
  const groupGames = [0, 1].map(group => matches.filter(match => match.group === group));
  const columns = tournament.format === 'double' ? Math.max(upper.length, lower.length) + 1 : single.length;
  const wide = tournament.format === 'groups' ? 1196 : Math.max(930, margin * 2 + columns * (cardWidth + gap) - gap);
  const laneHeight = list => Math.max(1, ...list.map(stage => stage.matches.length)) * row;
  const upperHeight = laneHeight(upper), lowerHeight = laneHeight(lower);
  const gridCount = tournament.teams.length > 20 ? 4 : 3;
  const groupRow = 77;
  const groupH = list => 53 + Math.ceil(list.length / gridCount) * groupRow;
  const top = 174;
  const high = tournament.format === 'double' ? top + upperHeight + lowerHeight + 152 :
    tournament.format === 'groups' ? 470 + groupGames.reduce((sum, games) => sum + groupH(games) + 14, 0) :
      top + laneHeight(single) + 63;
  const scale = Math.min(1.5, 4096 / wide, 7400 / high, Math.sqrt(16_000_000 / (wide * high)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(wide * scale);
  canvas.height = Math.round(high * scale);
  canvas.setAttribute('aria-label', 'Pratinjau bagan OLDPREN Tournament');
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const short = id => tournament.playerStats?.[id]?.shortName ?? tournament.names[id];
  const score = (match, side) => match.totalScore?.[side] ?? match.legs.slice(0, 2).reduce((sum, leg) => sum + (leg.score?.[side] ?? 0), 0);
  const lineups = (match, side) => match.legs.slice(0, schedule ? 3 : 2).map(leg =>
    (schedule && leg.court ? 'Lap. ' + leg.court + ': ' : '') + leg.teams[side].map(short).join(' & ') +
    (!schedule && tournament.scoring !== 'relay' && match.legs.length > 1 && leg.score ? ' (' + leg.score[side] + ')' : '')).join(' / ');
  const winner = byId.get(tournament.winner);
  const final = matches.find(match => match.id === tournament.final) ?? matches.find(match => match.stage === 'Grand final');
  const semifinalIds = matches.filter(match => match.stage === 'Semifinal').map(match => match.id);
  const qualifierName = source => (source.rank === 0 ? 'Juara' : 'Runner-up') + ' Grup ' + (source.group === 0 ? 'A' : 'B');
  function slotName(id, source) {
    if (id) return byId.get(id).name;
    if (id === null || !source || 'team' in source) return 'Bye';
    if ('group' in source) return qualifierName(source);
    const origin = matches.find(match => match.id === source.match);
    const semi = semifinalIds.indexOf(source.match);
    const label = semi >= 0 ? 'Semifinal ' + (semi + 1) :
      (origin?.stage.startsWith('Upper') ? 'U' : origin?.stage.startsWith('Lower') ? 'L' : 'Laga #') + source.match;
    return (source.result === 'loser' ? 'Tim kalah ' : 'Pemenang ') + label;
  }
  const displayNames = (match, side) => schedule && !match.legs.length ?
    byId.get(match.sides[side])?.players.map(short).join(tournament.teamSize === 2 ? ' & ' : ' / ') ?? '' : lineups(match, side);

  function rect(x, y, w, h, fill, border) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }
  function text(value, x, y, size, color = ink, max = wide, align = 'left', weight = 750) {
    ctx.font = weight + ' ' + size + 'px Inter, sans-serif';
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, max);
  }
  function trail(points, color = '#6c8e99') {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, wide, high);
  if (logo?.complete && logo.naturalWidth) ctx.drawImage(logo, margin, 25, 62, 62);
  text('OLDPREN TOURNAMENT', margin + 80, 56, 35);
  text(date + ' · ' + format + ' · ' + tournament.teams.length + ' tim', margin + 80, 82, 16, muted);
  rect(wide - margin - 230, 24, 230, 69, '#304737', '#536e4d');
  if (schedule) {
    text('Jadwal turnamen', wide - margin - 215, 52, 19, accent);
    text('Lapangan ' + tournament.courts.join(', '), wide - margin - 215, 77, 15, ink, 207);
  } else {
    text('Juara · ' + winner.name, wide - margin - 215, 52, 19, accent);
    const side = final.sides.indexOf(winner.id);
    text(final.forfeit ? 'Final · Lawan menyerah' : 'Final ' + score(final, side) + '–' + score(final, 1 - side) +
      (final.legs[2]?.score ? ' · Penentu ' + final.legs[2].score[side] + '–' + final.legs[2].score[1 - side] : ''),
    wide - margin - 215, 77, 15, ink, 207);
  }
  trail([[margin, 110], [wide - margin, 110]], '#577c6a');

  function card(item, incoming = []) {
    const { match, x, y, title } = item;
    rect(x, y, cardWidth, cardHeight, panel, match.id === final.id ? accent : '#53717f');
    text(title + (!schedule && match.forfeit ? ' · Menyerah' : !schedule && match.legs[2]?.score ? ' · Penentu ' + match.legs[2].score.join('–') : ''),
      x + 9, y + 17, 12, muted, cardWidth - 18);
    match.sides.forEach((id, index) => {
      const topY = y + 23 + index * 36;
      const won = !schedule && id && id === match.winner;
      rect(x + 6, topY, cardWidth - 12, 34, won ? '#304738' : '#223a49');
      text(slotName(id, match.sources[index]) + (incoming[index] ? ' · ' + incoming[index] : ''),
        x + 12, topY + 12, 12, won ? accent : ink, cardWidth - 46);
      if (!schedule && match.legs.some(leg => leg.score)) text(String(score(match, index)), x + cardWidth - 12, topY + 21, 17, ink, 38, 'right');
      const names = displayNames(match, index);
      if (names) text(names, x + 12, topY + 27, 10, muted, cardWidth - 49);
    });
  }
  function connect(from, to, side, color) {
    const rightward = from.x < to.x;
    const fromX = from.x + (rightward ? cardWidth : 0);
    const toX = to.x + (rightward ? 0 : cardWidth);
    const middle = (fromX + toX) / 2;
    const fromY = from.y + cardHeight / 2;
    const toY = to.y + 39 + side * 36;
    trail([[fromX, fromY], [middle, fromY], [middle, toY], [toX, toY]], color);
  }
  function roundTag(x, cardY, label, color = accent) {
    rect(x, cardY - 31, cardWidth, 25, color);
    text(label.toLocaleUpperCase('id'), x + 10, cardY - 13, 14, bg, cardWidth - 20, 'left', 900);
  }

  if (tournament.format === 'groups') {
    const semifinals = matches.filter(match => match.stage === 'Semifinal');
    const a = { match: semifinals[0], x: margin + 206, y: 257, title: '' };
    const b = { match: semifinals[1], x: wide - margin - 206 - cardWidth, y: 257, title: '' };
    const last = { match: final, x: (wide - cardWidth) / 2, y: 208, title: '' };
    rect(margin - 10, 125, wide - (margin - 10) * 2, 291, '#132632');
    text('Jalur dari grup ke final', margin + 4, 152, 21, ink);

    function qualifiers(semi, right, color) {
      const seedWidth = 168;
      const x = right ? wide - margin - seedWidth : margin;
      const innerEdge = right ? x : x + seedWidth;
      const matchupEdge = right ? semi.x + cardWidth : semi.x;
      const corner = (innerEdge + matchupEdge) / 2;
      semi.match.sources.forEach((source, index) => {
        const team = byId.get(semi.match.sides[index]);
        const players = semi.match.legs.slice(0, 2).flatMap(leg => leg.teams[index]);
        const names = (players.length ? players : team?.players ?? []).map(short).join(' / ');
        const y = 199 + index * 130;
        const entryY = semi.y + 39 + index * 36;
        trail([[innerEdge, y + 36], [corner, y + 36], [corner, entryY], [matchupEdge, entryY]], color);
        rect(x, y, seedWidth, 72, panel, '#536f7d');
        text(qualifierName(source), x + 9, y + (team ? 18 : 41), 13, color, seedWidth - 18);
        if (team) {
          text(team.name, x + 9, y + 41, 17, ink, seedWidth - 18, 'left', 850);
          text(names, x + 9, y + 60, 12, muted, seedWidth - 18);
        }
      });
    }
    qualifiers(a, false, accent);
    qualifiers(b, true, lowerAccent);
    connect(a, last, 0, accent);
    connect(b, last, 1, lowerAccent);
    roundTag(a.x, a.y, 'Semifinal 1');
    roundTag(b.x, b.y, 'Semifinal 2', lowerAccent);
    roundTag(last.x, last.y, 'Final');
    [a, b, last].forEach(item => card(item));

    let y = 439;
    for (const [i, games] of groupGames.entries()) {
      const w = (wide - 2 * margin - (gridCount - 1) * 12) / gridCount;
      text((schedule ? 'Jadwal Grup ' : 'Hasil Grup ') + (i ? 'B' : 'A'), margin, y + 20, 20, accent);
      games.forEach((match, index) => {
        const x = margin + index % gridCount * (w + 12);
        const topY = y + 32 + Math.floor(index / gridCount) * groupRow;
        rect(x, topY, w, 66, panel, '#406171');
        match.sides.forEach((id, side) => {
          const names = displayNames(match, side);
          text(byId.get(id).name + ' · ' + names, x + 10, topY + 25 + side * 24, 12,
            id === match.winner ? accent : ink, w - 45);
          if (!schedule) {
            const tiebreak = match.legs[2]?.score;
            text(match.forfeit ? (id === match.forfeit ? 'WO' : 'Menang') : String(score(match, side)) + (tiebreak ? ' (' + tiebreak[side] + ')' : ''),
              x + w - 10, topY + 25 + side * 24, 15, ink, 46, 'right');
          }
        });
      });
      y += groupH(games) + 14;
    }
    return canvas;
  }

  const all = new Map();
  const tags = [];
  const isDouble = tournament.format === 'double';
  function place(list, start, lane, space) {
    list.forEach((stage, col) => {
      const x = margin + col * (cardWidth + gap);
      const firstY = start + (space / stage.matches.length - cardHeight) / 2;
      const tag = stage.title.replace(/^(?:Upper|Lower) · /, '') +
        (isDouble && col === list.length - 1 ? ' · Final ' + (lane === 'upper' ? 'Upper' : 'Lower') : '');
      tags.push({ x, y: firstY, tag, color: lane === 'lower' ? lowerAccent : accent });
      stage.matches.forEach((match, i) => {
        const y = start + (i + 0.5) * (space / stage.matches.length) - cardHeight / 2;
        const prefix = lane === 'upper' ? 'U' : lane === 'lower' ? 'L' : '';
        all.set(match.id, { match, x, y, lane, title: (isDouble ? prefix + match.id : 'Laga ' + (i + 1)) +
          (match.status === 'bye' ? ' · Lolos otomatis' : '') });
      });
    });
  }
  if (isDouble) {
    const upperTop = top + 10;
    const lowerTop = upperTop + upperHeight + 62;
    text('UPPER BRACKET', margin, 144, 20, accent);
    text('LOWER BRACKET', margin, lowerTop - 35, 20, lowerAccent);
    place(upper, upperTop, 'upper', upperHeight);
    place(lower, lowerTop, 'lower', lowerHeight);
    const finals = matches.filter(match => !/^(Upper|Lower)/.test(match.stage));
    const x = margin + (columns - 1) * (cardWidth + gap);
    finals.forEach((match, i) => {
      const y = lowerTop - 121 + i * (cardHeight + 43);
      all.set(match.id, { match, x, y, lane: 'final', title: '' });
      tags.push({ x, y, tag: match.stage, color: accent });
    });
    if (finals.length === 2) {
      const a = all.get(finals[0].id), b = all.get(finals[1].id);
      trail([[x + cardWidth / 2, a.y + cardHeight], [x + cardWidth / 2, b.y]], accent);
    }
  } else {
    place(single, top, 'single', laneHeight(single));
  }
  for (const item of all.values()) {
    item.match.sources.forEach((source, sideIndex) => {
      const from = all.get(source.match);
      if (!from || from.x === item.x || source.result === 'loser') return;
      connect(from, item, sideIndex, from.lane === 'lower' ? lowerAccent : '#84a5ac');
    });
  }
  for (const item of tags) roundTag(item.x, item.y, item.tag, item.color);
  for (const item of all.values()) card(item, item.match.sources.map(source => {
    if (source.result === 'loser' && !schedule) return 'Turun U' + source.match;
    const from = all.get(source.match);
    if (item.lane === 'final' && from) return from.lane === 'upper' ? 'dari Upper' : 'dari Lower';
    return '';
  }));
  return canvas;
}

import { dateText, feedback, popup, root, run } from './ui.js?v=18';
import { renderBracketPoster } from './tournament-bracket-poster.js?v=7';

export async function openTournamentImage(tournament, date, format, schedule) {
  await document.fonts.ready;
  const canvas = renderBracketPoster(tournament, dateText(date), format, root.querySelector('.brand img'), schedule);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG belum bisa dibuat. Coba lagi.');
  const filename = 'oldpren-' + (schedule ? 'jadwal-' : 'turnamen-') + date + '.png';
  const file = new File([blob], filename, { type: 'image/png' });
  const dialog = popup('Bagan PNG OLDPREN', '<div class="stack"><div class="actions">' +
    '<button type="button" id="download-tournament-png" class="button solid">Unduh PNG</button>' +
    '<button type="button" id="share-tournament-png" class="button">Bagikan PNG</button></div>' +
    '<div class="tournament-image-preview"></div></div>');
  dialog.setAttribute('aria-label', 'Bagan PNG OLDPREN');
  dialog.querySelector('.tournament-image-preview').append(canvas);
  function download() {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  dialog.querySelector('#download-tournament-png').addEventListener('click', download);
  dialog.querySelector('#share-tournament-png').addEventListener('click', event => run(event.currentTarget, async () => {
    const share = { title: 'OLDPREN Tournament', files: [file] };
    if (navigator.canShare?.(share)) {
      try {
        await navigator.share(share);
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    download();
    feedback('PNG diunduh. Buka WhatsApp dan pilih gambar ini untuk dibagikan.');
  }));
}

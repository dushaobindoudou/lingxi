import { applyDomLanguage, initLanguage, isEnglish } from './lang.ts';
import { startJourney } from './journey.ts';

const english = isEnglish();
applyDomLanguage(english);
initLanguage(english);
startJourney(english ? 'en' : 'zh', english);

// ── 宣传短片弹窗（兼容 ?lang=zh#film 直达链接）────────────────
const dialog = document.getElementById('film') as HTMLDialogElement | null;
const video = document.getElementById('filmVideo') as HTMLVideoElement | null;
const save = document.getElementById('saveFilm') as HTMLAnchorElement | null;

function filmBase(): string {
  return english ? '/desktop/Lingxi-X-en' : '/desktop/Lingxi-X-zh';
}
function setFilmSource(): void {
  if (!video || !save) return;
  const base = filmBase();
  if (video.dataset.base === base) return;
  video.dataset.base = base;
  video.poster = `${base}.jpg`;
  video.src = `${base}.mp4`;
  save.href = `${base}.mp4`;
}
function openFilm(): void {
  if (!dialog) return;
  setFilmSource();
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  void video?.play().catch(() => {});
}
function closeFilm(): void {
  video?.pause();
  if (dialog?.open) dialog.close();
}

document.querySelectorAll<HTMLElement>('[data-open-film]').forEach((el) => {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    openFilm();
  });
});
document.getElementById('filmClose')?.addEventListener('click', closeFilm);
dialog?.addEventListener('click', (e) => { if (e.target === dialog) closeFilm(); });
dialog?.addEventListener('close', () => video?.pause());
window.addEventListener('hashchange', () => { if (location.hash === '#film') openFilm(); });
if (location.hash === '#film') openFilm();

export type Lang = 'zh' | 'en';

export function isEnglish(): boolean {
  const params = new URLSearchParams(location.search);
  const preferred = params.get('lang') || localStorage.getItem('lingxi-lang') || navigator.language;
  return !preferred.startsWith('zh');
}

export function applyDomLanguage(english: boolean): void {
  document.documentElement.lang = english ? 'en' : 'zh-CN';
  if (!english) return;
  document.title = 'Lingxi — A desktop companion for Mac';
  const desc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (desc) desc.content = 'A 3D companion that lives on your Mac desktop. Meet ten characters, agent updates, wellness breaks and a little stage show with Furina.';
  document.querySelectorAll<HTMLElement>('[data-en]').forEach((el) => {
    el.textContent = el.dataset.en ?? '';
  });
}

export function initLanguage(english: boolean): void {
  const language = document.querySelector<HTMLButtonElement>('#language');
  if (!language) return;
  if (english) language.textContent = '中文';
  language.onclick = () => {
    const params = new URLSearchParams(location.search);
    const next = english ? 'zh' : 'en';
    localStorage.setItem('lingxi-lang', next);
    params.set('lang', next);
    location.search = params.toString();
  };
}

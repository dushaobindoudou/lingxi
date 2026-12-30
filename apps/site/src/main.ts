const params = new URLSearchParams(location.search);
const preferred = params.get('lang') || localStorage.getItem('lingxi-lang') || navigator.language;
const english = !preferred.startsWith('zh');
const language = document.querySelector<HTMLButtonElement>('#language')!;
if (english) {
  document.documentElement.lang = 'en';
  document.title = 'Lingxi — A desktop companion for Mac';
  document.querySelectorAll<HTMLElement>('[data-en]').forEach(el=>el.textContent = el.dataset.en!);
  language.textContent='中文';
  document.querySelector<HTMLAnchorElement>('#guide')!.href='https://github.com/dushaobindoudou/lingxi/blob/main/README.en.md';
}
language.onclick=()=>{
  const next=english?'zh':'en';
  localStorage.setItem('lingxi-lang',next);
  params.set('lang',next);
  location.search=params.toString();
};
const tabs=document.querySelectorAll<HTMLButtonElement>('[data-view]');
const image=document.querySelector<HTMLImageElement>('#view')!;
for(const tab of tabs) tab.onclick=()=>{
  for(const other of tabs)other.setAttribute('aria-pressed',String(tab===other));
  const key=tab.dataset.view!;
  image.src='/studio/'+(english && key==='health'?'english-health':key)+'.png';
  image.alt='Lingxi · '+tab.textContent;
};
for(const [key,name] of Object.entries({claude:'Claude Code',codex:'Codex',cursor:'Cursor',agy:'Antigravity',workbuddy:'WorkBuddy',doubao:'Doubao',dsh:'DeepSeek Harness'})){
  const span=document.createElement('span'),logo=new Image(24,24);
  logo.src='/marks/'+key+(key==='doubao'?'.png':'.svg');
  logo.alt='';
  span.append(logo,name);
  document.querySelector('.hosts')!.append(span);
}

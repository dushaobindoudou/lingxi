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
  image.src='/studio/'+(english && key!=='home'?'english-health':key)+'.png';
  image.alt='Lingxi · '+tab.textContent;
};
for(const [key,name] of Object.entries({claude:'Claude Code',codex:'Codex',cursor:'Cursor',agy:'Antigravity',workbuddy:'WorkBuddy',doubao:'Doubao',dsh:'DeepSeek Harness'})){
  const span=document.createElement('span'),logo=new Image(24,24);
  logo.src='/marks/'+key+(key==='doubao'?'.png':'.svg');
  logo.alt='';
  span.append(logo,name);
  document.querySelector('.hosts')!.append(span);
}

const byId = (id: string) => document.getElementById(id)!;
const tr = (zh: string, en: string) => english ? en : zh;
const models = [
  ['lingxi', tr('灵犀奶猫','Lingxi kitten')],
  ['a', tr('修长短毛猫','Lean shorthair')],
  ['b', tr('圆润短毛猫','Round shorthair')],
  ['c', tr('长毛巴厘猫','Balinese')],
];
const scenes = [
  ['Codex', 'npm run build', '✓ Built in 4.2s', tr('构建完成，来看看吧！','Build done. Take a look!'), 0, '10:24'],
  ['Claude Code', 'git push origin main', '→ Allow this command?', tr('推送代码前，等你确认。','Ready to push. Please review.'), 1, '11:06'],
  ['Cursor', 'npm test', '✕ 1 failed · 32 passed', tr('有个测试没过，回来看看？','One test failed. Take a look?'), 1, '14:08'],
  [tr('健康计划','Health'), '16:00', tr('给杯子续水','Refill your glass'), tr('接杯水，顺便活动一下。','Time for water and a stretch.'), 2, '16:00'],
  ['Lingxi', 'lingxi_act', '✓ pet-head', tr('呼噜……再摸一下？','Purrr… one more?'), 2, '16:02'],
] as const;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const controls = document.querySelectorAll<HTMLButtonElement>('[data-event]');
let selected = 0;
let current = 0;
let automatic = !reduced.matches;
const modelButtons = models.map(([key,name],i)=>{
  const button = document.createElement('button');
  const icon = new Image();
  icon.src = reduced.matches ? '/cats/'+key+'.webp' : '/desktop/'+key+'.gif';
  icon.alt = name;
  button.title = name;
  button.append(icon);
  button.onclick = () => { automatic = false; selected = i; show(current); };
  document.querySelector('.switcher')!.append(button);
  return button;
});
function show(index: number) {
  current = index;
  const [agent,cmd,result,reply,motion,time] = scenes[index];
  const [key,name] = models[selected];
  byId('modelName').textContent = name;
  byId('clock').textContent = time;
  byId('agent').textContent = (index === 3 ? '◷ ' : '✳ ') + agent;
  byId('cmd').textContent = (index === 3 ? '◷ ' : '$ ') + cmd;
  byId('result').textContent = result;
  byId('result').style.color = ['#9ff2c7','#ffdc96','#ffafa9','#aedefc','#ffd9e5'][index];
  byId('source').textContent = agent;
  byId('reply').textContent = reply;
  byId('actor').setAttribute('src',reduced.matches ? '/cats/'+key+'.webp' : '/desktop/'+key+'-'+motion+'.webp');
  byId('pet').dataset.model = key;
  if (!reduced.matches) document.querySelector('.bubble')!.animate([{opacity:0,translate:'0 7px'},{opacity:1,translate:'0 0'}],{duration:270});
  controls.forEach((el,i)=>el.setAttribute('aria-pressed',String(i===index)));
  modelButtons.forEach((el,i)=>el.setAttribute('aria-pressed',String(i===selected)));
}
byId('pet').ariaLabel = tr('摸摸小猫','Pet the cat');
byId('pet').onclick = ()=>{ automatic=false; show(4); };
controls.forEach((el,i)=>el.onclick=()=>{ automatic=false; show(i); });
show(0);
const timer = window.setInterval(()=>{
  if(!automatic || reduced.matches) return clearInterval(timer);
  if(document.hidden || byId('pet').getBoundingClientRect().bottom < 0 || byId('pet').getBoundingClientRect().top > innerHeight) return;
  selected = (selected+1)%models.length;
  show((current+1)%4);
  if(selected===0) clearInterval(timer);
},4800);

const video = document.querySelector<HTMLVideoElement>('#film video')!;
const social = '/desktop/Lingxi-X-' + tr('zh','en');
byId('saveFilm').setAttribute('href',social+'.mp4');
function selectFilm(studio: boolean) {
  video.pause();
  video.width = studio ? 960 : 1440;
  video.height = studio ? 680 : 1080;
  video.poster = studio ? tr('/tour/zh0.webp','/tour/en0.webp') : social+'.jpg';
  video.src = studio ? tr('/studio/lingxi.mp4','/studio/lingxi-en.mp4') : social+'.mp4';
  byId('desktopFilm').setAttribute('aria-pressed',String(!studio));
  byId('studioFilm').setAttribute('aria-pressed',String(studio));
}
byId('desktopFilm').onclick = () => selectFilm(false);
byId('studioFilm').onclick = () => selectFilm(true);
if (english) selectFilm(false);

import { startTour } from './tour';
startTour(english);

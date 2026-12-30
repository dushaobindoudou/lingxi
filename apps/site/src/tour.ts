export function startTour(en:boolean){
  const story=document.querySelector<HTMLElement>('.story')!;
  const pin=story.querySelector<HTMLElement>('.pin')!;
  const talk=document.querySelector<HTMLElement>('#talk')!;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const copy=en?[
    ['Lingxi kitten','I’m Nova. Meet four cats in four different spaces.'],
    ['Lean shorthair','An orange tabby in the afternoon sun. Try 38 coats in Looks.'],
    ['Round shorthair','Deep in work? I can remind you to look up and take a break.'],
    ['Balinese','A long coat at sunset. Scroll on to try a task update from Codex.']
  ]:[
    ['灵犀奶猫','你好，我是星穹领航员。四只猫，四个空间，跟我一起逛逛灵犀吧！'],
    ['修长短毛猫','午后的阳光很配橘色虎斑。打开「装扮」，还有 38 种毛色可选。'],
    ['圆润短毛猫','专注了多久？打开「健康」，我会根据你的工作节奏提醒你休息。'],
    ['长毛巴厘猫','最后是暮色里的长毛猫。继续往下，试试让 Codex 给它发条消息。']
  ];
  let current=-1, visible=true, pending=false;
  let respond=(index:number)=>{};
  const entries=copy.map(([label],i)=>{
    const base='/tour/'+(en?'en':'zh')+i;
    const video=document.createElement('video');
    video.muted=true;video.loop=true;video.playsInline=true;
    video.preload='none';video.poster=base+'.webp';video.ariaLabel=label;
    document.querySelector('#reel')!.append(video);
    const button=document.createElement('button');
    button.textContent=label;
    button.onclick=()=>jump(i);
    document.querySelector('.steps')!.append(button);
    return {video,button,base};
  });
  function playback(){
    entries.forEach(({video,base},i)=>{
      if(i!==current||!visible||document.hidden||reduced.matches){video.pause();return}
      if(!video.hasAttribute('src'))video.src=base+'.mp4';
      void video.play().catch(()=>{});
    });
  }
  function change(index:number){
    if(current===index)return;
    current=index;
    entries.forEach(({button,video},i)=>{
      button.setAttribute('aria-pressed',String(i===index));
      video.classList.toggle('on',i===index);
      video.ariaHidden=String(i!==index);
    });
    talk.textContent=copy[index][1];
    if(!reduced.matches)talk.animate([{opacity:0,translate:'0 8px'},{opacity:1,translate:'0 0'}],{duration:300});
    respond(index);playback();
  }
  const range=()=>Math.max(1,story.offsetHeight-pin.offsetHeight);
  function jump(i:number){
    const index=(i+entries.length)%entries.length;
    const offset=(index+.5)/entries.length;
    scrollTo({top:scrollY+story.getBoundingClientRect().top+range()*offset,behavior:'instant'});
    update();
  }
  function update(){
    pending=false;
    const progress=Math.min(1,Math.max(0,-story.getBoundingClientRect().top/range()));
    change(Math.min(3,Math.floor(4*progress)));
    pin.style.setProperty('--shift',reduced.matches?'0px':(progress-.5)*34+'px');
    pin.style.setProperty('--progress',String(progress));
  }
  function queue(){if(!pending){pending=true;requestAnimationFrame(update)}}
  story.querySelector<HTMLButtonElement>('.prev')!.onclick=()=>jump(current-1);
  story.querySelector<HTMLButtonElement>('.next')!.onclick=()=>jump(current+1);
  addEventListener('scroll',queue,{passive:true});
  addEventListener('resize',queue);
  reduced.addEventListener('change',()=>{playback();update()});
  document.addEventListener('visibilitychange',playback);
  new IntersectionObserver(([e])=>{visible=e.isIntersecting;playback()}).observe(pin);
  update();
  const canvas=document.querySelector<HTMLCanvasElement>('#pilot')!;
  import('./guide').then(({mount})=>{respond=mount(canvas,reduced);respond(current)}).catch(()=>{
    canvas.hidden=true;
    canvas.parentElement!.classList.add('fallback');
  });
}

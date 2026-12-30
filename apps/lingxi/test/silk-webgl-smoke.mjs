// Run after npm run build. Uses the compiled page and an isolated Chrome profile.
// The portrait stage is a live 3D canvas: its layout and the idle sway shift where the
// body zones sit on screen, so gesture points are resolved against the stage rectangle
// and the hit zones are located by probing the grip hint instead of hard-coded pixels.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({
  configFile:false, preview:{host:'127.0.0.1',port:0,open:false},
});
let browser;
try {
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:960,height:680}});
  const errors=[];
  const missing=[];
  page.on('pageerror',err=>errors.push(String(err)));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  page.on('response',r=>{if(r.status()===404)missing.push(r.url());});
  const {port}=server.httpServer.address();
  // Preserve frames so we can measure the rendered silhouette during a real drag.
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,options){
      return get.call(this,type,type==='webgl2'?{...options,preserveDrawingBuffer:true}:options);
    };
  });
  const legEdges=(fraction=130/526)=>page.evaluate(fraction=>{
    const canvas=document.querySelector('#home-portrait-stage canvas');
    const rect=canvas.getBoundingClientRect();
    const gl=canvas.getContext('webgl2');
    const width=canvas.width;
    const line=new Uint8Array(width*4);
    const y=Math.floor(fraction*canvas.height);
    gl.readPixels(0,y,width,1,gl.RGBA,gl.UNSIGNED_BYTE,line);
    const opaque=x=>line[4*x+3]>200;
    let left=0,right=width-1;
    while(left<width&&!opaque(left))left++;
    while(right>=0&&!opaque(right))right--;
    if(right<=left)throw Error('Missing silhouette at row');
    return [left,right].map(x=>rect.left+x*rect.width/width);
  },fraction);
  await page.goto('http://127.0.0.1:'+port+'/management.html');
  const ready=()=>page.waitForSelector('#home-portrait-stage.is-ready');
  const panel=()=>page.click('button[data-page=appearance]');
  const tab=name=>page.getByRole('tab',{name,exact:true}).click();
  const option=key=>page.click('[data-look-option="'+key+'"]');
  const close=async()=>{await page.click('#close-sheet');await page.waitForTimeout(700);};
  const drag=async(x,y,dx,dy)=>{
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:8});
    await page.mouse.up();
    await page.waitForTimeout(700);
  };
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('lingxi.human.looks.v1')).keqing);
  const stage=()=>page.evaluate(()=>{
    const r=document.querySelector('#home-portrait-stage').getBoundingClientRect();
    return {l:r.left,t:r.top,w:r.width,h:r.height,b:r.bottom};
  });
  const hint=()=>page.evaluate(()=>{
    const h=document.querySelector('.grip-hint');
    return h&&!h.hidden?h.textContent:'';
  });
  // A short sideways tug enters the gesture without committing anything, so the grip
  // hint tells us which body zone sits under a point. `pending` is read before the move
  // (it names the covered stocking hem), `active` after it (walk/tug label of the mode).
  const probe=async(x,y)=>{
    await page.mouse.move(x,y); await page.mouse.down();
    const pending=await hint();
    await page.mouse.move(x+6,y,{steps:2});
    await page.waitForTimeout(50);
    const active=await hint();
    await page.mouse.up(); await page.waitForTimeout(320);
    return {pending,active};
  };
  const scan=async(points,match)=>{
    for(const [x,y] of points){
      const h=await probe(x,y);
      if(match(h))return [x,y,h];
    }
    throw Error('No matching gesture zone among '+points.length+' probe points');
  };
  const column=(s,fx,y0,y1,step=4)=>{const out=[];for(let y=Math.round(s.t+y0*s.h);y<=s.t+y1*s.h;y+=step)out.push([Math.round(s.l+fx*s.w),y]);return out;};
  const row=(s,fy,x0,x1,step=6)=>{const out=[];for(let x=Math.round(s.l+x0*s.w);x<=s.l+x1*s.w;x+=step)out.push([x,Math.round(s.t+fy*s.h)]);return out;};
  await page.click('#next');
  await ready();
  await panel();
  await tab('丝袜');
  await option('thigh');
  await option('stripe');
  await close();
  const s=await stage();
  // Drag the thigh-high cuff down: both legs start level, pulling one hem must leave the
  // other leg where it was.
  const [cx,cy]=await scan(column(s,0.48,0.50,0.80),h=>h.pending.startsWith('横拉撕开'));
  await drag(cx,cy,0,55);
  const pair=(await saved()).cuffHeights.split(',').map(Number);
  assert.ok(Math.abs(pair[0]-pair[1])>.06);
  await page.waitForTimeout(1800);
  // A sideways tug on the stocking tears it; the held leg must not slide while it is pulled.
  // Empty-space probes rotate the camera and an old edge pixel can miss
  // as soon as the idle sway resumes. Grip the interior of the visible calf.
  const [left]=await legEdges();
  const sx=left+s.h*.014,sy=s.t+s.h*(1-130/526);
  await page.mouse.move(sx,sy);
  await page.mouse.down();
  assert.match(await hint(),/^横拉撕开/);
  const [,before]=await legEdges();
  const [ankle]=await legEdges(.15);
  await page.mouse.move(sx-160,sy,{steps:10});
  await page.waitForTimeout(350);
  assert.equal(await hint(),'松手撕开');
  // The yarn moves outward on the left. Track the opposite body edge
  // rather than the lifted shell, which must follow the pointer.
  const [,held]=await legEdges();
  const [heldAnkle]=await legEdges(.15);
  assert.ok(Math.abs(heldAnkle-ankle)<6,'Grabbed ankle moved from '+ankle+' to '+heldAnkle);
  assert.ok(Math.abs(held-before)<6, 'Calf edge moved from '+before+' to '+held);
  await page.mouse.up();
  await page.waitForTimeout(700);
  const changed=await saved();
  assert.equal(JSON.parse(changed.tears).length,1);
  await page.keyboard.press('Control+z');
  assert.equal((await saved()).tears,'[]');
  assert.equal((await saved()).cuffHeights,changed.cuffHeights);
  // Pulling the bodice/dress cloth shows the fabric hint and snaps back on release.
  const [gx,gy]=await scan(row(s,0.462,0.485,0.56),h=>h.active==='拉动衣料');
  await page.mouse.move(gx,gy);
  await page.mouse.down();
  await page.mouse.move(gx-52,gy+6,{steps:6});
  assert.equal(await page.innerText('.grip-hint'),'拉动衣料');
  await page.mouse.up();
  assert.ok(await page.isHidden('.grip-hint'));
  assert.equal((await saved()).cuffHeights,changed.cuffHeights);
  // Dragging a shoe takes it off; clicking the foot puts it back on.
  // Read the visible silhouette near a projected sole. A probe drag beside the
  // ankle can trigger a proximity hit even when it starts in empty space.
  const footPoint=()=>page.evaluate(()=>{
    const canvas=document.querySelector('#home-portrait-stage canvas');
    const rect=canvas.getBoundingClientRect();
    const gl=canvas.getContext('webgl2');
    const line=new Uint8Array(canvas.width*4);
    for(const el of document.querySelectorAll('#home-portrait-stage .sole-shadow:not([hidden])')){
      const box=el.getBoundingClientRect();
      const x=box.left+box.width/2;
      const y=box.top+box.height*.48-rect.height*.015;
      const row=Math.floor((rect.bottom-y)*canvas.height/rect.height);
      gl.readPixels(0,row,canvas.width,1,gl.RGBA,gl.UNSIGNED_BYTE,line);
      for(const dx of [0,-3,3,-6,6]){
        const i=Math.floor((x+dx-rect.left)*canvas.width/rect.width);
        if(line[4*i+3]>220)return [x+dx,y];
      }
    }
    throw Error('No visible foot near projected sole');
  });
  const [kx,ky]=await footPoint();
  // The drag distance is scaled to the stage: the commit threshold is 48% of ~10.5%
  // of the character's projected height, which the taller portrait stage can push > 48px.
  await drag(kx,ky,-Math.round(s.w*0.11),6);
  assert.equal((await saved()).shoes,'off');
  // Removing the heels changes ankle height and stance. Reproject after standing up.
  await page.waitForTimeout(3200);
  await page.mouse.click(...await footPoint());
  await page.waitForTimeout(500);
  assert.equal((await saved()).shoes,'on');
  await panel();
  await tab('丝袜');
  await option('net');
  await tab('环境');
  for (const id of ['rainDensity','rainSize','rainSpeed','rainTrail','rainWetness','rainHighlights']){
    const slider=page.locator('[data-look-group="'+id+'"] input');
    await slider.press('ArrowLeft');
    assert.equal((await saved())[id],'99');
  }
  assert.equal((await saved()).raindrops,'on');
  await close();
  for(let i=0;i<6;i++){
    if(i){await page.click('#next');await ready();}
    await page.click('#scene-toggle');
    await page.click('#scene-shoes');
    await page.waitForTimeout(1300);
    assert.equal(await page.innerText('#scene-shoes'),'穿鞋');
    await page.click('#scene-shoes');
    assert.equal(await page.innerText('#scene-shoes'),'脱鞋');
  }
  // The in-app kitten preview talks to a Tauri-only endpoint that vite preview cannot serve;
  // its 404 must not mask real page/console errors.
  const kittenOnly404 = missing.length > 0 && missing.every(u => u.includes('/__kitten/frame'));
  const realErrors = errors.filter(e => !(kittenOnly404 && e.startsWith('Failed to load resource')));
  assert.deepEqual(realErrors,[]);
  console.log('WebGL smoke passed for compiled wardrobe controls, tear, cuff, rain and footwear.');
} finally {
  await browser?.close();
  await server.close();
}

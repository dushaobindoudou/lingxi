// Same lightweight, resolution-independent response on the desktop and preview.
export function affection(layer: HTMLElement, x: number, y: number, count = 5, treat = false) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const total = still ? 1 : Math.min(count * 2 + 1, 15);
  for (let i = 0; i < total; i++) {
    const particle = document.createElement('span');
    const heart = i % 3 === 0;
    const size = heart ? (i === 0 ? 29 : 19) : 8 + i % 4 * 2;
    const color = heart ? (i % 2 ? '#ffb2a4' : '#ff7796') : '#ffe4a0';
    const shape = heart && treat
      ? '<path d="M1 6L7 10Q15 1 23 12Q15 23 7 14L1 18L3 12Z" fill="#ffb46c"/><circle cx="17" cy="11" r="1" fill="#734531" stroke="none"/><path d="M13 7Q10 12 13 17" fill="none"/>'
      : heart
      ? '<path d="M12 21Q1 14 1 8A6 6 0 0 1 12 5A6 6 0 0 1 23 8Q23 14 12 21Z"/><path d="M4 8Q4 5 7 5" fill="none" stroke-width="2" stroke-linecap="round"/>'
      : '<path d="M12 0C14 9 15 10 24 12C15 14 14 15 12 24C10 15 9 14 0 12C9 10 10 9 12 0Z"/>';
    particle.innerHTML = `<svg viewBox="0 0 24 24" fill="${color}" stroke="#fff9ed" stroke-width="1.2">${shape}</svg>`;
    particle.setAttribute('aria-hidden', 'true');
    particle.style.cssText = `position:absolute;pointer-events:none;z-index:4;left:${x-size/2}px;top:${y-size/2}px;width:${size}px;height:${size}px;filter:drop-shadow(0 2px 4px ${color}88)`;
    layer.append(particle);
    const dx = !i ? 0 : (i % 2 ? -1 : 1) * (29 + (i * 31) % 72);
    const dy = -90 - (i * 29) % 46;
    const frames = still ? [{opacity:1}, {opacity:0}] : [
      {opacity:0, transform:'scale(.25)'},
      {opacity:1, offset:.25, transform:`translate(${dx*.46}px,-30px) rotate(${dx/6}deg) scale(1.08)`},
      {opacity:1, offset:.58, transform:`translate(${dx*.9}px,${dy*.58}px) rotate(${-dx/8}deg)`},
      {opacity:0, transform:`translate(${dx}px,${dy}px) scale(.4)`},
    ];
    particle.animate(frames, {duration:still ? 480 : 1150 + i%4*100, delay:i*32, fill:'both', easing:'ease-out'})
      .onfinish = () => particle.remove();
  }
}

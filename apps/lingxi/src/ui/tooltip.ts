// Glass tooltips for every element that carries a native `title` hint.
// Native macOS/WebKit tooltips cannot be styled (white box, dark border), so move
// each title to `data-tip` and render one shared Liquid Glass bubble instead.
const TIP_DELAY = 260;

function textOf(el: Element): string {
  return (el.getAttribute('data-tip') ?? el.getAttribute('title') ?? '').trim();
}

export function mountTooltips(root: HTMLElement): void {
  const tip = document.createElement('div');
  tip.id = 'lx-tooltip';
  tip.className = 'lx-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  root.append(tip);

  let active: Element | null = null;
  let timer = 0;

  const absorb = (el: Element | null): Element | null => {
    if (!el) return null;
    const title = el.getAttribute('title');
    if (title !== null) {
      if (title.trim()) el.setAttribute('data-tip', title.trim());
      el.removeAttribute('title');
    }
    return el.hasAttribute('data-tip') ? el : null;
  };

  const hide = () => {
    window.clearTimeout(timer);
    active = null;
    tip.hidden = true;
  };

  const place = (el: Element) => {
    const label = textOf(el);
    if (!label) return;
    const box = el.getBoundingClientRect();
    // Never float a tooltip anchored to a full-bleed viewport/stage container — it would collide
    // with the top scene-bar or the bottom dock navigation!
    if (box.height > 220 || box.width > window.innerWidth * 0.65) {
      hide();
      return;
    }
    tip.textContent = label;
    tip.hidden = false;
    const gap = 8;
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const minTop = 54;
    const maxTop = Math.max(minTop, window.innerHeight - th - 62);
    let left = box.left + box.width / 2 - tw / 2;
    let top = box.top - th - gap;
    if (top < minTop) top = box.bottom + gap;
    if (top > maxTop) top = Math.max(minTop, box.top - th - gap);
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    top = Math.max(minTop, Math.min(maxTop, top));
    tip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  };

  const show = (el: Element, immediate = false) => {
    if (!absorb(el)) return;
    window.clearTimeout(timer);
    active = el;
    const open = () => {
      if (active === el) place(el);
    };
    if (immediate) open();
    else timer = window.setTimeout(open, TIP_DELAY);
  };

  const scan = (node: Node) => {
    if (!(node instanceof Element)) return;
    absorb(node);
    node.querySelectorAll('[title]').forEach(absorb);
  };

  root.querySelectorAll('[title]').forEach(absorb);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') absorb(record.target as Element);
      else record.addedNodes.forEach(scan);
    }
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['title'],
  });

  const targetFrom = (event: Event): Element | null => {
    const target = event.target;
    return target instanceof Element ? target.closest('[title], [data-tip]') : null;
  };

  root.addEventListener('pointerover', (event) => {
    const target = absorb(targetFrom(event));
    if (!target) return;
    if (target === active) return;
    hide();
    show(target);
  });
  root.addEventListener('pointerout', (event) => {
    if (!active) return;
    const next = event.relatedTarget;
    if (next instanceof Node && (active.contains(next) || next === active)) return;
    hide();
  });
  root.addEventListener('pointerdown', hide, true);
  root.addEventListener('focusin', (event) => {
    const target = targetFrom(event);
    if (target) show(target, true);
  });
  root.addEventListener('focusout', hide);
  root.addEventListener('scroll', hide, true);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
  window.addEventListener('resize', hide);
}
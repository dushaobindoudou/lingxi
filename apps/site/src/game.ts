export interface BubbleGameOptions {
  onPop: (x: number, y: number) => void;
  onWin: () => void;
}

/** 接住泡泡：10 颗泡泡在池子里循环上浮，点破全部即完成。 */
export class BubbleGame {
  private readonly pool: HTMLElement;
  private readonly winEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly opts: BubbleGameOptions;
  readonly total = 10;
  score = 0;
  won = false;
  private mounted = false;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(opts: BubbleGameOptions) {
    this.opts = opts;
    this.pool = document.getElementById('gamePool')!;
    this.winEl = document.getElementById('gameWin')!;
    this.scoreEl = document.getElementById('gameScore')!;
    const reset = document.getElementById('gameReset');
    const again = document.getElementById('gameAgain');
    reset?.addEventListener('click', () => this.reset());
    again?.addEventListener('click', () => this.reset());
  }

  mount(): void {
    if (this.mounted) return;
    this.mounted = true;
    this.reset();
  }

  reset(): void {
    this.score = 0;
    this.won = false;
    this.scoreEl.textContent = '0';
    this.winEl.hidden = true;
    this.pool.classList.remove('won');
    this.pool.innerHTML = '';
    for (let i = 0; i < this.total; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gbubble';
      btn.setAttribute('aria-label', `bubble ${i + 1}`);
      const size = 34 + Math.round(Math.random() * 26);
      const dur = 6.5 + Math.random() * 4.5;
      btn.style.setProperty('--hue', String(190 + Math.round(Math.random() * 40)));
      if (this.reduced) {
        btn.classList.add('is-static');
        btn.style.setProperty('--x', String(7 + (i % 4) * 23));
        btn.style.top = `${10 + Math.floor(i / 4) * 29}%`;
      } else {
        btn.style.setProperty('--x', (5 + Math.random() * 84).toFixed(1));
        btn.style.setProperty('--s', `${size}px`);
        btn.style.setProperty('--dur', `${dur.toFixed(2)}s`);
        btn.style.setProperty('--delay', `${(-Math.random() * dur).toFixed(2)}s`);
      }
      btn.addEventListener('click', () => this.pop(btn));
      this.pool.append(btn);
    }
  }

  private pop(btn: HTMLButtonElement): void {
    if (this.won || btn.classList.contains('is-popped')) return;
    btn.classList.add('is-popped');
    btn.disabled = true;
    const rect = btn.getBoundingClientRect();
    this.opts.onPop(rect.left + rect.width / 2, rect.top + rect.height / 2);
    this.score += 1;
    this.scoreEl.textContent = String(this.score);
    if (this.score >= this.total) {
      this.won = true;
      this.pool.classList.add('won');
      this.winEl.hidden = false;
      this.opts.onWin();
    }
  }
}

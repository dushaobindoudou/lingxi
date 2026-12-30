import test from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_MODELS } from '../src/data/human-catalogue.ts';
import {
  HUMAN_BUBBLE_PRESETS,
  getHumanBubblePreset,
  resolveBubbleStyle,
} from '../src/ui/human-bubble-themes.ts';
import { resolveScene } from '../src/ui/studio-scene.ts';
import { createStageFx } from '../src/fx/stage-fx.ts';

class MockElement {
  children = [];
  attrs = new Map();
  props = new Map();
  className = '';
  innerHTML = '';
  textContent = '';
  style = {
    setProperty: (k, v) => { this.props.set(k, v); },
  };
  classList = {
    add: () => {},
    remove: () => {},
    toggle: () => {},
  };
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  append(...nodes) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }
  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((n) => n !== this);
    }
  }
  querySelector() { return null; }
  addEventListener() {}
}

function withMockDom(fn) {
  const previous = globalThis.document;
  globalThis.document = {
    getElementById: () => ({}),
    createElement: () => new MockElement(),
    createElementNS: () => new MockElement(),
  };
  try {
    return fn();
  } finally {
    globalThis.document = previous;
  }
}

test('every human character has a distinct Liquid Glass bubble preset', () => {
  const accents = new Set();
  const gradients = new Set();


  for (const model of HUMAN_MODELS) {
    const preset = getHumanBubblePreset(model.id);
    assert.equal(preset.personaId, model.id);
    assert.equal(preset.variant, 'liquid-glass');
    assert.equal(preset.fontSize, 16);
    assert.match(preset.fontFamily, /system-ui/);
    assert.ok(preset.appearance === 'light' || preset.appearance === 'dark');
    assert.ok(preset.glassGradient && preset.glassGradient.includes('linear-gradient'));
    assert.equal(preset.ornamentSvg, undefined);
    accents.add(preset.glassAccent);
    gradients.add(preset.glassGradient);

  }

  assert.equal(Object.keys(HUMAN_BUBBLE_PRESETS).length, HUMAN_MODELS.length);
  assert.equal(accents.size, HUMAN_MODELS.length, 'each character should have its own glass accent');
  assert.equal(gradients.size, 1, 'all partners use the same reading surface');

});

test('day and night glass follow the current studio scene for every character', () => {
  assert.equal(resolveScene('lake'), 'mist');
  assert.equal(resolveScene('studio'), 'atelier');
  assert.equal(resolveScene('missing'), 'atelier');
  for (const scene of ['atelier', 'mist', 'dusk', 'night']) {
    const inks = new Set();
    for (const model of HUMAN_MODELS) {
      const style = resolveBubbleStyle({form:'human', humanModel:model.id, scene});
      inks.add(style.text);
      assert.equal(style.glassBlur, '0px');
      assert.equal(style.appearance, scene === 'night' ? 'dark' : 'light');
      assert.equal(style.personaId, model.id);
    }
    assert.equal(inks.size, 1);
  }
});

test('cat and human Liquid Glass bubbles share the scene surface without ears, paw or tail', () => {
  withMockDom(() => {
    const container = new MockElement();
    const fx = createStageFx({ getBubbleAnchor: () => ({ x: 320, y: 240 }) });
    try {
      fx.mount(container);

      // 1. Switch to night scene with Huangquan
      fx.setBubbleStyle(resolveBubbleStyle({ form: 'human', humanModel: 'huangquan', scene: 'night' }));
      fx.say('路还长，慢慢走。', 3000, null);
      const glassBubble = container.children[0]?.children[0];
      assert.ok(glassBubble, 'human bubble should be mounted');
      assert.match(glassBubble.className, /\bvariant-liquid-glass\b/);
      assert.match(glassBubble.className, /\bappearance-dark\b/);
      assert.match(glassBubble.className, /\bpersona-huangquan\b/);
      assert.equal(glassBubble.attrs.get('data-persona'), 'huangquan');
      assert.ok(glassBubble.props.get('--bubble-glass-bg')?.includes('linear-gradient'));
      assert.ok(!glassBubble.children.some((c) => c.className === 'lingxi-bubble-ornament'));
      assert.ok(!glassBubble.children.some((c) => c.className.includes('tail')));
      assert.ok(!glassBubble.children.some((c) => c.className === 'lingxi-bubble-ears'));
      assert.ok(!glassBubble.children.some((c) => c.className === 'lingxi-bubble-paw'));

      // 2. Switch to atelier scene with Yae Miko
      fx.setBubbleStyle(resolveBubbleStyle({ form: 'human', humanModel: 'yaemiko' }));
      fx.say('哎呀，被发现了？', 3000, null);
      const mikoBubble = container.children[0]?.children[0];
      assert.match(mikoBubble.className, /\bvariant-liquid-glass\b/);
      assert.match(mikoBubble.className, /\bappearance-light\b/);
      assert.match(mikoBubble.className, /\bpersona-yaemiko\b/);
      assert.equal(mikoBubble.props.get('--bubble-radius'), '23px');

      // 3. Switch back to cat form -> unified Liquid Glass synced to scene (no ears/paw/tail)
      fx.setBubbleStyle(resolveBubbleStyle({ form: 'cat', humanModel: 'yaemiko', scene: 'night' }));
      fx.say('喵～回来啦！', 3000, null);
      const catNightBubble = container.children[0]?.children[0];
      assert.match(catNightBubble.className, /\bvariant-liquid-glass\b/);
      assert.match(catNightBubble.className, /\bappearance-dark\b/);
      assert.equal(catNightBubble.attrs.get('data-persona'), undefined);
      assert.equal(catNightBubble.props.get('--bubble-radius'), '23px');
      assert.ok(!catNightBubble.children.some((c) => c.className === 'lingxi-bubble-ears'));
      assert.ok(!catNightBubble.children.some((c) => c.className === 'lingxi-bubble-paw'));
      assert.ok(!catNightBubble.children.some((c) => c.className.includes('tail')));

      fx.setBubbleStyle(resolveBubbleStyle({ form: 'cat', humanModel: 'yaemiko', scene: 'atelier' }));
      fx.say('喵～早上好！', 3000, null);
      const catLightBubble = container.children[0]?.children[0];
      assert.match(catLightBubble.className, /\bvariant-liquid-glass\b/);
      assert.match(catLightBubble.className, /\bappearance-light\b/);
      assert.equal(catLightBubble.props.get('--bubble-glass-bg'), mikoBubble.props.get('--bubble-glass-bg'));
      assert.equal(catLightBubble.props.get('--bubble-border-width'), '1px');
      assert.equal(catLightBubble.props.get('--bubble-border'), '#ffffffa8');

      // 4. Live system Dark Mode flip updates an already-visible bubble in place without hushing it
      fx.setBubbleStyle(resolveBubbleStyle({ form: 'cat', humanModel: 'yaemiko', scene: 'guofeng', appearance: 'dark' }));
      assert.ok(fx.speaking, 'system theme switch should keep active bubble visible');
      assert.equal(catLightBubble.props.get('--bubble-border'), '#ffffff47');
      assert.equal(catLightBubble.props.get('--bubble-bg'), '#0e172b');
    } finally {
      fx.hush();
    }
  });
});

test('custom bubble.json overrides still layer cleanly over per-character Liquid Glass presets', () => {
  const style = resolveBubbleStyle({
    form: 'human',
    humanModel: 'jinliu',
    customStyle: { fontSize: 15, radius: 12 },
  });
  assert.equal(style.variant, 'liquid-glass');
  assert.equal(style.personaId, 'jinliu');
  assert.equal(style.fontSize, 15);
  assert.equal(style.radius, 12);
  assert.equal(style.borderWidth, 1);
  assert.equal(style.border, '#ffffffa8');
  assert.equal(style.glassOuterBorder, '#1419261a');

  // Legacy non-glass bubble.json borders/colors never override cat's Liquid Glass rim.
  const catStyle = resolveBubbleStyle({
    form: 'cat',
    humanModel: 'keqing',
    scene: 'atelier',
    customStyle: { background: '#0B2B26', text: '#E8FAF5', border: '#0AC89F', borderWidth: 3, radius: 18 },
  });
  assert.equal(catStyle.variant, 'liquid-glass');
  assert.equal(catStyle.borderWidth, 1);
  assert.equal(catStyle.border, '#ffffffa8');
  assert.equal(catStyle.glassOuterBorder, '#1419261a');
  assert.equal(catStyle.background, '#ffffff');
  assert.equal(catStyle.radius, 18);

  // Explicit system Dark / Light appearance override adapts desktop bubbles even when Studio scene is guofeng/night.
  const darkOnGuofeng = resolveBubbleStyle({
    form: 'cat',
    humanModel: 'huangquan',
    scene: 'guofeng',
    appearance: 'dark',
  });
  assert.equal(darkOnGuofeng.appearance, 'dark');
  assert.equal(darkOnGuofeng.background, '#0e172b');
  assert.equal(darkOnGuofeng.text, '#f4f8ff');
  assert.equal(darkOnGuofeng.borderWidth, 1);
  assert.equal(darkOnGuofeng.border, '#ffffff47');

  const lightOnNight = resolveBubbleStyle({
    form: 'human',
    humanModel: 'huangquan',
    scene: 'night',
    appearance: 'light',
  });
  assert.equal(lightOnNight.appearance, 'light');
  assert.equal(lightOnNight.background, '#ffffff');
  assert.equal(lightOnNight.text, '#111720');
  assert.equal(lightOnNight.borderWidth, 1);
  assert.equal(lightOnNight.border, '#ffffffa8');
});

test('reading time scales with the line and still respects explicit timing', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  withMockDom(() => {
    const fx = createStageFx({ getBubbleAnchor: () => ({ x: 300, y: 170 }) });
    fx.mount(new MockElement());
    fx.setBubbleStyle(resolveBubbleStyle({ form: 'human', humanModel: 'jinliu' }));
    const check = (line, expected, duration) => {
      fx.say(line, duration, null);
      t.mock.timers.tick(expected - 1);
      assert.ok(fx.speaking);
      t.mock.timers.tick(1);
      t.mock.timers.tick(250);
      assert.ok(!fx.speaking);
    };
    check('在呢。', 4200);
    check('这是一句比较长的台词。'.repeat(4), 2900 + 44 * 110);
    check('长'.repeat(140), 14000);
    check('按指定时长显示', 1800, 1800);
    fx.say('换人前的台词');
    fx.setBubbleStyle(resolveBubbleStyle({ form: 'human', humanModel: 'furina' }));
    assert.ok(!fx.speaking);
    fx.setBubbleStyle(resolveBubbleStyle({ form: 'cat', humanModel: 'furina' }));
    check('喵', 4200);
  });
});

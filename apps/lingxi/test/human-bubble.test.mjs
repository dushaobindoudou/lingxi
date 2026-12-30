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

test('human Liquid Glass bubble renders without an emblem, a diamond pointer or cat ears/paw, and switches cleanly back to cat', () => {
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

      // 3. Switch back to cat form -> restores warm cat ears & paw with no glass residue
      fx.setBubbleStyle(resolveBubbleStyle({ form: 'cat', humanModel: 'yaemiko' }));
      fx.say('喵～回来啦！', 3000, null);
      const catBubble = container.children[0]?.children[0];
      assert.match(catBubble.className, /\bvariant-cat\b/);
      assert.ok(!catBubble.className.includes('variant-liquid-glass'));
      assert.equal(catBubble.attrs.get('data-persona'), undefined);
      assert.ok(catBubble.children.some((c) => c.className === 'lingxi-bubble-ears'));
      assert.ok(catBubble.children.some((c) => c.className === 'lingxi-bubble-paw'));
      assert.ok(catBubble.children.some((c) => c.className === 'lingxi-bubble-tail'));
      assert.ok(!catBubble.children.some((c) => c.className === 'lingxi-bubble-glass-tail'));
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
    check('喵', 1930);
  });
});

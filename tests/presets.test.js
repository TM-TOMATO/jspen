// Presets: the narrow modules now run as basic blocks (value links, action
// blocks). Each one is run both ways - the old implementation
// (ModuleEngine.presetsOn = false) and the preset - and the sprite must look
// the same on screen at every sampled frame.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); });
after(async () => {
  if (s) await s.browser.close();
  if (server) await server.stop();
});

// Runs one module on a sprite (and optional extra sprites) at 30 fps along a
// mouse path, returning what is drawn every 3 frames.
const COMPARE = ({ mod, sprite = {}, extra = [], frames = 90, fps = 30, docHeight = 600, path, presets }) => {
  const Engine = jspenApp.moduleEngine.constructor;
  Engine.presetsOn = presets;
  const doc = new DocumentModel();
  const base = { type: 'rect', x: 400, y: 300, width: 120, height: 80, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff' };
  doc.loadFromData({ name: 't', width: 800, height: docHeight, layers: [
    { id: 'L2', name: 'L2', sprites: extra.map(o => Object.assign({}, base, o)) },
    { id: 'L', name: 'L', sprites: [Object.assign({ id: 'a', name: 'a' }, base, sprite, { modules: [Object.assign({ id: 'm', name: 'm', enabled: true }, mod)] })] }] }, false);
  doc.viewportHeight = 600;
  const eng = new Engine(doc);
  Engine.playSynth = () => {};
  let lvl = 0;
  const keepLevel = Engine.audioLevel, keepMic = Engine.requestMicrophone, keepCtx = Engine.audioContext;
  Engine.audioLevel = () => lvl; Engine.requestMicrophone = () => {}; Engine.audioContext = () => null;
  eng.start();
  const sp = doc.findSpriteById('a');
  const out = [];
  for (let f = 0; f < frames; f++) {
    const pt = path ? path(f) : { x: -500, y: -500, down: false, click: false };
    if (pt.scroll !== undefined) eng.bus.scroll.scrollY = pt.scroll;
    if (pt.level !== undefined) lvl = pt.level;
    eng.update(1 / fps, pt, pt, !!pt.down, !!pt.click, pt.click ? pt : null);
    if (f % 3 === 2) {
      const r = sp.runtime;
      out.push({ f, x: r.x, y: r.y, rot: (r.rotation || 0) + (r.tiltAngle || 0), sx: r.scaleX, sy: r.scaleY, op: Math.max(0, Math.min(1, r.opacity)),
        hue: sp.filters ? (sp.filters.hueRotate || 0) : 0, fill: sp.fill, text: Engine.getText(sp), shown: sp.visible !== false && r.visible !== false });
    }
  }
  Engine.presetsOn = true;
  Engine.audioLevel = keepLevel; Engine.requestMicrophone = keepMic; Engine.audioContext = keepCtx;
  return out;
};
const both = async (spec) => {
  const fnPath = spec.path ? spec.path.toString() : null;
  const run = presets => s.page.evaluate(([src, spec, fnPath, presets]) => {
    const f = eval('(' + src + ')');
    return f(Object.assign({}, spec, { path: fnPath ? eval('(' + fnPath + ')') : null, presets }));
  }, [COMPARE.toString(), Object.assign({}, spec, { path: undefined }), fnPath, presets]);
  return { old: await run(false), now: await run(true) };
};

const TOL = { x: 1, y: 1, rot: 1, sx: 0.01, sy: 0.01, op: 0.02, hue: 2 };
const hueDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return d; };
function assertSame(name, { old, now }, keys = Object.keys(TOL)) {
  const bad = [];
  old.forEach((o, i) => {
    const n = now[i];
    for (const k of keys) {
      const d = k === 'hue' || k === 'rot' ? hueDiff(o[k], n[k]) : Math.abs(o[k] - n[k]);
      if (!(d <= TOL[k])) bad.push(`f${o.f} ${k}: old ${(+o[k]).toFixed(3)} new ${(+n[k]).toFixed(3)}`);
    }
  });
  assert.deepEqual(bad.slice(0, 8), [], name);
}
// For random motions: both move, by about the same amount.
function assertSimilarRange(name, { old, now }, key, rest) {
  const range = arr => Math.max(...arr.map(o => Math.abs(o[key] - rest)));
  const a = range(old), b = range(now);
  assert.ok(a > 0 && b > 0, `${name}: both move (${a.toFixed(2)}, ${b.toFixed(2)})`);
  assert.ok(b <= a * 1.8 + 0.5 && b >= a * 0.3, `${name}: similar range (old ${a.toFixed(2)}, new ${b.toFixed(2)})`);
}
const M = (type, params) => ({ type, params: Object.assign({ condition: 'always' }, params) });
// Pointer: away, then over the sprite (moving), then away again.
const HOVER = f => f < 20 ? { x: 50, y: 50 } : f < 60 ? { x: 400 + Math.sin(f / 5) * 50, y: 300 + Math.cos(f / 7) * 30 } : { x: 750, y: 550 };
// The same path at 60 fps (these run inside the page: no outside names).
const HOVER_60 = f => { const g = Math.floor(f / 2); return g < 20 ? { x: 50, y: 50 } : g < 60 ? { x: 400 + Math.sin(g / 5) * 50, y: 300 + Math.cos(g / 7) * 30 } : { x: 750, y: 550 }; };

test('preset: motion_wave on every axis and shape', async () => {
  for (const axis of ['y', 'x', 'rotation', 'both', 'figure8']) {
    for (const shape of ['sine', 'triangle', 'square']) {
      assertSame(`wave ${axis} ${shape}`, await both({ mod: M('motion_wave', { amplitude: 15, frequency: 1.2, axis, shape, phase: 30 }) }));
    }
  }
});

test('preset: pulse_scale, blink_fade, rainbow_shift', async () => {
  for (const axis of ['both', 'x', 'y']) assertSame('pulse ' + axis, await both({ mod: M('pulse_scale', { minScale: 0.8, maxScale: 1.2, speed: 1.5, axis, shape: 'heartbeat' }) }));
  assertSame('blink', await both({ mod: M('blink_fade', { minOpacity: 0.1, maxOpacity: 0.9, speed: 2, shape: 'sine' }), sprite: { opacity: 0.8 } }));
  assertSame('rainbow', await both({ mod: M('rainbow_shift', { speed: 120 }) }));
});

test('preset: squash_stretch, orbit_spin, marquee_loop', async () => {
  assertSame('squash', await both({ mod: M('squash_stretch', { amount: 0.3, frequency: 2, damping: 2, repeatEvery: 1.2 }) }));
  assertSame('orbit', await both({ mod: M('orbit_spin', { speedDegPerSec: 90, radius: 40, selfRotate: true, startAngle: 20 }) }));
  assertSame('spin', await both({ mod: M('orbit_spin', { speedDegPerSec: -200, radius: 0, selfRotate: true }) }));
  for (const direction of ['left', 'right', 'up', 'down']) {
    assertSame('marquee ' + direction, await both({ mod: M('marquee_loop', { direction, speed: 700, gap: 40 }), frames: 120 }));
  }
});

test('preset: mouse_tilt_3d, look_at, magnetic follow the pointer', async () => {
  assertSame('tilt', await both({ mod: M('mouse_tilt_3d', { maxTilt: 25, perspective: 600 }), path: HOVER }), ['x', 'y', 'rot', 'sx', 'sy']);
  assertSame('look at mouse', await both({ mod: M('look_at', { rotationOffset: 15 }), path: HOVER }), ['rot']);
  assertSame('look at layer', await both({ mod: M('look_at', { targetLayerId: 'L2' }), extra: [{ id: 'b', name: 'b', x: 100, y: 500 }] }), ['rot']);
  // The old magnet eases a fixed share per frame; the preset is tuned for 60 fps.
  assertSame('magnetic', await both({ mod: M('magnetic', { radius: 150, strength: 0.4, smoothing: 0.2 }), path: HOVER_60, fps: 60, frames: 180 }), ['x', 'y']);
});

test('preset: shake_vibrate and random_wander move by the same amount', async () => {
  for (const axis of ['both', 'x', 'rotation']) {
    const r = await both({ mod: M('shake_vibrate', { intensity: 10, rate: 30, axis }) });
    assertSimilarRange('shake ' + axis, r, axis === 'rotation' ? 'rot' : 'x', axis === 'rotation' ? 0 : 400);
  }
  const fade = await both({ mod: M('shake_vibrate', { intensity: 10, rate: 30, axis: 'x', fadeTime: 1 }), frames: 60 });
  assert.ok(Math.abs(fade.now[fade.now.length - 1].x - 400) < 0.01, 'a fading shake ends at rest');
  const w = await both({ mod: M('random_wander', { radius: 40, speed: 0.8, rotate: 20, seed: 3 }), frames: 240 });
  assertSimilarRange('wander x', w, 'x', 400);
  assertSimilarRange('wander rot', w, 'rot', 0);
});

test('preset: conditions and "멈추면" behave as before', async () => {
  const click = f => ({ x: 400, y: 300, click: f === 10 });
  assertSame('wave after a click', await both({ mod: M('motion_wave', { condition: 'on_click', amplitude: 20, frequency: 1, axis: 'y' }), path: click }));
  for (const onStop of ['hold', 'reset', 'ease']) {
    assertSame('pulse while hovered, ' + onStop, await both({ mod: M('pulse_scale', { condition: 'on_hover', conditionMode: 'while', minScale: 0.7, maxScale: 1.3, speed: 1, onStop, returnTime: 0.5 }), path: HOVER }));
  }
});

test('preset: the module status panel and "disabled by the node graph" still see the preset', async () => {
  const r = await s.page.evaluate(() => {
    const Engine = jspenApp.moduleEngine.constructor;
    const doc = new DocumentModel();
    doc.loadFromData({ name: 't', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'a', name: 'a', type: 'rect', x: 400, y: 300, width: 100, height: 100,
      modules: [{ id: 'm', name: 'm', type: 'motion_wave', enabled: true, params: { condition: 'on_click', amplitude: 20, frequency: 1, axis: 'y' } }] }] }] }, false);
    const eng = new Engine(doc); eng.start();
    const at = { x: 400, y: 300 };
    eng.update(1 / 30, at, at, false, false, null);
    const before = !!(doc.findSpriteById('a').runtime._cond.m && doc.findSpriteById('a').runtime._cond.m.active);
    eng.update(1 / 30, at, at, false, true, at);
    const after = !!doc.findSpriteById('a').runtime._cond.m.active;
    eng.disabledModuleIds = new Set(['m']);
    const y0 = doc.findSpriteById('a').runtime.y;
    for (let i = 0; i < 10; i++) eng.update(1 / 30, at, at, false, false, null);
    return { before, after, moved: doc.findSpriteById('a').runtime.y !== y0 };
  });
  assert.deepEqual(r, { before: false, after: true, moved: false });
});

test('preset: sticky_scroll and scroll_progress follow the page scroll', async () => {
  const scroll = f => ({ x: -500, y: -500, scroll: f * 12 });
  assertSame('sticky', await both({ mod: M('sticky_scroll', { topOffset: 40, maxDistance: 300 }), sprite: { y: 200 }, path: scroll, docHeight: 3000 }));
  for (const [range, outputMode, property, easing] of [['page', 'offset', 'y', 'linear'], ['element', 'absolute', 'opacity', 'easeInOutQuad'], ['page', 'absolute', 'rotation', 'easeOutCubic']]) {
    assertSame(`progress ${range} ${property}`, await both({ mod: M('scroll_progress', { range, outputMode, property, fromValue: 0, toValue: property === 'opacity' ? 1 : -200, easing }),
      sprite: { y: 900 }, path: scroll, docHeight: 3000 }));
  }
});

test('preset: audio_reactive follows the sound level', async () => {
  const level = f => ({ x: -500, y: -500, level: 0.5 + 0.5 * Math.sin(f / 4) });
  for (const property of ['scale', 'y', 'opacity']) {
    assertSame('audio ' + property, await both({ mod: M('audio_reactive', { source: 'document', sensitivity: 1.5, smoothing: 0.3, property, minValue: property === 'y' ? -20 : 0.5, maxValue: property === 'y' ? 20 : 1.2 }),
      path: level, fps: 60, frames: 120 }));
  }
});

test('preset: property_binding copies another sprite', async () => {
  const r = await both({ mod: M('property_binding', { targetSpriteId: 'b', sourceProperty: 'x', targetProperty: 'rotation', factor: 0.5, offset: 10 }),
    extra: [{ id: 'b', name: 'b', x: 100, modules: [{ id: 'bw', type: 'motion_wave', name: 'w', enabled: true, params: { condition: 'always', amplitude: 50, frequency: 1, axis: 'x' } }] }] });
  assertSame('binding', r, ['rot']);
  const none = await both({ mod: M('property_binding', { targetSpriteId: '', targetProperty: 'x' }) });
  assertSame('binding without a source does nothing', none);
});

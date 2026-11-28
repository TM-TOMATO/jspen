// Presets: the narrow modules now run as basic blocks (value links, action
// blocks). Each one is run both ways - the old implementation
// (ModuleEngine.presetsOn = false, code in tests/legacy-modules.js) and the
// preset - and the sprite must look the same on screen at every sampled frame.
'use strict';

const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => {
  server = await startServer();
  s = await openStudio(server.url);
  // The old implementations are not in the studio any more: load them for the comparison.
  await s.page.addScriptTag({ path: path.join(__dirname, 'legacy-modules.js') });
  await s.page.evaluate(() => window.installLegacyModules(jspenApp.moduleEngine.constructor));
});
after(async () => {
  if (s) await s.browser.close();
  if (server) await server.stop();
});

// Runs one module on a sprite (and optional extra sprites) at 30 fps along a
// mouse path, returning what is drawn every 3 frames.
const COMPARE = ({ mod, after = [], sprite = {}, extra = [], frames = 90, fps = 30, docHeight = 600, path, presets }) => {
  const Engine = jspenApp.moduleEngine.constructor;
  Engine.presetsOn = presets;
  const doc = new DocumentModel();
  const base = { type: 'rect', x: 400, y: 300, width: 120, height: 80, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff' };
  doc.loadFromData({ name: 't', width: 800, height: docHeight, layers: [
    { id: 'L2', name: 'L2', sprites: extra.map(o => Object.assign({}, base, o)) },
    { id: 'L', name: 'L', sprites: [Object.assign({ id: 'a', name: 'a' }, base, sprite, { modules: [Object.assign({ id: 'm', name: 'm', enabled: true }, mod), ...after.map((x, i) => Object.assign({ id: 'after' + i, name: 'after', enabled: true }, x))] })] }] }, false);
  doc.viewportHeight = 600;
  const eng = new Engine(doc);
  Engine.playSynth = () => {};
  let lvl = 0;
  const keepLevel = Engine.audioLevel, keepMic = Engine.requestMicrophone, keepCtx = Engine.audioContext;
  Engine.audioLevel = () => lvl; Engine.requestMicrophone = () => {}; Engine.audioContext = () => null;
  const sent = [];
  const emit0 = eng.bus.emitSignal;
  eng.bus.emitSignal = (n, src, pl) => { if (!/^(var_|~)/.test(n)) sent.push(n); emit0(n, src, pl); };
  eng.start();
  const sp = doc.findSpriteById('a');
  const out = [];
  for (let f = 0; f < frames; f++) {
    const pt = path ? path(f) : { x: -500, y: -500, down: false, click: false };
    if (pt.scroll !== undefined) eng.bus.scroll.scrollY = pt.scroll;
    if (pt.level !== undefined) lvl = pt.level;
    eng.bus.keyState = Object.assign({}, pt.keys || {});
    if (pt.wheel) eng.addWheel(pt.wheel);
    if (pt.signal) eng.bus.emitSignal(pt.signal, 'outside');
    eng.update(1 / fps, pt, pt, !!pt.down, !!pt.click, pt.click ? pt : null);
    if (f % 3 === 2) {
      const r = sp.runtime;
      out.push({ f, x: r.x, y: r.y, rot: (r.rotation || 0) + (r.tiltAngle || 0), sx: r.scaleX, sy: r.scaleY, op: Math.max(0, Math.min(1, r.opacity)),
        hue: sp.filters ? (sp.filters.hueRotate || 0) : 0, fill: sp.fill, text: Engine.getText(sp), shown: sp.visible !== false && r.visible !== false,
        stroke: sp.stroke, label: ((sp.modules || []).find(m => m.type === 'text_label') || { params: {} }).params.color, toggle: r.toggleState, counter: r.counterValue,
        trig: !!(r.isTriggered || r.wasTriggered) });
    }
  }
  return { frames: out, signals: sent };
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
  const old = await run(false), now = await run(true);
  return { old: old.frames || old, now: now.frames || now, oldSignals: old.signals, nowSignals: now.signals };
};

const TOL = { x: 1, y: 1, rot: 1, sx: 0.01, sy: 0.01, op: 0.02, hue: 2 };
const rgb = c => { const m = String(c || '').match(/^#([0-9a-f]{6})$/i); if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)); const n = String(c || '').match(/[\d.]+/g); return n ? n.slice(0, 3).map(Number) : [0, 0, 0]; };
function assertSameValues(name, { old, now }, keys) {
  const bad = [];
  old.forEach((o, i) => { for (const k of keys) {
    const a = o[k], b = now[i][k];
    const same = /fill|stroke|label/.test(k) ? rgb(a).every((x, j) => Math.abs(x - rgb(b)[j]) <= 6) : (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 0.01 : a === b);
    if (!same) bad.push(`f${o.f} ${k}: old ${a} new ${b}`);
  } });
  assert.deepEqual(bad.slice(0, 8), [], name);
}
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

const TXT = (text, extra = {}) => Object.assign({ type: 'text', text, width: 300, height: 40 }, extra);
const tally = arr => arr.reduce((m, n) => (m[n] = (m[n] || 0) + 1, m), {});

test('preset: count_up and typewriter write the same text', async () => {
  for (const startOn of ['load', 'visible']) {
    assertSameValues('count up ' + startOn, await both({ mod: M('count_up', { from: 5, to: 1234, duration: 1.2, decimals: 1, prefix: '₩', suffix: '+', separator: true, startOn, easing: 'easeOutCubic' }),
      sprite: TXT('x'), frames: 60 }), ['text']);
  }
  const later = await both({ mod: M('count_up', { from: 0, to: 10, duration: 0.5, startOn: 'visible' }), sprite: TXT('x', { y: 1200 }), docHeight: 2000, path: f => ({ x: -500, y: -500, scroll: f < 30 ? 0 : 900 }), frames: 60 });
  assertSameValues('count up when scrolled into view', later, ['text']);
  assertSameValues('typewriter', await both({ mod: M('typewriter', { charsPerSec: 20, startDelay: 0.2, cursor: '|', loop: false, startOn: 'load' }), sprite: TXT('안녕하세요, 반갑습니다!'), frames: 60 }), ['text']);
  // 60 fps at the default speed (at 30 chars/s and 30 fps one frame is 1-2 characters).
  const loop = await both({ mod: M('typewriter', { charsPerSec: 14, startDelay: 0.1, cursor: '_', loop: true, holdSec: 0.3, startOn: 'load' }), sprite: TXT('ABCDEFGHIJ'), fps: 60, frames: 300 });
  const len = r => r.map(o => o.text.replace(/_$/, '').length);
  const diff = len(loop.old).map((n, i) => Math.abs(n - len(loop.now)[i]));
  assert.ok(Math.max(...diff) <= 1, 'looping typewriter: within one character: ' + diff.join(','));
});

test('preset: entrance_animation for every effect, once and every time', async () => {
  for (const effect of ['fade_up', 'fade_down', 'fade_in', 'slide_left', 'slide_right', 'zoom_in', 'zoom_out', 'rotate_in']) {
    assertSame('entrance ' + effect, await both({ mod: M('entrance_animation', { effect, distance: 50, duration: 0.6, delay: 0.2, easing: 'easeOutCubic', startOn: 'load' }), sprite: { opacity: 0.9 }, frames: 45 }));
  }
  const scroll = f => ({ x: -500, y: -500, scroll: f < 20 ? 0 : f < 50 ? 900 : f < 70 ? 0 : 900 });
  for (const once of [true, false]) {
    assertSame('entrance on scroll, once=' + once, await both({ mod: M('entrance_animation', { effect: 'fade_up', duration: 0.4, startOn: 'visible', once }), sprite: { y: 1200 }, docHeight: 3000, path: scroll, frames: 100 }), ['y', 'op']);
  }
});

test('preset: state_style colours and sizes on hover and press', async () => {
  // 60 fps: the old module eased a share per frame.
  const path = g => { const f = Math.floor(g / 2); return f < 10 ? { x: 50, y: 50 } : f < 30 ? { x: 400, y: 300 } : f < 45 ? { x: 400, y: 300, down: true } : f < 55 ? { x: 400, y: 300 } : { x: 700, y: 500 }; };
  const r = await both({ mod: M('state_style', { hoverFill: '#ff0000', pressFill: '#0000ff', hoverStroke: '#00ff00', hoverTextColor: '#ffff00', hoverScale: 1.1, pressScale: 0.9, transition: 0.2 }),
    sprite: { fill: '#336699', stroke: '#000000', strokeWidth: 2, modules: undefined }, path, fps: 60, frames: 180 });
  assertSame('state style size', r, ['sx', 'sy']);
  assertSameValues('state style colours', r, ['fill', 'stroke']);
  const onlyScale = await both({ mod: M('state_style', { hoverFill: '', pressFill: '', hoverScale: 1.2, transition: 0.1 }), path, fps: 60, frames: 180 });
  assertSame('state style scale only', onlyScale, ['sx', 'sy']);
});

test('preset: keyboard_trigger moves and signals while a key is held', async () => {
  const keys = f => ({ x: -500, y: -500, keys: f < 10 ? {} : f < 30 ? { ArrowRight: true, KeyW: true } : f < 40 ? { Space: true } : {} });
  const r = await both({ mod: M('keyboard_trigger', { targetKey: 'Space', moveSpeed: 4 }), path: keys, frames: 50 });
  assertSame('keyboard move', r, ['x', 'y']);
  const a = tally(r.oldSignals), b = tally(r.nowSignals);
  assert.ok(Math.abs((a.key_Space || 0) - (b.key_Space || 0)) <= 1 && b.key_Space > 0, `key signals: ${JSON.stringify(a)} / ${JSON.stringify(b)}`);
});

test('preset: hover_proximity grows, signals and triggers near the sprite', async () => {
  const path = g => { const f = Math.floor(g / 2); return f < 10 ? { x: 50, y: 50 } : f < 40 ? { x: 400 + 70, y: 300 } : { x: 700, y: 550 }; };
  const r = await both({ mod: M('hover_proximity', { detectionRadius: 20, scaleOnHover: 1.25 }), path, fps: 60, frames: 120 });
  assertSame('hover scale', r, ['sx', 'sy']);
  assert.deepEqual(r.nowSignals.filter(n => /^hover_/.test(n)), r.oldSignals.filter(n => /^hover_/.test(n)));
  assertSameValues('hover trigger flag', r, ['trig']);
});

test('preset: toggle_switch, counter_accumulator, signal_relay, step_sequencer, scene_transition', async () => {
  const clicks = f => ({ x: 400, y: 300, click: f === 5 || f === 20 || f === 23 || f === 40, signal: f === 60 ? 'go' : undefined });
  // Clicks behave as before. A signal now flips the switch once: the old module
  // flipped it again 0.2 s later because a signal stays readable for 0.35 s.
  const tg = await both({ mod: M('toggle_switch', { inputSignal: 'go', initialValue: false }), path: clicks });
  assertSameValues('toggle state', { old: tg.old.filter(o => o.f < 60), now: tg.now.filter(o => o.f < 60) }, ['toggle']);
  assert.deepEqual(tg.nowSignals.filter(n => /^toggle/.test(n)), ['toggle_on', 'toggle_off', 'toggle_on', 'toggle_off']);
  assert.deepEqual(tg.oldSignals.filter(n => /^toggle/.test(n)), ['toggle_on', 'toggle_off', 'toggle_on', 'toggle_off', 'toggle_on']);

  // Same for the counter: one count per signal (the old one counted again every 0.15 s while it lasted).
  const ct = await both({ mod: M('counter_accumulator', { inputSignal: 'go', startVal: 0, stepVal: 2, maxVal: 5 }), sprite: TXT('0'), path: clicks });
  assertSameValues('counter value and text', { old: ct.old.filter(o => o.f < 60), now: ct.now.filter(o => o.f < 60) }, ['counter', 'text']);
  const before60 = list => list.slice(0, list.length);
  assert.equal(ct.nowSignals.filter(n => n === 'counter_tick').length, 4, 'three clicks counted (one ignored) + one signal: ' + ct.nowSignals.join());

  const relay = await both({ mod: M('signal_relay', { inputSignal: 'go', delaySec: 0.3, outputSignal: 'done', action: 'set_filter', targetSpriteId: 'b', filterEffect: 'blur', filterValue: 6 }),
    extra: [{ id: 'b', name: 'b', x: 100 }], path: f => ({ x: -500, y: -500, signal: f === 10 ? 'go' : undefined }), frames: 40 });
  assert.deepEqual(relay.nowSignals.filter(n => n === 'done'), ['done']);
  assert.deepEqual(relay.oldSignals.filter(n => n === 'done'), ['done']);

  const seq = await both({ mod: M('step_sequencer', { stepCount: 3, stepInterval: 0.2, signalPrefix: 'beat_' }), frames: 60 });
  assert.deepEqual(seq.nowSignals.filter(n => /^beat_/.test(n)), seq.oldSignals.filter(n => /^beat_/.test(n)));

  const sc = await both({ mod: M('scene_transition', { fireOn: 'click', action: 'section', targetSpriteId: 'b', transition: 'smooth', duration: 0.6 }), extra: [{ id: 'b', name: 'b', y: 1000 }], path: clicks });
  assert.deepEqual(sc.nowSignals.filter(n => n === 'scene_change').length, sc.oldSignals.filter(n => n === 'scene_change').length);
});

// Widgets: compare every slide / panel / button, not just the module's sprite.
const WIDGET = ({ mod, layers, frames = 150, fps = 30, path, presets }) => {
  const Engine = jspenApp.moduleEngine.constructor;
  Engine.presetsOn = presets;
  const doc = new DocumentModel();
  doc.loadFromData({ name: 't', width: 800, height: 600, layers }, false);
  const host = doc.findSpriteById('host');
  host.modules = [Object.assign({ id: 'm', name: 'm', enabled: true }, mod)];
  const eng = new Engine(doc);
  const sent = [];
  const emit0 = eng.bus.emitSignal;
  eng.bus.emitSignal = (n, src, pl) => { if (!/^(var_|~)/.test(n)) sent.push(n); emit0(n, src, pl); };
  eng.start();
  const out = [];
  for (let f = 0; f < frames; f++) {
    const pt = path ? path(f) : { x: -500, y: -500 };
    eng.update(1 / fps, pt, pt, !!pt.down, !!pt.click, pt.click ? pt : null);
    if (pt.signal) eng.bus.emitSignal(pt.signal, 'outside');
    if (f % 3 === 2) {
      const row = { f };
      for (const l of doc.layers) for (const sp of l.sprites) {
        if (sp.id === 'host') continue;
        const r = sp.runtime, shown = sp.visible !== false && r.visible !== false;
        row[sp.id] = shown ? `${Math.round(r.x)},${Math.round(r.y)},${Math.max(0, Math.min(1, r.opacity)).toFixed(2)},${sp.fill}` : 'hidden';
      }
      out.push(row);
    }
  }
  Engine.presetsOn = true;
  return { frames: out, signals: sent };
};
const widget = async (spec) => {
  const fnPath = spec.path ? spec.path.toString() : null;
  const run = presets => s.page.evaluate(([src, spec, fnPath, presets]) => {
    const f = eval('(' + src + ')');
    return f(Object.assign({}, spec, { path: fnPath ? eval('(' + fnPath + ')') : null, presets }));
  }, [WIDGET.toString(), Object.assign({}, spec, { path: undefined }), fnPath, presets]);
  return { old: await run(false), now: await run(true) };
};
// Same picture: same slides shown, positions within 1px, opacity within 0.03, same fill.
function assertSameWidget(name, { old, now }) {
  const bad = [];
  old.frames.forEach((o, i) => {
    for (const k of Object.keys(o)) {
      if (k === 'f') continue;
      const a = String(o[k]), b = String(now.frames[i][k]);
      if (a === b) continue;
      const pa = a.split(','), pb = b.split(',');
      const close = pa.length === 4 && pb.length === 4 && Math.abs(pa[0] - pb[0]) <= 1 && Math.abs(pa[1] - pb[1]) <= 1 && Math.abs(pa[2] - pb[2]) <= 0.03 && pa[3] === pb[3];
      if (!close) bad.push(`f${o.f} ${k}: old ${a} new ${b}`);
    }
  });
  assert.deepEqual(bad.slice(0, 8), [], name);
}
const box = (id, x, y, extra = {}) => Object.assign({ id, name: id, type: 'rect', x, y, width: 200, height: 120, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff' }, extra);

test('preset: carousel - automatic, click and signals, every transition', async () => {
  const layers = [{ id: 'S', name: 'slides', sprites: [box('s1', 400, 300, { fill: '#ff0000' }), box('s2', 400, 300, { fill: '#00ff00' }), box('s3', 400, 300, { fill: '#0000ff' })] },
    { id: 'H', name: 'host', sprites: [box('host', 400, 300, { fill: 'rgba(0,0,0,0)' })] }];
  const path = f => ({ x: 400, y: 300, click: f === 40 || f === 100, signal: f === 70 ? 'back' : undefined });
  for (const transition of ['fade', 'slide', 'slide_up', 'none']) {
    for (const loop of [true, false]) {
      const r = await widget({ mod: { type: 'carousel', params: { condition: 'always', slidesLayerId: 'S', startIndex: 2, interval: 1, transition, duration: 0.4, loop, clickToAdvance: true, prevSignal: 'back', changeSignal: 'moved' } },
        layers, path, frames: 180 });
      assertSameWidget(`carousel ${transition} loop=${loop}`, r);
      assert.deepEqual(r.now.signals.filter(n => n === 'moved').length, r.old.signals.filter(n => n === 'moved').length, `change signals (${transition}, loop=${loop})`);
    }
  }
});

test('preset: tabs_switch - click and hover pick a panel and colour the button', async () => {
  const layers = [
    { id: 'B', name: 'buttons', sprites: [box('b1', 100, 50, { width: 80, height: 40, fill: '#333333' }), box('b2', 200, 50, { width: 80, height: 40, fill: '#333333' }), box('b3', 300, 50, { width: 80, height: 40, fill: '#333333' })] },
    { id: 'P', name: 'panels', sprites: [box('p1', 400, 300), box('p2', 400, 300), box('p3', 400, 300)] },
    { id: 'H', name: 'host', sprites: [box('host', 700, 550, { width: 20, height: 20 })] }];
  // buttons are listed top to bottom: the last sprite of the layer is number 1
  const click = f => ({ x: f < 30 ? 300 : f < 60 ? 100 : 200, y: 50, click: f === 10 || f === 40 || f === 70 });
  const r = await widget({ mod: { type: 'tabs_switch', params: { condition: 'always', buttonsLayerId: 'B', panelsLayerId: 'P', startIndex: 1, switchOn: 'click', activeFill: '#38bdf8', duration: 0.3, changeSignal: 'tab' } },
    layers, path: click, frames: 100 });
  assertSameWidget('tabs on click', r);
  assert.deepEqual(r.now.signals.filter(n => n === 'tab'), r.old.signals.filter(n => n === 'tab'));
  const hover = f => ({ x: f < 30 ? 100 : f < 60 ? 200 : 300, y: 50 });
  assertSameWidget('tabs on hover', await widget({ mod: { type: 'tabs_switch', params: { condition: 'always', buttonsLayerId: 'B', panelsLayerId: 'P', startIndex: 2, switchOn: 'hover', activeFill: '', duration: 0.2 } },
    layers, path: hover, frames: 90 }));
});

// The value a module passes down, shown as rotation by a value mapper below it.
const SHOW = { type: 'value_remapper', params: { condition: 'always', inputSource: 'stack', mapMode: 'range', inMin: 0, inMax: 360, outMin: 0, outMax: 360, outputProperty: 'rotation', outputMode: 'absolute', clamp: false } };

test('preset: node_math, math_calculate, mouse_position pass the same value', async () => {
  for (const op of ['add', 'subtract', 'multiply', 'divide', 'power', 'min', 'max', 'clamp', 'modulo']) {
    const r = await both({ mod: M('value_remapper', { inputSource: 'time', mapMode: 'range', inMin: 0, inMax: 1, outMin: 0, outMax: 10, outputProperty: 'none', clamp: false }),
      after: [M('node_math', { op, factor: 3, offset: 1 }), SHOW], frames: 30 });
    assertSame('node_math ' + op, r, ['rot']);
  }
  for (const [operation, targetParam] of [['add', 'x'], ['multiply', 'rotation'], ['clamp', 'opacity'], ['lerp', 'y']]) {
    assertSame(`math ${operation} -> ${targetParam}`, await both({ mod: M('math_calculate', { operation, inputA: 0.4, inputB: 300, clampMin: 0, clampMax: 1, targetVal: 100, targetParam }), frames: 9 }));
  }
  const move = f => ({ x: 100 + f * 9, y: 300 });
  const mp = await both({ mod: M('mouse_position', { smoothFactor: 0.2, signalName: 'moving' }), after: [SHOW], path: move, fps: 60, frames: 60 });
  assertSame('mouse speed value', mp, ['rot']);
  assert.ok(mp.nowSignals.includes('moving') && mp.oldSignals.includes('moving'));
});

test('preset: viewport_visibility, timer_interval, scroll_wheel signal and trigger like before', async () => {
  const scroll = f => ({ x: -500, y: -500, scroll: f < 20 ? 0 : f < 40 ? 900 : f < 60 ? 0 : 900 });
  for (const triggerOnce of [false, true]) {
    const r = await both({ mod: M('viewport_visibility', { triggerOnce, signalName: 'seen' }), sprite: { y: 1200 }, docHeight: 3000, path: scroll, frames: 80 });
    assert.deepEqual(r.nowSignals.filter(n => n === 'seen'), r.oldSignals.filter(n => n === 'seen'), 'visible signals, once=' + triggerOnce);
    assertSameValues('triggered while visible, once=' + triggerOnce, r, ['trig']);
  }
  for (const autoStart of [true, false]) {
    const r = await both({ mod: M('timer_interval', { intervalSec: 0.3, autoStart, signalName: 'tick' }), after: [SHOW], frames: 60 });
    assert.deepEqual(r.nowSignals.filter(n => n === 'tick').length, r.oldSignals.filter(n => n === 'tick').length, 'ticks, autoStart=' + autoStart);
    assertSame('tick count, autoStart=' + autoStart, r, ['rot']);
  }
  const wheel = f => ({ x: f < 40 ? 400 : 700, y: 300, wheel: f % 5 === 0 ? (f < 20 ? 100 : -60) : 0 });
  const w = await both({ mod: M('scroll_wheel', { sensitivity: 1.5, minVal: 0, maxVal: 50, startVal: 10 }), after: [SHOW], path: wheel, frames: 60 });
  assertSame('wheel value', w, ['rot']);
  assert.deepEqual(tally(w.nowSignals), tally(w.oldSignals));
});

// ---------------- Expanding a preset into blocks ----------------

test('expanded blocks behave like the preset they came from', async () => {
  const r = await s.page.evaluate(() => {
    const Engine = jspenApp.moduleEngine.constructor;
    const make = (modules, layersExtra = []) => {
      const doc = new DocumentModel();
      doc.loadFromData({ name: 't', width: 800, height: 600, layers: [...layersExtra, { id: 'L', name: 'L', sprites: [{ id: 'a', name: 'a', type: 'text', text: '안녕하세요', x: 400, y: 300, width: 200, height: 80,
        rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#336699', modules }] }] }, false);
      return doc;
    };
    const runDoc = (doc, frames) => {
      const eng = new Engine(doc); eng.start();
      const sp = doc.findSpriteById('a'), out = [];
      for (let f = 0; f < frames; f++) {
        const m = { x: 400 + Math.sin(f / 6) * 60, y: 300 }; eng.update(1 / 30, m, m, false, f === 20, f === 20 ? m : null);
        if (f % 5 === 4) out.push([sp.runtime.x, sp.runtime.y, sp.runtime.rotation, sp.runtime.scaleX, sp.runtime.opacity, Engine.getText(sp), sp.fill].map(v => typeof v === 'number' ? +v.toFixed(2) : v).join('|'));
      }
      return out;
    };
    const cases = {
      motion_wave: { condition: 'always', amplitude: 20, frequency: 1, axis: 'figure8' },
      pulse_scale: { condition: 'on_click', minScale: 0.8, maxScale: 1.2, speed: 2 },
      typewriter: { condition: 'always', charsPerSec: 10, startDelay: 0.1, cursor: '|', loop: false, startOn: 'load' },
      count_up: { condition: 'always', from: 0, to: 500, duration: 1, decimals: 0, startOn: 'load' },
      state_style: { condition: 'always', hoverFill: '#ff0000', pressFill: '', hoverScale: 1.1, transition: 0.2 },
      mouse_tilt_3d: { condition: 'always', maxTilt: 20 }
    };
    const res = {};
    for (const [type, params] of Object.entries(cases)) {
      const mod = { id: 'm', name: type, type, enabled: true, params };
      const a = runDoc(make([JSON.parse(JSON.stringify(mod))]), 60);
      const d2 = make([JSON.parse(JSON.stringify(mod))]);
      const blocks = Engine.expandForEditing(d2, d2.findSpriteById('a').modules[0], d2.findSpriteById('a'));
      d2.findSpriteById('a').modules = blocks;
      // saved and loaded again, like a file
      const d3 = new DocumentModel(); d3.loadFromData(JSON.parse(JSON.stringify(d2.toJSON())), false);
      const b = runDoc(d3, 60);
      res[type] = { same: a.every((x, i) => x === b[i]), first: a.find((x, i) => x !== b[i]) || null, other: b.find((x, i) => x !== a[i]) || null,
        kinds: [...new Set(blocks.map(x => x.type))], noPresetFields: blocks.every(x => x.params.outputProperty !== 'presetParam') };
    }
    return res;
  });
  for (const [type, v] of Object.entries(r)) {
    assert.ok(v.same, `${type}: ${v.first} vs ${v.other}`);
    assert.ok(v.kinds.every(k => ['value_link', 'value_transform', 'action_rules'].includes(k)), type + ': ' + v.kinds);
    assert.ok(v.noPresetFields, type);
  }
});

test('studio: the library lists basic blocks and marks presets; a preset expands from the inspector', async () => {
  const { page } = s;
  await page.evaluate(() => {
    document.querySelectorAll('.jspen-tutorial-offer').forEach(e => e.remove());
    jspenApp.loadProjectFromJSON({ name: 'a', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'b', name: 'b', type: 'rect', x: 300, y: 300, width: 100, height: 100,
      modules: [{ id: 'w', type: 'motion_wave', name: '부유', enabled: true, params: { condition: 'always', amplitude: 10, frequency: 1, axis: 'both' } }] }] }] });
    jspenApp.doc.selectedSpriteId = 'b'; jspenApp.doc.selectedModuleId = null; jspenApp.refreshUI();
    jspenApp.layersUI.showModuleLibraryModal(jspenApp.doc.findSpriteById('b'));
  });
  await page.click('.mod-category-tab[data-cat="basic"]');
  const basic = await page.$$eval('#modalModGrid .ps-module-card', c => c.map(x => x.dataset.key));
  assert.deepEqual(basic.sort(), ['action_rules', 'global_variable', 'photoshop_filter', 'value_link', 'value_remapper', 'value_transform']);
  await page.click('.mod-category-tab[data-cat="motion"]');
  assert.match(await page.$eval('#modalModGrid .ps-module-card[data-key="motion_wave"]', c => c.textContent), /프리셋/);
  await page.click('#closeModal');

  await page.evaluate(() => { jspenApp.doc.selectedModuleId = 'w'; jspenApp.refreshUI(); });
  assert.match(await page.textContent('.jspen-preset-note'), /기본 블록 2개로 동작하는 프리셋/);
  await page.click('#modExpandPreset');
  const mods = await page.evaluate(() => jspenApp.doc.findSpriteById('b').modules.map(m => [m.type, m.params.outputProperty, m.params.outputMode]));
  assert.deepEqual(mods, [['value_link', 'x', 'add'], ['value_link', 'y', 'add']]);
  assert.ok(await page.$('.jspen-action'), 'the first block (its transform list) is selected');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await page.evaluate(() => jspenApp.doc.findSpriteById('b').modules.map(m => m.type)), ['motion_wave'], 'undo brings the preset back');
});

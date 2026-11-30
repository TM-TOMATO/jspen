// Timeline clips: a clip owns its keyframes (slots per sprite), plays from
// the sprite's own values (relative) or as they are (absolute), and is played
// by the clip player module, the action step "클립 재생" or a value link.
// Also: editing a clip on the timeline, moving document keys into a clip,
// and the document timeline driven by the page scroll.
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

const key = (frame, value, ease = 'linear') => ({ frame, value, ease });
const sprite = (id, x, y, modules = [], extra = {}) => Object.assign({ id, name: id, type: 'rect', x, y, width: 60, height: 60, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff', modules }, extra);
const mod = (id, type, params) => ({ id, type, name: type, enabled: true, params });
const doc = (sprites, clips, extra = {}) => Object.assign({ name: 'c', width: 800, height: 600, fps: 30, layers: [{ id: 'L', name: 'L', sprites }], clips }, extra);

// Run a document in a fresh engine at 10 fps. frames: [{ n, at, click, scroll }].
const RUN = ({ data, frames }) => {
  const Engine = jspenApp.moduleEngine.constructor;
  const d = new DocumentModel();
  d.loadFromData(data, false);
  d.viewportHeight = 600;
  const eng = new Engine(d);
  eng.start();
  const out = [];
  let at = { x: -1000, y: -1000 };
  for (const f of frames) {
    if (f.at) at = f.at;
    if (f.scroll !== undefined) eng.bus.scroll.scrollY = f.scroll;
    for (let i = 0; i < (f.n || 1); i++) eng.update(0.1, at, at, false, !!f.click && i === 0, f.click && i === 0 ? at : null);
    out.push(Object.assign(Object.fromEntries(d.layers[0].sprites.map(sp => [sp.id, { x: +sp.runtime.x.toFixed(2), y: +sp.runtime.y.toFixed(2), sx: +sp.runtime.scaleX.toFixed(3) }])),
      { vars: Object.fromEntries(eng.bus.vars) }));
  }
  return out;
};
const run = (data, frames) => s.page.evaluate(RUN, { data, frames });

const bounce = { id: 'bounce', name: '튀어 오르기', length: 30, mode: 'relative', slots: [{ id: 's1', spriteId: 'card0', tracks: { y: [key(0, 0), key(15, -50), key(30, 0)] } }] };

test('one relative clip plays on three cards from where each is, with a delay per card', async () => {
  const data = doc([sprite('ctl', 700, 500, [mod('p', 'clip_player', { condition: 'always', clipId: 'bounce', applyTo: 'name', targetName: 'card', stagger: 0.2, playMode: 'once' })]),
    sprite('card0', 100, 100), sprite('card1', 300, 200), sprite('card2', 500, 300)], [bounce]);
  const r = await run(data, [{ n: 5 }, { n: 20 }]);
  // 0.5 s = frame 15; each card starts 0.2 s (6 frames) after the one before.
  assert.equal(r[0].card0.y, 100 - 50, 'card0 at the top of its bounce');
  assert.equal(r[0].card1.y, 200 - 30, 'card1 6 frames behind');
  assert.equal(r[0].card2.y, 300 - 10, 'card2 12 frames behind');
  for (const [id, y] of [['card0', 100], ['card1', 200], ['card2', 300]]) assert.equal(r[1][id].y, y, id + ' back where it was');
  assert.equal(r[1].card0.x, 100, 'x untouched');
});

test('"while" mode plays forward while hovered and rewinds when the pointer leaves', async () => {
  const grow = { id: 'grow', name: '커지기', length: 15, mode: 'relative', slots: [{ id: 's', spriteId: 'btn', tracks: { scaleX: [key(0, 1), key(15, 1.5)] } }] };
  const data = doc([sprite('btn', 400, 300, [mod('p', 'clip_player', { condition: 'on_hover', clipId: 'grow', applyTo: 'original', playMode: 'while' })], { width: 100, height: 100 })], [grow]);
  const r = await run(data, [{ n: 3 }, { n: 3, at: { x: 400, y: 300 } }, { n: 2, at: { x: -500, y: -500 } }, { n: 10 }]);
  assert.equal(r[0].btn.sx, 1, 'nothing before the hover');
  assert.ok(Math.abs(r[1].btn.sx - 1.3) < 0.04, 'grows while hovered: ' + r[1].btn.sx);
  assert.ok(r[2].btn.sx < r[1].btn.sx && r[2].btn.sx > 1, 'rewinds after: ' + r[2].btn.sx);
  assert.equal(r[3].btn.sx, 1, 'back to the start');
});

test('action blocks: click → clip A (wait) → clip B; "when a clip has ended" fires once', async () => {
  const a = { id: 'A', name: 'A', length: 6, mode: 'relative', slots: [{ id: 'sa', spriteId: 'box', tracks: { x: [key(0, 0), key(6, 30)] } }] };
  const b = { id: 'B', name: 'B', length: 6, mode: 'relative', slots: [{ id: 'sb', spriteId: 'box', tracks: { y: [key(0, 0), key(6, 40)] } }] };
  const data = doc([
    sprite('box', 200, 200, [mod('r', 'action_rules', { condition: 'on_click', repeat: 'once', retrigger: 'restart',
      steps: [{ type: 'play_clip', clipId: 'A', how: 'play', wait: true }, { type: 'play_clip', clipId: 'B', how: 'play', wait: true }, { type: 'add_var', varName: 'done', value: 1 }] })]),
    sprite('ear', 600, 400, [mod('e', 'action_rules', { condition: 'on_clip_end', condClip: 'B', repeat: 'once', retrigger: 'restart', steps: [{ type: 'add_var', varName: 'heard', value: 1 }] })])
  ], [a, b]);
  const r = await run(data, [{ n: 2 }, { at: { x: 200, y: 200 }, click: true }, { n: 1 }, { n: 3 }, { n: 10 }]);
  assert.deepEqual([r[0].box.x, r[0].box.y], [200, 200], 'still before the click');
  assert.ok(r[2].box.x > 200 && r[2].box.y === 200, 'A first: ' + JSON.stringify(r[2].box));
  assert.equal(r[3].box.x, 230, 'A finished and holds');
  assert.ok(r[3].box.y > 200, 'then B: ' + r[3].box.y);
  assert.deepEqual([r[4].box.x, r[4].box.y], [230, 240]);
  assert.equal(r[4].vars.done, 1, 'the block went on after B');
  assert.equal(r[4].vars.heard, 1, 'on_clip_end fired once');
});

test('a value link sets a clip position (scroll → clip) and reads clip progress', async () => {
  const slide = { id: 'slide', name: 'slide', length: 30, mode: 'absolute', slots: [{ id: 's', spriteId: 'hero', tracks: { x: [key(0, 0), key(30, 300)] } }] };
  const data = doc([sprite('hero', 100, 100, [
    mod('l', 'value_link', { condition: 'always', source: 'scroll_progress', steps: [], target: 'self', outputProperty: 'clipPosition', outClipId: 'slide' }),
    mod('g', 'value_link', { condition: 'always', source: 'clip_progress', sourceClipId: 'slide', steps: [], target: 'self', outputProperty: 'var', outVar: 'p' })
  ])], [slide], { height: 1600 });
  const r = await run(data, [{ scroll: 0 }, { scroll: 500 }, { scroll: 1000 }]);
  assert.deepEqual(r.map(f => f.hero.x), [0, 150, 300]);
  assert.equal(r[1].vars.p, 0.5);
});

test('editing a clip: keys go into the clip (relative), the sprite keeps its own place; undo stays in the clip', async () => {
  const out = await s.page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'e', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'a', name: 'a', type: 'rect', x: 100, y: 100, width: 50, height: 50, modules: [] }] }] });
    const d = jspenApp.doc, sp = d.findSpriteById('a');
    const clip = d.addClip('hop', 'relative', 20);
    d.saveState();            // as the timeline's "+ 새 클립" does
    d.editClip(clip.id);
    const total = d.totalFrames;
    d.setFrame(10);
    sp.y = 60;                 // moved on the canvas at frame 10
    d.addKey(sp, 'y', 10, sp.y);
    d.addKey(sp, 'y', 0, 100);
    d.saveState();
    const json = d.toJSON();
    d.setFrame(5);
    const mid = sp.y;
    d.undo();
    const stillEditing = !!d.editingClip;
    d.redo();
    d.editClip(null);
    return { total, saved: json.layers[0].sprites[0].y, tracks: json.clips[0].slots[0].tracks.y, mid, stillEditing, back: d.findSpriteById('a').y, frames: d.totalFrames };
  });
  assert.equal(out.total, 20, 'the ruler is the clip length');
  assert.deepEqual(out.tracks.map(k => [k.frame, k.value]), [[0, 0], [10, -40]], 'relative keys');
  assert.equal(out.saved, 100, 'the file keeps the sprite where it is');
  assert.ok(Math.abs(out.mid - 80) < 0.01, 'frame 5 shows half way (eased): ' + out.mid);
  assert.equal(out.stillEditing, true, 'undo keeps the clip open');
  assert.equal(out.back, 100); assert.equal(out.frames, 100, 'back to the document timeline');
});

test('document keys in a range move into a new clip', async () => {
  const out = await s.page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'r', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'a', name: 'a', type: 'rect', x: 100, y: 100, width: 50, height: 50,
      keyframes: { x: [{ frame: 0, value: 100 }, { frame: 20, value: 200 }, { frame: 40, value: 260 }, { frame: 80, value: 0 }] }, modules: [] }] }] });
    const d = jspenApp.doc;
    const c = d.clipFromRange(['a'], 20, 40, 'mid', 'relative');
    return { left: d.findSpriteById('a').keyframes.x.map(k => k.frame), clip: c.slots[0].tracks.x.map(k => [k.frame, k.value]), len: c.length };
  });
  assert.deepEqual(out.left, [0, 80]);
  assert.deepEqual(out.clip, [[0, 0], [20, 60]]);
  assert.equal(out.len, 20);
});

test('exported website plays clips, and a scroll-driven document timeline follows the page', async () => {
  const exportOf = (data) => s.page.evaluate(d => { jspenApp.loadProjectFromJSON(d); return jspenApp.generateWebsiteHTML(true); }, data);
  // Clip player on three cards.
  const web = await exportOf(doc([sprite('ctl', 700, 500, [mod('p', 'clip_player', { condition: 'always', clipId: 'bounce', applyTo: 'name', targetName: 'card', stagger: 0.2, playMode: 'loop' })]),
    sprite('card0', 100, 100), sprite('card1', 300, 200)], [bounce]));
  const q = await s.browser.newPage({ viewport: { width: 800, height: 600 } });
  const errs = []; q.on('pageerror', e => errs.push(e.message));
  await q.setContent(web);
  let lowest = Infinity;
  for (let i = 0; i < 12; i++) { await q.waitForTimeout(60); lowest = Math.min(lowest, await q.evaluate(() => window.JSPenWebRuntime.model.findSpriteById('card0').runtime.y)); }
  await q.close();
  assert.deepEqual(errs, []);
  assert.ok(lowest < 80, 'card0 bounces in the website: ' + lowest);
  // Scroll-driven timeline.
  const web2 = await exportOf(doc([sprite('a', 100, 100, [], { keyframes: { x: [{ frame: 0, value: 100 }, { frame: 100, value: 500, ease: 'linear' }] } })], [], { height: 1800, timelineDriver: 'scroll', totalFrames: 100 }));
  const p = await s.browser.newPage({ viewport: { width: 800, height: 600 } });
  await p.setContent(web2); await p.waitForTimeout(200);
  const top = await p.evaluate(() => window.JSPenWebRuntime.model.findSpriteById('a').runtime.x);
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(300);
  const bottom = await p.evaluate(() => window.JSPenWebRuntime.model.findSpriteById('a').runtime.x);
  await p.close();
  assert.ok(Math.abs(top - 100) < 1, 'top of the page = frame 0: ' + top);
  assert.ok(Math.abs(bottom - 500) < 1, 'bottom = last frame: ' + bottom);
});

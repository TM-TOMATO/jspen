// Canvas and node graph views (areas: layout.test.js), linked responsive views, the
// "화면 폭이 바뀌면" options, per-property keyframes and motion "멈추면".
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server;
before(async () => { server = await startServer(); });
after(async () => { if (server) await server.stop(); });

async function studio(fn) {
  const s = await openStudio(server.url);
  try { await fn(s); } finally { await s.browser.close(); }
}

const load = (page, layers, extra = {}) => page.evaluate(([l, e]) =>
  jspenApp.loadProjectFromJSON(Object.assign({ name: 't', width: 800, height: 600, layers: l }, e)), [layers, extra]);

test('a new text takes the keys at once, and nothing typed is selected again', async () => {
  const own = await openStudio(server.url);
  try {
    const r = await own.page.evaluate(async () => {
      jspenApp.loadProjectFromJSON({ name: 't', width: 400, height: 300, layers: [{ id: 'L', name: 'L', sprites: [{ id: 't', type: 'text', name: '텍스트', text: '텍스트', x: 200, y: 150, width: 100, height: 30 }] }] });
      jspenApp.editTextSprite(jspenApp.doc.findSpriteById('t'));
      const ta = document.querySelector('.jspen-inline-text-editor'), first = document.activeElement === ta;
      document.execCommand('insertText', false, '가나'); // typed before any timer ran
      await new Promise(f => setTimeout(f, 50));
      document.execCommand('insertText', false, '다');
      const text = ta.value; ta.blur();
      return { first, text, name: jspenApp.doc.findSpriteById('t').name };
    });
    assert.deepEqual(r, { first: true, text: '가나다', name: '가나다' });
  } finally { await own.browser.close(); }
});

test('canvas and nodes: alone or side by side, and which one has the keys', async () => {
  await studio(async ({ page }) => {
    await page.evaluate(() => jspenApp.setEditorView('node'));
    assert.equal(await page.evaluate(() => jspenApp.isNodeMode), true);
    assert.equal(await page.isVisible('#viewportContainer'), false);
    await page.evaluate(() => jspenApp.setEditorView('canvas'));
    assert.equal(await page.evaluate(() => jspenApp.isNodeMode), false);
    assert.equal(await page.isVisible('#nodeEditorContainer'), false);

    await page.click('#workspaceTabs [data-workspace="nodes"]');
    assert.ok(await page.isVisible('#viewportContainer') && await page.isVisible('#nodeEditorContainer'), 'both shown');
    const w = await page.evaluate(() => [document.querySelector('#viewportContainer').offsetWidth, document.querySelector('#nodeEditorContainer').offsetWidth]);
    assert.ok(w[0] > 200 && w[1] > 200, JSON.stringify(w));
    // the area clicked last gets the keys
    await page.click('#nodeGraphArea', { position: { x: 30, y: 30 } });
    assert.equal(await page.evaluate(() => jspenApp.isNodeMode), true);
    await page.mouse.click(...await page.evaluate(() => { const r = document.querySelector('#viewportContainer').getBoundingClientRect(); return [r.left + 20, r.top + 20]; }));
    assert.equal(await page.evaluate(() => jspenApp.isNodeMode), false);

    await page.evaluate(() => { jspenApp.setEditorView('canvas'); document.activeElement?.blur(); });
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => jspenApp.editorView), 'node');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => jspenApp.editorView), 'canvas');
    await page.keyboard.press('Control+PageDown');
    assert.equal(await page.evaluate(() => jspenApp.areas.workspace), 'anim', 'the next workspace');
  });
});

test('+fx stays put when the row is hovered, so a click there never deletes', async () => {
  await studio(async ({ page }) => {
    await load(page, [{ name: 'L', sprites: [{ id: 'a', name: 'A', type: 'rect', x: 100, y: 100, width: 50, height: 50 }] }]);
    const row = '#layersContainer .ps-sprite-sub-item[data-sprite-id="a"]';
    const before = await page.evaluate(r => document.querySelector(r + ' .ps-btn-add-module').getBoundingClientRect().left, row);
    await page.hover(row + ' .ps-sprite-title');
    const after = await page.evaluate(r => document.querySelector(r + ' .ps-btn-add-module').getBoundingClientRect().left, row);
    assert.ok(Math.abs(before - after) < 1, `${before} → ${after}`);
    await page.click(row + ' .ps-btn-add-module');
    await page.waitForSelector('.ps-module-library-overlay:not(.hidden)');
    assert.equal(await page.evaluate(() => jspenApp.doc.layers[0].sprites.length), 1);
  });
});

test('edits carry over to the other views in proportion', async () => {
  await studio(async ({ page }) => {
    await load(page, [{ name: 'L', sprites: [{ id: 'a', name: 'A', type: 'rect', x: 400, y: 300, width: 200, height: 100 }] }], { width: 1440 });
    const r = await page.evaluate(() => {
      const d = jspenApp.doc, sp = () => d.layers[0].sprites[0];
      jspenApp.setView('mobile'); const m0 = { x: sp().x, w: sp().width };
      jspenApp.setView('desktop');
      sp().x += 144; sp().width *= 1.5; sp().visible = false; d.saveState();
      jspenApp.setView('mobile');
      const m1 = { x: sp().x, w: sp().width, visible: sp().visible };
      jspenApp.setView('desktop'); sp().visible = true; d.saveState();
      d.linkViews = false; sp().x += 144; d.saveState();
      jspenApp.setView('mobile'); const m2 = sp().x;
      return { m0, m1, m2 };
    });
    assert.equal(r.m1.x, r.m0.x + 39, '144px of 1440 is 39px of 390');
    assert.equal(r.m1.w, r.m0.w * 1.5);
    assert.equal(r.m1.visible, true, 'showing / hiding stays per view');
    assert.equal(r.m2, r.m1.x, 'unlinked views are left alone');
  });
});

test('layout options: reference sprite, bottom margin, ratio and size', async () => {
  await studio(async ({ page }) => {
    await load(page, [{ id: 'L1', name: 'L', sprites: [
      { id: 'card', name: 'card', type: 'rect', x: 500, y: 200, width: 600, height: 200 },
      { id: 'badge', name: 'badge', type: 'rect', x: 760, y: 120, width: 60, height: 30, pin: 'right', layout: { ref: 'sprite', refId: 'card' } },
      { id: 'foot', name: 'foot', type: 'rect', x: 500, y: 570, width: 300, height: 40, layout: { v: 'bottom', size: 'scale' } },
      { id: 'ratio', name: 'ratio', type: 'rect', x: 300, y: 450, width: 100, height: 40, pin: 'ratio' }
    ] }], { width: 1000 });
    const r = await page.evaluate(() => {
      const d = jspenApp.doc; d.reflowTo(500);
      const g = id => { const s = d.findSpriteById(id); return [Math.round(s.x), Math.round(s.y), Math.round(s.width), Math.round(s.height)]; };
      const card = d.findSpriteById('card');
      return { card: g('card'), cardRight: Math.round(card.x + card.width / 2), badge: g('badge'), foot: g('foot'), ratio: g('ratio'), h: d.height,
        saved: JSON.stringify(d.findSpriteById('badge').toJSON().layout) };
    });
    assert.equal(r.badge[0] + 30, r.cardRight - 10, 'keeps its 10px from the card\'s right edge');
    assert.deepEqual(r.foot.slice(2), [150, 20], 'scaled with the width');
    assert.equal(r.foot[1] + 10, r.h - 10, 'keeps its bottom margin');
    assert.equal(r.ratio[0], 150, '30% stays 30%');
    assert.equal(r.saved, '{"ref":"sprite","refId":"card"}');
  });
});

test('properties are keyed from the inspector; colours blend', async () => {
  await studio(async ({ page }) => {
    await load(page, [{ name: 'L', sprites: [{ id: 'a', name: 'A', type: 'rect', x: 200, y: 200, width: 100, height: 100, fill: '#ff0000' }] }]);
    await page.evaluate(() => { jspenApp.doc.selectedSpriteId = 'a'; jspenApp.refreshUI(); });
    await page.click('.jspen-key-btn[data-key-prop="fill"]');
    assert.equal(await page.textContent('.jspen-key-btn[data-key-prop="fill"]'), '◆');
    const r = await page.evaluate(() => {
      const d = jspenApp.doc, sp = d.findSpriteById('a');
      d.setFrame(20); sp.fill = '#0000ff'; jspenApp.inspector.toggleKey(sp, 'fill', 'set');
      d.setFrame(10);
      jspenApp.timeline.renderTracks();
      const copy = new DocumentModel(); copy.loadFromData(d.toJSON(), false); copy.setFrame(10);
      return { mid: sp.fill, reloaded: copy.findSpriteById('a').fill,
        track: [...document.querySelectorAll('#tlTrackTree .tl-track-name')].some(e => e.textContent === '채우기 색') };
    });
    assert.equal(r.mid, '#800080');
    assert.equal(r.reloaded, '#800080', 'colour keys survive saving');
    assert.ok(r.track, 'the timeline shows the colour channel');
    await page.focus('#inpY');
    await page.keyboard.press('i');
    assert.deepEqual(await page.evaluate(() => jspenApp.doc.findSpriteById('a').keyframes.y.map(k => k.frame)), [10]);
  });
});

test('motions stop the way "멈추면" says; new motion modules run', async () => {
  await studio(async ({ page }) => {
    const r = await page.evaluate(() => {
      const mk = (id, type, params, gate = true) => ({ id, name: id, type: 'rect', x: 400, y: 300, width: 100, height: 50, opacity: 1, modules: [
        ...(gate ? [{ id: id + 'd', type: 'duration_delay', name: 'd', enabled: true, params: { condition: 'always', delay: 0, duration: 0.3 } }] : []),
        { id: id + 'm', type, name: type, enabled: true, params: Object.assign({}, MODULE_REGISTRY[type].defaultParams, params) }] });
      jspenApp.loadProjectFromJSON({ name: 's', width: 800, height: 600, layers: [{ name: 'L', sprites: [
        mk('hold', 'pulse_scale', { minScale: 1.5, maxScale: 1.5, onStop: 'hold' }),
        mk('reset', 'pulse_scale', { minScale: 1.5, maxScale: 1.5, onStop: 'reset' }),
        mk('ease', 'pulse_scale', { minScale: 1.5, maxScale: 1.5, onStop: 'ease', returnTime: 0.4 }),
        mk('wave', 'motion_wave', { amplitude: 30, frequency: 0.25, axis: 'x', onStop: 'reset' }),
        mk('mq', 'marquee_loop', { speed: 600 }, false),
        mk('st', 'sticky_scroll', {}, false)
      ] }] });
      const e = jspenApp.moduleEngine; e.start();
      const rt = id => jspenApp.doc.findSpriteById(id).runtime;
      const step = n => { for (let i = 0; i < n; i++) e.update(1 / 60, { x: -999, y: -999 }, { x: 0, y: 0 }, false, false); };
      step(10); const running = rt('wave').x;
      step(15); const just = { hold: rt('hold').scaleX, reset: rt('reset').scaleX, ease: rt('ease').scaleX, wave: rt('wave').x };
      step(40); const later = { hold: rt('hold').scaleX, ease: rt('ease').scaleX };
      const xs = []; for (let i = 0; i < 12; i++) { step(10); xs.push(rt('mq').x); }
      e.bus.scroll.scrollY = 500; step(1);
      const out = { running, just, later, wrapped: xs.some((x, i) => i && x > xs[i - 1]), sticky: rt('st').y };
      e.active = false;
      return out;
    });
    assert.ok(r.running > 400, 'the wave moved');
    assert.equal(r.just.hold, 1.5);
    assert.equal(r.just.reset, 1);
    assert.ok(r.just.ease > 1 && r.just.ease < 1.5, String(r.just.ease));
    assert.equal(r.just.wave, 400, 'back where it rests');
    assert.equal(r.later.hold, 1.5);
    assert.equal(r.later.ease, 1);
    assert.ok(r.wrapped, 'the marquee comes back in from the other side');
    assert.equal(Math.round(r.sticky), 525, 'stays at the top of the scrolled view');
  });
});

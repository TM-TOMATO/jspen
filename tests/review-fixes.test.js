// Fixes from the December project review: undo in the layers panel, templates
// that replace the document, ids of copies, timeline keys, signal name
// patterns and the file format version.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); });
after(async () => { if (s) await s.browser.close(); if (server) await server.stop(); });

const rect = (id, extra = {}) => Object.assign({ id, name: id, type: 'rect', x: 100, y: 100, width: 50, height: 50, fill: '#ff0000' }, extra);
const load = layers => s.page.evaluate(l => jspenApp.loadProjectFromJSON({ name: 't', width: 800, height: 600, totalFrames: 60, layers: l }), layers);
const clickAct = sel => s.page.evaluate(q => {
  const el = document.querySelector('#layersContainer ' + q);
  if (!el) throw new Error('not in the layers panel: ' + q);
  el.click();
}, sel);

test('layers panel: delete, show/hide and module on/off are undo steps of their own', async () => {
  const { page } = s;
  await load([{ id: 'L', name: 'L', sprites: [
    rect('a', { modules: [{ id: 'm1', type: 'wall_bounce', name: 'm1', enabled: true, params: { condition: 'always' } }] }),
    rect('b')] }]);
  const state = () => page.evaluate(() => {
    const d = jspenApp.doc, a = d.findSpriteById('a');
    return { x: a.x, aVisible: a.visible, b: !!d.findSpriteById('b'), mods: a.modules.map(m => m.enabled), layer: d.layers[0].visible, dirty: jspenApp.isDirty() };
  });
  // An edit made before the panel is used: undo must not take it along.
  await page.evaluate(() => { jspenApp.doc.findSpriteById('a').x = 300; jspenApp.doc.saveState(); jspenApp.refreshUI(); });

  await clickAct('[data-sprite-id="b"] [data-act="delete-sprite"]');
  assert.equal((await state()).b, false);
  await page.evaluate(() => { jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.deepEqual(await state(), { x: 300, aVisible: true, b: true, mods: [true], layer: true, dirty: true });

  await clickAct('[data-sprite-id="a"] [data-act="vis-sprite"]');
  await clickAct('[data-mod-id="m1"] [data-act="toggle-mod"]');
  await clickAct('[data-layer-id="L"] [data-act="vis-layer"]');
  assert.deepEqual(await state(), { x: 300, aVisible: false, b: true, mods: [false], layer: false, dirty: true });
  await page.evaluate(() => { jspenApp.doc.undo(); jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.deepEqual(await state(), { x: 300, aVisible: false, b: true, mods: [true], layer: true, dirty: true });

  await clickAct('[data-mod-id="m1"] [data-act="del-mod"]');
  assert.deepEqual((await state()).mods, []);
  await page.evaluate(() => { jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.deepEqual((await state()).mods, [true]);

  // Hiding something right after opening counts as an unsaved change.
  await load([{ id: 'L', name: 'L', sprites: [rect('a')] }]);
  assert.equal((await state()).dirty, false);
  await clickAct('[data-sprite-id="a"] [data-act="vis-sprite"]');
  assert.equal((await state()).dirty, true);
});

test('opening a template as the project asks before unsaved work is replaced', async () => {
  const { page } = s;
  const tpl = { name: 'tpl', width: 640, height: 480, layers: [{ id: 'T', name: 'T', sprites: [rect('t1')] }] };
  await load([{ id: 'L', name: 'L', sprites: [rect('a')] }]);
  await page.evaluate(() => { jspenApp.doc.findSpriteById('a').x = 321; jspenApp.doc.saveState(); });

  await page.evaluate(t => { window.__applied = jspenApp.templateModal.applyTemplateData(t, false); }, tpl);
  await page.click('#btnStudioModalCancel');
  assert.equal(await page.evaluate(() => window.__applied), false);
  assert.equal(await page.evaluate(() => jspenApp.doc.findSpriteById('a').x), 321, 'cancel keeps the document');
  assert.ok(await page.evaluate(() => jspenApp.doc.history.length > 1), 'and its undo history');

  await page.evaluate(t => { window.__applied = jspenApp.templateModal.applyTemplateData(t, false); }, tpl);
  await page.click('#btnStudioModalOk');
  assert.equal(await page.evaluate(() => window.__applied), true);
  assert.equal(await page.evaluate(() => jspenApp.doc.name), 'tpl');

  // Nothing to lose: no question.
  assert.equal(await page.evaluate(t => jspenApp.templateModal.applyTemplateData(t, false), tpl), true);
  assert.equal(await page.locator('.studio-modal-overlay').count(), 0);

  // The menu's full website template goes the same way.
  await page.evaluate(() => { jspenApp.doc.layers[0].sprites[0].x = 5; jspenApp.doc.saveState(); window.__menu = jspenApp.insertWebsiteTemplate('full_landing'); });
  await page.click('#btnStudioModalCancel');
  await page.evaluate(() => window.__menu);
  assert.equal(await page.evaluate(() => jspenApp.doc.name), 'tpl');
});

test('a template inserted twice gets its own ids, and its links stay inside each copy', async () => {
  const { page } = s;
  const tpl = { name: 'tpl', width: 800, height: 300, fonts: [{ family: 'TplFont', src: 'data:font/woff2;base64,AAAA' }], layers: [{ id: 'T', name: 'T', sprites: [
    rect('btn', { modules: [{ id: 'm1', type: 'action_rules', name: 'go', enabled: true, params: { condition: 'always', steps: [{ type: 'toggle_visible', spriteId: 'panel' }] } }],
      keyframes: { 'mod:m1:duration': [{ frame: 0, value: 1 }, { frame: 10, value: 2 }] } }),
    rect('panel', { targetSpriteId: 'btn' })] }] };
  await load([{ id: 'L', name: 'L', sprites: [rect('a')] }]);
  const r = await page.evaluate(async t => {
    await jspenApp.templateModal.applyTemplateData(t, true);
    await jspenApp.templateModal.applyTemplateData(t, true);
    const d = jspenApp.doc, ids = [];
    for (const l of d.layers) { ids.push(l.id); for (const sp of l.sprites) { ids.push(sp.id); for (const m of sp.modules) ids.push(m.id); } }
    const copies = d.layers.slice(1).map(l => {
      const [btn, panel] = l.sprites, m = btn.modules[0];
      return { step: m.params.steps[0].spriteId === panel.id, back: panel.targetSpriteId === btn.id, tracks: Object.keys(btn.keyframes), track: 'mod:' + m.id + ':duration' };
    });
    return { ids, copies, fonts: d.fonts.map(f => f.family), undo: d.history.length };
  }, tpl);
  assert.equal(new Set(r.ids).size, r.ids.length, 'no id is used twice');
  assert.equal(r.copies.length, 2);
  for (const c of r.copies) {
    assert.ok(c.step && c.back, 'links point at the sprites of the same copy');
    assert.deepEqual(c.tracks, [c.track], 'module keyframes follow the module');
  }
  assert.deepEqual(r.fonts, ['TplFont'], 'the template font comes along once');
});

test('pasted and duplicated sprites keep their module keyframes', async () => {
  const { page } = s;
  await load([{ id: 'L', name: 'L', sprites: [rect('a', {
    modules: [{ id: 'm1', type: 'wall_bounce', name: 'm1', enabled: true, params: { condition: 'always' } }],
    keyframes: { x: [{ frame: 0, value: 0 }], 'mod:m1:speed': [{ frame: 0, value: 1 }, { frame: 10, value: 3 }] } })] }]);
  const r = await page.evaluate(() => {
    const d = jspenApp.doc;
    d.selectedSpriteId = 'a';
    jspenApp.copySelection();
    jspenApp.pasteClipboard();
    const pasted = d.getSelectedSprite();
    d.duplicateLayer('L');
    const dup = d.layers[d.layers.length - 1].sprites[0];
    const view = sp => ({ id: sp.id, mod: sp.modules[0].id, tracks: Object.keys(sp.keyframes).sort() });
    return { orig: view(d.findSpriteById('a')), pasted: view(pasted), dup: view(dup) };
  });
  assert.deepEqual(r.orig, { id: 'a', mod: 'm1', tracks: ['mod:m1:speed', 'x'] });
  for (const c of [r.pasted, r.dup]) {
    assert.notEqual(c.id, 'a');
    assert.notEqual(c.mod, 'm1');
    assert.deepEqual(c.tracks, ['mod:' + c.mod + ':speed', 'x']);
  }
  assert.notEqual(r.pasted.mod, r.dup.mod);
});

test('timeline: a key dragged past another stays in frame order, dropped on one it replaces it', async () => {
  const { page } = s;
  await load([{ id: 'L', name: 'L', sprites: [rect('a', { keyframes: { x: [{ frame: 0, value: 0 }, { frame: 10, value: 100 }, { frame: 20, value: 200 }] } })] }]);
  await page.evaluate(() => {
    jspenApp.areas.setWorkspace('anim');
    jspenApp.doc.selectedSpriteId = 'a';
    jspenApp.refreshUI();
  });
  const g = await page.evaluate(() => {
    const tl = jspenApp.timeline, r = document.querySelector('#tlGridArea').getBoundingClientRect();
    const row = 1 + tl.constructor.trackProps(jspenApp.doc.getSelectedSprite()).indexOf('x');
    return { left: r.left, top: r.top, bottom: r.bottom, width: r.width, fw: tl.frameWidth, y: r.top + (row + 0.5) * tl.rowHeight };
  });
  assert.ok(g.width > 0 && g.y < g.bottom, 'the x track is on screen');
  const at = f => g.left + 12 + f * g.fw;
  const drag = async (from, to) => {
    await page.mouse.move(at(from), g.y);
    await page.mouse.down();
    await page.mouse.move(at(to), g.y, { steps: 5 });
    await page.mouse.up();
  };
  const keys = () => page.evaluate(() => jspenApp.doc.findSpriteById('a').keyframes.x.map(k => [k.frame, k.value]));

  await drag(10, 30);
  assert.deepEqual(await keys(), [[0, 0], [20, 200], [30, 100]]);
  await drag(30, 20);
  assert.deepEqual(await keys(), [[0, 0], [20, 100]]);
  await page.evaluate(() => { jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.deepEqual(await keys(), [[0, 0], [20, 200], [30, 100]]);

  // A file saved with keys out of order (older builds) is put in order when opened.
  await load([{ id: 'L', name: 'L', sprites: [rect('a', { keyframes: { x: [{ frame: 30, value: 3 }, { frame: 5, value: 1 }, { frame: 30, value: 4 }] } })] }]);
  assert.deepEqual(await keys(), [[5, 1], [30, 4]]);
});

test('timeline: every frame of a long animation is on screen', async () => {
  const { page } = s;
  await page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'long', width: 800, height: 600, totalFrames: 900, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'a', name: 'a', type: 'rect', x: 1, y: 1, width: 5, height: 5 }] }] });
    jspenApp.areas.setWorkspace('anim');
    jspenApp.refreshUI();
  });
  const g = await page.evaluate(() => {
    const r = document.querySelector('#tlGridArea').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, fw: jspenApp.timeline.frameWidth };
  });
  assert.ok(g.fw < 10 && 12 + 900 * g.fw <= g.width + 0.5, `900 frames fit in ${g.width}px at ${g.fw}px a frame`);
  await page.mouse.click(g.left + 12 + 900 * g.fw, g.top + 4);
  assert.equal(await page.evaluate(() => jspenApp.doc.currentFrame), 900, 'the last frame can be reached');

  // A short animation keeps the usual 10px a frame.
  await page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'short', width: 800, height: 600, totalFrames: 30, layers: [{ id: 'L', name: 'L', sprites: [] }] });
    jspenApp.refreshUI();
  });
  assert.equal(await page.evaluate(() => jspenApp.timeline.frameWidth), 10);
});

test('signal lists: a name with many placeholders cannot stall the studio, broken steps are dropped', async () => {
  const { page } = s;
  const r = await page.evaluate(() => {
    const UI = jspenApp.inspector.constructor;
    const bad = 'a' + '{a}'.repeat(16) + 'b', long = 'a' + 'x'.repeat(60);
    const doc = { layers: [{ name: 'L', modules: [], sprites: [{ id: 's', name: 's', type: 'rect', modules: [
      { id: 'c', type: 'custom_script', name: 'c', params: { code: `emit('step_{n}'); emit('${bad}'); hasSignal('step_3'); hasSignal('step_'); hasSignal('${long}');` } }] }] }] };
    const t0 = performance.now();
    const cat = UI.linkCatalog(doc);
    const ms = performance.now() - t0;
    const p = UI.namePattern('row_{i}_col_{j}');
    return { ms, step3: cat.signals.get('step_3').out.length, bare: cat.signals.get('step_').out.length, long: cat.signals.get(long).out.length,
      pattern: ['row_1_col_2', 'row__col_2', 'row_1_col_', 'row_1_col_2_col_3', 'xrow_1_col_2'].map(n => p.test(n)) };
  });
  assert.ok(r.ms < 500, `took ${r.ms}ms`);
  assert.equal(r.step3, 1, '"step_{n}" still counts as the sender of "step_3"');
  assert.equal(r.bare, 0, 'a placeholder stands for at least one character');
  assert.equal(r.long, 0);
  assert.deepEqual(r.pattern, [true, false, false, true, false]);

  await load([{ id: 'L', name: 'L', sprites: [rect('a', { modules: [
    { id: 'm', type: 'action_rules', name: 'm', enabled: true, params: { condition: 'always', steps: [null, 7, { type: 'emit', signal: 'done' }] } }] })] }]);
  const steps = await page.evaluate(() => {
    const d = jspenApp.doc;
    d.selectedSpriteId = 'a'; d.selectedModuleId = 'm';
    jspenApp.refreshUI();
    return { n: d.findSpriteById('a').modules[0].params.steps.length, out: jspenApp.inspector.constructor.linkCatalog(d).signals.get('done').out.length };
  });
  assert.deepEqual(steps, { n: 1, out: 1 });
  assert.deepEqual(s.errors, []);
});

test('project files carry a format version; a newer file says so when opened', async () => {
  const { page } = s;
  await load([{ id: 'L', name: 'L', sprites: [rect('a')] }]);
  assert.equal(await page.evaluate(() => jspenApp.doc.toJSON().formatVersion), 2);
  assert.equal(await page.locator('.studio-modal-overlay').count(), 0, 'files without a version open as before');

  assert.equal(await page.evaluate(() => jspenApp.loadProjectFromJSON(Object.assign(jspenApp.doc.toJSON(), { formatVersion: 99 }))), true);
  assert.match(await page.locator('.studio-modal-title').textContent(), /새 버전/);
  await page.click('#btnStudioModalOk');
  assert.equal(await page.evaluate(() => jspenApp.doc.toJSON().formatVersion), 2);
});

test('an inserted template brings the clips, textures and 3D files it uses, once', async () => {
  const { page } = s;
  await load([{ id: 'L', name: 'L', sprites: [rect('a')] }]);
  const r = await page.evaluate(async () => {
    const tex = (id, src) => ({ id, name: id, size: 64, nodes: [{ id: 'i', type: 'image', params: { src } }, { id: 'out', type: 'output' }], links: [{ from: 'i', fromPort: 'col', to: 'out', toPort: 'col' }] });
    const tpl = { name: 't', width: 800, height: 300,
      clips: [{ id: 'c1', name: 'c1' }, { id: 'c2', name: 'unused' }], textures: [tex('t1', 'sprite:pic'), tex('t2', '')],
      models: [{ id: 'm1', name: 'x.obj', format: 'obj', src: 'data:application/octet-stream;base64,dg==' }],
      layers: [{ id: 'T', name: 'T', sprites: [{ id: 'pic', type: 'image', imageUrl: 'data:image/png;base64,AA==' },
        { id: 'f', type: 'rect', fillType: 'texture', fillTexture: 't1', modules: [{ id: 'p', type: 'clip_player', name: 'p', enabled: true, params: { clipId: 'c1' } }] }, { id: 'g', type: 'model3d', model: 'm1' }] }] };
    await jspenApp.templateModal.applyTemplateData(tpl, true);
    await jspenApp.templateModal.applyTemplateData(tpl, true);
    const d = jspenApp.doc;
    return { clips: d.clips.map(c => c.id), tex: d.textures.map(t => t.id), models: [...d.models.keys()], src: d.textures[0].nodes.find(n => n.type === 'image').params.src === 'sprite:' + d.layers[1].sprites[0].id,
      clip: d.layers[2].sprites[1].modules[0].params.clipId };
  });
  assert.deepEqual(r, { clips: ['c1'], tex: ['t1'], models: ['m1'], src: true, clip: 'c1' });
});

test('undo history keeps a picture inside a texture once', async () => {
  const { page } = s;
  const r = await page.evaluate(() => {
    const src = 'data:image/png;base64,' + 'A'.repeat(50000);
    jspenApp.loadProjectFromJSON({ name: 'n', width: 100, height: 100, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'a', type: 'rect', x: 1, fillType: 'texture', fillTexture: 't' }] }],
      textures: [{ id: 't', name: 't', size: 64, nodes: [{ id: 'i', type: 'image', params: { src } }, { id: 'out', type: 'output' }], links: [] }] });
    const d = jspenApp.doc;
    d.findSpriteById('a').x = 9; d.saveState(); d.undo();
    return { biggest: Math.max(...d.history.map(h => h.length)), x: d.findSpriteById('a').x, back: d.textures[0].nodes.find(n => n.id === 'i').params.src === src };
  });
  assert.ok(r.biggest < 20000, 'history entry ' + r.biggest);
  assert.deepEqual([r.x, r.back], [1, true]);
});

// Screen effects: masks, blends, shaders, conditions with a fade, layers and
// the whole screen, old masks, the inspector, and both exports.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); await s.page.evaluate(() => jspenApp.tutorial.markSeen()); });
after(async () => { if (s) await s.browser.close(); if (server) await server.stop(); });

const doc = (sprites, extra = {}, layer = {}) => Object.assign({ name: 't', width: 400, height: 300, backgroundColor: '#000000', transparentBackground: false, layers: [Object.assign({ id: 'L', name: 'L', sprites }, layer)] }, extra);
const rect = (o = {}) => Object.assign({ id: 'a', name: 'a', type: 'rect', x: 200, y: 150, width: 100, height: 100, fill: '#ff0000', strokeWidth: 0 }, o);
const fx = (type, params = {}, more = {}) => Object.assign({ id: 'm_' + type, type, name: type, enabled: true, params }, more);
const load = d => s.page.evaluate(x => jspenApp.loadProjectFromJSON(x), d);
// Draws a document at 1:1 without the studio around it; pixels at the points.
const pixels = (d, points) => s.page.evaluate(([data, pts]) => {
  const m = new DocumentModel(); m.loadFromData(data, false);
  const c = document.createElement('canvas'); c.width = m.width; c.height = m.height;
  const r = new PhotoshopCanvas(c, m); r.panX = r.panY = 0; r.zoom = 1;
  r.render('move');
  return pts.map(([x, y]) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3));
}, [d, points]);
const near = (a, b, tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test('masks: shape of another sprite, gradient, texture brightness, inverse, strength', async () => {
  const base = rect({ id: 'b', type: 'circle', width: 60, height: 60, fill: '#0000ff' });
  const cut = p => pixels(doc([base, rect({ modules: [fx('fx_mask', p)] })]), [[200, 150], [156, 106]]);
  assert.deepEqual(await cut({ source: 'sprite' }), [[255, 0, 0], [0, 0, 0]], 'only inside the circle below');
  assert.deepEqual(await cut({ source: 'sprite', mode: 'out' }), [[0, 0, 255], [255, 0, 0]], 'the circle is cut out');
  const [, half] = await cut({ source: 'sprite', amount: 50 });
  assert.ok(near(half, [128, 0, 0]), 'half strength leaves half outside: ' + half);
  const g = await pixels(doc([rect({ modules: [fx('fx_mask', { source: 'gradient', angle: 0, from: 0, to: 100 })] })]), [[155, 150], [200, 150], [245, 150]]);
  assert.ok(g[0][0] > 230 && near(g[1], [128, 0, 0], 10) && g[2][0] < 25, 'fades along the gradient: ' + JSON.stringify(g));
  const t = await pixels(doc([rect({ modules: [fx('fx_mask', { source: 'texture', texture: 't', use: 'luma' })] })],
    { textures: [{ id: 't', name: 't', size: 64, nodes: [{ id: 'g', type: 'gradient' }, { id: 'out', type: 'output' }], links: [{ from: 'g', fromPort: 'val', to: 'out', toPort: 'col' }] }] }), [[156, 150], [244, 150]]);
  assert.ok(t[0][0] < 30 && t[1][0] > 225, 'dark hides, bright shows: ' + JSON.stringify(t));
  // two sprites that mask each other must not loop
  await pixels(doc([rect({ id: 'p', modules: [fx('fx_mask', { targetSpriteId: 'q' })] }), rect({ id: 'q', modules: [fx('fx_mask', { targetSpriteId: 'p' })] })]), [[0, 0]]);
});

test('masks from older files become mask modules and cut as their names say', async () => {
  const base = rect({ id: 'b', type: 'circle', width: 60, height: 60, fill: '#0000ff' }), old = p => fx('substance_mask', p);
  const see = async sp => pixels(doc([base, rect(sp)]), [[200, 150], [156, 106]]);
  assert.deepEqual(await see({ modules: [old({ maskType: 'clip' })] }), [[255, 0, 0], [0, 0, 0]]);
  assert.deepEqual(await see({ modules: [old({ maskType: 'invert' })] }), [[0, 0, 255], [255, 0, 0]]);
  assert.ok(near((await see({ modules: [old({ maskType: 'white', intensity: 50 })] }))[1], [128, 0, 0]));
  assert.ok(near((await see({ modules: [old({ maskType: 'black', intensity: 70 })] }))[1], [77, 0, 0]));
  assert.deepEqual(await see({ isMask: true, maskMode: 'clip_mask' }), [[255, 0, 0], [0, 0, 0]]);
  const types = await s.page.evaluate(d => { const m = new DocumentModel(); m.loadFromData(d, false); const once = m.toJSON(); const n = new DocumentModel(); n.loadFromData(once, false); return n.layers[0].sprites[0].modules.map(x => x.type); }, doc([rect({ isMask: true, maskMode: 'clip_mask' })]));
  assert.deepEqual(types, ['fx_mask'], 'converted once, also after saving again');
});

test('every effect changes the picture, at any setting, without errors', async () => {
  const r = await s.page.evaluate(() => {
    const out = {}, errors = [];
    const draw = (mods, where) => {
      const m = new DocumentModel(), sp = { id: 'a', type: 'text', text: 'Fx', fontSize: 80, x: 100, y: 100, width: 120, height: 120, fill: '#ffccaa', strokeWidth: 0 };
      m.loadFromData({ name: 'x', width: 200, height: 200, backgroundColor: '#203040', transparentBackground: false, screenModules: where === 'screen' ? mods : [],
        layers: [{ id: 'L', name: 'L', modules: where === 'layer' ? mods : [], sprites: [{ id: 'b', type: 'circle', x: 80, y: 80, width: 90, height: 90, fill: '#ffee88' }, Object.assign(sp, { modules: where === 'sprite' ? mods : [] })] }] }, false);
      const c = document.createElement('canvas'); c.width = c.height = 200;
      const R = new PhotoshopCanvas(c, m); R.panX = R.panY = 0; R.zoom = 1; R.render('move');
      return c.getContext('2d').getImageData(0, 0, 200, 200).data;
    };
    const plain = draw([], 'sprite');
    for (const [type, def] of Object.entries(MODULE_REGISTRY)) {
      if (!type.startsWith('fx_')) continue;
      for (const where of ['sprite', 'layer', 'screen']) {
        if ((type === 'fx_mask' && where !== 'sprite') || (type === 'fx_glow' && where === 'screen')) continue; // need a sprite below; an outline
        const d = draw([{ id: 'm', type, name: type, enabled: true, params: { ...def.defaultParams } }], where);
        let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - plain[i]) + Math.abs(d[i + 1] - plain[i + 1]) + Math.abs(d[i + 2] - plain[i + 2]) > 6) n++;
        out[type + ' ' + where] = n;
      }
      const wild = [{}, ...Object.entries(def.paramOptions || {}).flatMap(([k, o]) => o.map(x => ({ [k]: x[0] }))), ...Object.entries(def.paramRanges || {}).flatMap(([k, [a, b]]) => [{ [k]: a }, { [k]: b }]), Object.fromEntries(Object.keys(def.defaultParams).map(k => [k, 'x'])), Object.fromEntries(Object.keys(def.defaultParams).map(k => [k, null]))];
      for (const w of wild) try { draw([{ id: 'm', type, name: type, enabled: true, params: Object.assign({}, def.defaultParams, w) }], 'sprite'); } catch (e) { errors.push(type + ' ' + JSON.stringify(w) + ' ' + e.message); }
    }
    return { out, errors };
  });
  assert.deepEqual(r.errors, []);
  assert.equal(Object.keys(r.out).length, 30);
  assert.deepEqual(Object.entries(r.out).filter(([, n]) => n < 40), [], 'each one shows');
});

test('an effect waits for its condition and fades in; keys and value links move it', async () => {
  const r = await s.page.evaluate(d => {
    const m = new DocumentModel(); m.loadFromData(d, false);
    const E = jspenApp.moduleEngine.constructor, e = new E(m), sp = m.findSpriteById('a'), seen = [];
    e.start();
    const step = (x, n) => { for (let i = 0; i < n; i++) e.update(0.1, { x, y: 150 }, { x, y: 150 }, false, false, null); seen.push(+(sp.runtime._fxK.m_fx_dissolve).toFixed(2)); };
    step(5, 3); step(200, 5); step(200, 10); step(5, 5);
    return { seen, layer: m.layers[0]._fxK.m_fx_blur, screen: m._screenFx._fxK.m_fx_vignette };
  }, doc([rect({ modules: [fx('fx_dissolve', { condition: 'on_hover', dir: 'in', progress: 100, fade: 1 })] })], { screenModules: [fx('fx_vignette', { condition: 'always' })] }, { modules: [fx('fx_blur', { condition: 'on_hover' })] }));
  assert.deepEqual(r.seen, [0, 0.5, 1, 0.5]);
  assert.deepEqual([r.layer, r.screen], [0, 1]);
});

test('inspector: add an effect to the screen and a layer, change it, undo; keys on a sprite effect', async () => {
  const { page } = s;
  await load(doc([rect({ modules: [fx('fx_blur', { kind: 'mosaic', size: 12 })] })]));
  await page.evaluate(() => jspenApp.selectSprite('a'));
  await page.click('[data-insp-tab="document"]');
  await page.click('[data-fx-where="screen"] [data-fx-act="add"]');
  await page.click('.jspen-menu [data-fx="fx_vignette"]');
  const list = () => page.evaluate(() => (jspenApp.doc.screenModules || []).map(m => [m.type, m.params.amount]));
  assert.deepEqual(await list(), [['fx_vignette', 60]]);
  await page.fill('[data-fx-where="screen"] [data-param-key="amount"]', '90');
  await page.press('[data-fx-where="screen"] [data-param-key="amount"]', 'Enter');
  assert.deepEqual(await list(), [['fx_vignette', 90]]);
  await page.click('[data-fx-where="screen"] [data-fx-act="del"]');
  assert.deepEqual(await list(), []);
  await page.evaluate(() => { document.activeElement?.blur(); });
  await page.keyboard.press('Control+z');
  assert.deepEqual(await list(), [['fx_vignette', 90]], 'undo brings it back');
  await page.click('[data-fx-where="layer"] [data-fx-act="add"]');
  await page.click('.jspen-menu [data-fx="fx_glow"]');
  assert.deepEqual(await page.evaluate(() => jspenApp.doc.layers[0].modules.map(m => m.type)), ['fx_glow']);
  await page.evaluate(() => { jspenApp.selectSprite('a'); jspenApp.doc.selectedModuleId = 'm_fx_blur'; jspenApp.refreshUI(); });
  assert.ok(await page.locator('[data-param-key="size"]').count(), 'settings are shown');
  assert.ok(await page.evaluate(() => !!document.querySelector('#inspectorContainer [data-param-key="size"]').closest('.ps-prop-row').querySelector('button')), 'with a key button');
  assert.deepEqual(s.errors, []);
});

test('both exports: hovering makes a sprite appear through a noise dissolve', async () => {
  const { page } = s;
  await load(doc([rect({ modules: [fx('fx_dissolve', { condition: 'on_hover', dir: 'in', progress: 100, fade: 0.4 })] }), rect({ id: 'w', type: 'text', text: '그림자 글자', x: 200, y: 40, width: 200, height: 40, fill: 'transparent', modules: [fx('fx_glow', { kind: 'shadow', color: '#00ff00' })] })]));
  const out = await page.evaluate(() => [PhotoshopJSExporter.generateHTML(jspenApp.doc), jspenApp.generateWebsiteHTML(true)]);
  for (const [i, html] of out.entries()) {
    const q = await s.browser.newPage({ viewport: { width: 500, height: 400 }, deviceScaleFactor: 1 }), errs = [];
    q.on('pageerror', e => errs.push(e.message));
    await q.setContent(html);
    await q.waitForTimeout(300);
    const box = await q.evaluate(web => { const r = document.querySelector(web ? '[data-sid="a"]' : 'canvas').getBoundingClientRect(); return web ? [r.x + r.width / 2, r.y + r.height / 2] : [r.x + r.width / 2, r.y + r.height / 2]; }, i === 1);
    const red = async () => { const b = (await q.screenshot({ clip: { x: box[0] - 40, y: box[1] - 40, width: 80, height: 80 } })).toString('base64'); return q.evaluate(async u => { const im = new Image(); im.src = 'data:image/png;base64,' + u; await im.decode(); const c = document.createElement('canvas'); c.width = c.height = 80; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, 80, 80).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 200 && d[k + 1] < 40) n++; return n / 6400; }, b); };
    assert.equal(await red(), 0, 'unseen before: ' + i);
    await q.mouse.move(box[0], box[1]);
    await q.waitForTimeout(900);
    assert.ok(await red() > 0.97, 'all there after hovering: ' + i + ' ' + await red());
    if (i === 1) {
      assert.ok((await q.evaluate(() => getComputedStyle(document.querySelector('[data-sid="w"]')).filter + document.querySelector('[data-sid="w"]').innerHTML)).includes('drop-shadow'), 'a shadow is plain CSS');
      assert.equal(await q.locator('[data-sid="w"] canvas').count(), 0, 'the words stay words');
    }
    assert.deepEqual(errs, []);
    await q.close();
  }
});

test('website: screen effects draw one picture while links and words stay usable', async () => {
  const { page } = s;
  await load(doc([rect({ modules: [fx('hyperlink', { url: '#x', target: '_self', trigger: 'click' })] }), rect({ id: 'w', type: 'text', text: '화면 글자', textColor: '#ffffff', x: 200, y: 40, width: 200, height: 40, fill: 'transparent' })], { screenModules: [fx('fx_vignette', { condition: 'always', amount: 100, size: 0 }), fx('fx_grain', { condition: 'always' })] }));
  const q = await s.browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 }), errs = [];
  q.on('pageerror', e => errs.push(e.message));
  await q.setContent(await page.evaluate(() => jspenApp.generateWebsiteHTML(true)));
  await q.waitForTimeout(400);
  const r = await q.evaluate(() => { const c = document.querySelector('canvas.jspen-scene'), x = c.getContext('2d'), px = (a, b) => [...x.getImageData(Math.round(a * c.width / 400), Math.round(b * c.height / 300), 1, 1).data]; return { n: document.querySelectorAll('canvas.jspen-scene').length, mid: px(200, 150), edge: px(156, 106), words: document.querySelector('[data-sid="w"]').textContent, hidden: getComputedStyle(document.querySelector('[data-sid="a"]')).opacity }; });
  assert.deepEqual(errs, []);
  assert.equal(r.n, 1);
  assert.ok(r.mid[0] > r.edge[0] + 20, 'darker away from the middle: ' + JSON.stringify(r));
  assert.ok(r.words.includes('화면 글자'));
  assert.equal(r.hidden, '0');
  await q.close();
  // nothing extra without effects
  await load(doc([rect()]));
  for (const h of await page.evaluate(() => [PhotoshopJSExporter.generateJS(jspenApp.doc), jspenApp.generateWebsiteHTML(true)])) assert.ok(!/class (ScreenFx|GLKit)/.test(h));
});

// Texture nodes: the GPU shader and the CPU fallback draw the same picture,
// files are cleaned, the editor, fills (keys, value links), and both exports.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); await s.page.evaluate(() => jspenApp.tutorial.markSeen()); });
after(async () => { if (s) await s.browser.close(); if (server) await server.stop(); });

const base = (sprites, extra = {}) => Object.assign({ name: 't', width: 400, height: 300, backgroundColor: '#000000', transparentBackground: false, layers: [{ id: 'L', name: 'L', sprites }] }, extra);
const rect = (o = {}) => Object.assign({ id: 'a', name: 'a', type: 'rect', x: 200, y: 150, width: 200, height: 200, strokeWidth: 0 }, o);
const load = d => s.page.evaluate(x => jspenApp.loadProjectFromJSON(x), d);

test('every node and every choice: the shader compiles and matches the CPU version', async () => {
  const r = await s.page.evaluate(() => {
    const { GLKit, TextureGraph, TextureStore } = window.JSPenVisual;
    if (!GLKit.get()) return { gl: false };
    const defs = TextureGraph.defs(), bad = [], N = 48;
    let count = 0;
    const doc = { textures: [], findSpriteById: () => null };
    const check = (label, tex, t = 1.7) => {
      count++;
      doc.textures = [tex];
      const store = new TextureStore(doc);
      store.time = t;
      const gpu = document.createElement('canvas'), cpu = document.createElement('canvas');
      if (!store.paint(GLKit.get(), tex, null, N, {}, gpu)) { bad.push(label + ': does not compile'); return; }
      store.cpu(tex, null, N, {}, cpu);
      const a = gpu.getContext('2d').getImageData(0, 0, N, N).data, b = cpu.getContext('2d').getImageData(0, 0, N, N).data;
      // Edges of hard shapes may fall on either side of a pixel.
      let off = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3])) > 6) off++;
      if (off > N * N * 0.02) bad.push(`${label}: ${off} of ${N * N} pixels differ`);
    };
    for (const [k, e] of Object.entries(TextureGraph.examples())) check('example ' + k, TextureGraph.clean([{ name: k, nodes: e.nodes, links: e.links }])[0]);
    for (const [type, d] of Object.entries(defs)) {
      if (type === 'output' || d.sampler) continue;
      const opts = Object.entries(d.opts || {}), sets = [{}];
      for (const [k, o] of opts) for (const [v] of o.options) sets.push({ [k]: v });
      for (const set of sets) for (const o of d.out) {
        const n = TextureGraph.node, nodes = [n(type, 'n1', 0, 0, set), n('output', 'out', 0, 0), n('noise', 'src', 0, 0, { scale: 4 }), n('mapping', 'map', 0, 0, { rot: 20, sx: 1.4, sy: 1.4, x: -0.2 })], links = [{ from: 'n1', fromPort: o.name, to: 'out', toPort: 'col' }];
        for (const i of d.in) if (i.type === 'vec') links.push({ from: 'map', fromPort: 'vec', to: 'n1', toPort: i.name });
        const first = d.in.find(i => i.type !== 'vec');
        if (first && !d.in.some(i => i.type === 'vec')) links.push({ from: 'src', fromPort: first.type === 'col' ? 'col' : 'val', to: 'n1', toPort: first.name });
        check(`${type} ${JSON.stringify(set)} ${o.name}`, TextureGraph.clean([{ name: 'x', nodes, links }])[0]);
      }
    }
    return { gl: true, bad, count };
  });
  assert.ok(r.gl, 'WebGL 2 in the test browser');
  assert.deepEqual(r.bad, []);
  assert.ok(r.count > 50, 'graphs compared: ' + r.count);
});

test('a texture from a file is cleaned: unknown nodes, unsafe ids, bad numbers, circles', async () => {
  const r = await s.page.evaluate(() => {
    const T = window.JSPenVisual.TextureGraph;
    const [t] = T.clean([{ id: 't', name: 5, size: 1e9, nodes: [{ id: 'a;}evil', type: 'noise' }, { id: 'n1', type: 'constructor' }, { id: 'n2', type: 'noise', params: { scale: 'x', detail: 1e400, rough: 0.2, __proto__: 1 } },
      { id: 'n3', type: 'math', params: { op: 'evil()' } }, { id: 'n4', type: 'ramp', params: { stops: [{ pos: 9, color: '#ffffff' }, { pos: 0, color: 'url(x)' }] } }, { id: 'n5', type: 'math' }],
      links: [{ from: 'n3', fromPort: 'val', to: 'n5', toPort: 'a' }, { from: 'n5', fromPort: 'val', to: 'n3', toPort: 'a' }, { from: 'n2', fromPort: 'nope', to: 'n3', toPort: 'b' }] }]);
    return { ids: t.nodes.map(n => n.id), size: t.size, scale: t.nodes[0].params.scale, detail: t.nodes[0].params.detail, rough: t.nodes[0].params.rough, op: t.nodes[1].params.op, stops: t.nodes[2].params.stops, links: t.links.length,
      junk: [T.clean(null), T.clean('x'), T.clean([null, 3])].map(x => x.length) };
  });
  assert.deepEqual(r.ids, ['n2', 'n3', 'n4', 'n5', 'out']);
  assert.deepEqual([r.size, r.scale, r.detail, r.rough, r.op], [2048, 5, 3, 0.2, 'mul']);
  assert.deepEqual(r.stops, [{ pos: 1, color: '#ffffff' }]);
  assert.equal(r.links, 1, 'the second wire would close a circle');
  assert.deepEqual(r.junk, [0, 0, 0]);
});

test('texture workspace: start from an example, add and wire nodes, undo, use it as a fill', async () => {
  const { page } = s;
  await load(base([rect({ fill: '#ff0000' })]));
  await page.click('#workspaceTabs [data-workspace="textures"]');
  assert.ok(await page.isVisible('.tx-empty'), 'says what to do when there is none');
  await page.click('[data-tx-new="checker"]');
  await page.evaluate(() => { jspenApp.selectSprite('a'); });
  await page.click('[data-tx="apply"]');
  const px = (x, y) => page.evaluate(([a, b]) => { const p = jspenApp.renderer.worldToScreen(a, b); return [...jspenApp.canvas.getContext('2d').getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data]; }, [x, y]);
  assert.deepEqual((await px(112, 62)).slice(0, 3), [255, 255, 255], 'first square');
  assert.deepEqual((await px(137, 62)).slice(0, 3), [39, 39, 42], 'second square');

  // a new node from the menu, wired by dragging from socket to socket
  await page.click('[data-tx="add"]');
  await page.click('.jspen-menu [data-node="invert"]');
  const sock = async (id, dir, port) => { const b = await page.locator(`.tx-node[data-id="${id}"] .tx-sock[data-dir="${dir}"][data-port="${port}"]`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const wire = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 6 }); await page.mouse.up(); };
  await page.evaluate(() => { const t = jspenApp.doc.textures[0].nodes.find(n => n.type === 'invert'); t.x = 60; t.y = 330; jspenApp.textureEditor.render(); jspenApp.textureEditor.fit(); });
  await wire(await sock('c', 'out', 'col'), await sock('n1', 'in', 'c'));
  await wire(await sock('n1', 'out', 'col'), await sock('out', 'in', 'col'));
  assert.deepEqual(await page.evaluate(() => jspenApp.doc.textures[0].links), [{ from: 'c', fromPort: 'col', to: 'n1', toPort: 'c' }, { from: 'n1', fromPort: 'col', to: 'out', toPort: 'col' }]);
  await page.waitForTimeout(60);
  assert.deepEqual((await px(112, 62)).slice(0, 3), [0, 0, 0], 'inverted on the canvas');
  await page.evaluate(() => { document.activeElement?.blur(); });
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => jspenApp.doc.textures[0].links.find(l => l.to === 'out').from), 'c', 'one undo step per wire');
  // a number on a node
  await page.fill('.tx-node[data-id="c"] [data-p="scale"]', '4');
  await page.press('.tx-node[data-id="c"] [data-p="scale"]', 'Tab');
  assert.equal(await page.evaluate(() => jspenApp.doc.textures[0].nodes.find(n => n.id === 'c').params.scale), 4);
  await page.click('#workspaceTabs [data-workspace="layout"]');
  assert.deepEqual(s.errors, []);
});

test('fill settings: keys, repeat, tint; value links read a texture and move one', async () => {
  const { page } = s;
  await load(base([rect({ fillType: 'texture', fillTexture: 't', texMode: 'stretch', texRot: 0, keyframes: { texRot: [{ frame: 0, value: 0 }, { frame: 10, value: 180, ease: 'linear' }] },
    modules: [{ id: 'v', type: 'value_link', name: 'v', enabled: true, params: { condition: 'always', source: 'texture_sample', sourceTexture: 't', sampleX: 0.75, sampleY: 0.5, steps: [], outputProperty: 'x', outputMode: 'set' } },
      { id: 'w', type: 'value_link', name: 'w', enabled: true, params: { condition: 'always', source: 'constant', sourceValue: 3, steps: [], outputProperty: 'texParam', outTexParam: 't/v1/v' } }] })],
  { textures: [{ id: 't', name: 'g', size: 64, nodes: [{ id: 'g1', type: 'gradient' }, { id: 'v1', type: 'value', params: { v: 1 } }, { id: 'out', type: 'output' }], links: [{ from: 'g1', fromPort: 'val', to: 'out', toPort: 'col' }] }] }));
  const r = await page.evaluate(() => {
    const d = jspenApp.doc, sp = d.findSpriteById('a'), px = x => { jspenApp.renderCanvas(); const p = jspenApp.renderer.worldToScreen(x, 150); return jspenApp.canvas.getContext('2d').getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data[0]; };
    d.setFrame(0); const left = px(110), right = px(290);
    d.setFrame(10); const turned = px(110), rot = sp.texRot;
    d.setFrame(0);
    sp.texTint = '#ff0000'; jspenApp.renderCanvas(); const p = jspenApp.renderer.worldToScreen(290, 150), tint = [...jspenApp.canvas.getContext('2d').getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data];
    const E = jspenApp.moduleEngine.constructor, m = new DocumentModel(); m.loadFromData(d.toJSON(), false);
    const e = new E(m); e.start(); e.update(0.1, { x: 0, y: 0 }, { x: 0, y: 0 }, false, false, null);
    return { left, right, turned, rot, tint, x: m.findSpriteById('a').runtime.x, v: m.textures[0].nodes[1].params.v, own: d.textures[0].nodes[1].params.v };
  });
  assert.ok(r.left < 30 && r.right > 225, `dark to light: ${r.left} ${r.right}`);
  assert.equal(r.rot, 180); assert.ok(r.turned > 225, 'turned round by the keys');
  assert.ok(r.tint[0] > 225 && r.tint[1] < 5, 'tinted red: ' + r.tint);
  assert.ok(Math.abs(r.x - 0.75) < 0.01, 'the brightness there drives x: ' + r.x);
  assert.deepEqual([r.v, r.own], [3, 1], 'the link moved the node of the running copy only');
});

test('both exports draw the texture, keep it moving, and stay small without one', async () => {
  const { page } = s;
  const plain = await page.evaluate(() => { jspenApp.loadProjectFromJSON({ name: 'p', width: 400, height: 300, layers: [{ name: 'L', sprites: [{ id: 'a', type: 'rect', x: 200, y: 150, width: 200, height: 200 }] }] }); return [PhotoshopJSExporter.generateJS(jspenApp.doc), jspenApp.generateWebsiteHTML(true)]; });
  for (const out of plain) assert.ok(!/class (GLKit|TextureGraph)/.test(out), 'no texture code');
  const cloud = await page.evaluate(() => { const t = jspenApp.textureEditor.create('cloud'); return JSON.parse(JSON.stringify(t)); });
  cloud.nodes.find(n => n.type === 'time').params.speed = 4;
  await load(base([rect({ fillType: 'texture', fillTexture: cloud.id, texMode: 'cover' }), rect({ id: 'b', type: 'text', text: '구름 글자', width: 300, y: 270, height: 40, fontSize: 30, fillType: 'texture', fillTexture: cloud.id })], { textures: [cloud] }));
  const out = await page.evaluate(() => [PhotoshopJSExporter.generateHTML(jspenApp.doc), jspenApp.generateWebsiteHTML(true)]);
  for (const [i, html] of out.entries()) {
    const q = await s.browser.newPage({ viewport: { width: 500, height: 400 }, deviceScaleFactor: 1 }), errs = [];
    q.on('pageerror', e => errs.push(e.message));
    await q.setContent(html);
    await q.waitForTimeout(400);
    const grab = () => q.evaluate(web => { const c = web ? document.querySelector('[data-sid="a"] canvas.jspen-raster') : document.querySelector('canvas'), d = c.getContext('2d').getImageData(c.width / 2 - 40, c.height / 2 - 40, 80, 80).data; let sum = 0; const set = new Set(); for (let k = 0; k < d.length; k += 4) { sum += d[k + 2]; set.add(d[k]); } return { blue: sum / 6400, tones: set.size, first: [...d.slice(0, 400)] }; }, i === 1);
    const a = await grab();
    await q.waitForTimeout(300);
    const b = await grab();
    assert.deepEqual(errs, []);
    assert.ok(a.blue > 90 && a.tones > 15, `clouds are drawn: ${a.blue} ${a.tones}`);
    assert.notDeepEqual(a.first, b.first, 'they move');
    if (i === 1) assert.equal(await q.textContent('[data-sid="b"] .jspen-sr'), '구름 글자', 'the words stay in the page');
    await q.close();
  }
});

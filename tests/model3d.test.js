// 3D model sprites: reading GLB / glTF / OBJ, the renderer, import, inspector,
// keys and wires, undo without copies of the file, and both exports.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); await s.page.evaluate(() => jspenApp.tutorial.markSeen()); });
after(async () => { if (s) await s.browser.close(); if (server) await server.stop(); });

// 2 x 2 px PNG: red, green / blue, white
const PNG = (() => {
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([l, b, c]); };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0])), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]))), chunk('IEND', Buffer.alloc(0))]);
})();

// A cube with one colour per side (+x red, +z green, -x blue, the rest grey),
// under a parent node that an animation turns by 90 degrees in one second.
function cubeGltf(more = {}) {
  const faces = [[[1, 0, 0], 0], [[0, 0, 1], 1], [[-1, 0, 0], 2], [[0, 0, -1], 3], [[0, 1, 0], 3], [[0, -1, 0], 3]], bufs = [], views = [], accessors = [], prims = [];
  let at = 0;
  const put = (typed, type, comp, extra = {}) => { const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), pad = (4 - b.length % 4) % 4; views.push({ buffer: 0, byteOffset: at, byteLength: b.length }); bufs.push(b, Buffer.alloc(pad)); at += b.length + pad; accessors.push({ bufferView: views.length - 1, componentType: comp, count: typed.length / { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type], type, ...extra }); return accessors.length - 1; };
  for (const [n, mat] of faces) {
    const u = n[1] ? [1, 0, 0] : [n[2], 0, -n[0]], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]], p = [], nn = [];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { p.push(...[0, 1, 2].map(k => n[k] + a * u[k] + b * v[k])); nn.push(...n); }
    prims.push({ attributes: { POSITION: put(new Float32Array(p), 'VEC3', 5126), NORMAL: put(new Float32Array(nn), 'VEC3', 5126), TEXCOORD_0: put(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 'VEC2', 5126) }, indices: put(new Uint16Array([0, 1, 2, 0, 2, 3]), 'SCALAR', 5123), material: mat });
  }
  const times = put(new Float32Array([0, 1]), 'SCALAR', 5126), h = Math.SQRT1_2, quats = put(new Float32Array([0, 0, 0, 1, 0, -h, 0, h]), 'VEC4', 5126);
  views.push({ buffer: 0, byteOffset: at, byteLength: PNG.length }); bufs.push(PNG, Buffer.alloc((4 - PNG.length % 4) % 4)); at += PNG.length + (4 - PNG.length % 4) % 4;
  const flat = c => ({ pbrMetallicRoughness: { baseColorFactor: [...c, 1], metallicFactor: 0, roughnessFactor: 1 } });
  const json = Object.assign({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ children: [1], translation: [5, 0, 0] }, { mesh: 0, scale: [2, 2, 2] }], meshes: [{ primitives: prims }],
    materials: [flat([1, 0, 0]), flat([0, 1, 0]), flat([0, 0, 1]), flat([0.5, 0.5, 0.5])], images: [{ bufferView: views.length - 1, mimeType: 'image/png' }], textures: [{ source: 0 }],
    animations: [{ name: '돌기', samplers: [{ input: times, output: quats }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] }], bufferViews: views, accessors, buffers: [{ byteLength: at }] }, more);
  return { json, bin: Buffer.concat(bufs) };
}
function glb({ json, bin }) {
  let j = Buffer.from(JSON.stringify(json)); j = Buffer.concat([j, Buffer.alloc((4 - j.length % 4) % 4, 32)]);
  const head = Buffer.alloc(12), c1 = Buffer.alloc(8), c2 = Buffer.alloc(8);
  head.writeUInt32LE(0x46546C67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + j.length + bin.length, 8);
  c1.writeUInt32LE(j.length, 0); c1.writeUInt32LE(0x4E4F534A, 4); c2.writeUInt32LE(bin.length, 0); c2.writeUInt32LE(0x004E4942, 4);
  return Buffer.concat([head, c1, j, c2, bin]);
}
const url = b => 'data:application/octet-stream;base64,' + b.toString('base64');
const flatView = { rotX: 0, rotY: 0, rotZ: 0, zoom: 1, fov: 20, lightX: 0, lightY: 0 };
const doc = (o = {}, file = glb(cubeGltf()), format = 'glb', more = {}) => Object.assign({ name: 'm', width: 300, height: 300, backgroundColor: '#000000', transparentBackground: false, models: [{ id: 'cube', name: 'cube.glb', format, src: url(file) }],
  layers: [{ id: 'L', name: 'L', sprites: [Object.assign({ id: 'a', name: '상자', type: 'model3d', model: 'cube', x: 150, y: 150, width: 200, height: 200 }, flatView, o)] }] }, more);
// The strongest colour in the middle of the drawn document.
const look = (d, points = [[150, 150]]) => s.page.evaluate(async ([data, pts]) => {
  const m = new DocumentModel(); m.loadFromData(data, false);
  const c = document.createElement('canvas'); c.width = c.height = 300;
  const r = new PhotoshopCanvas(c, m); r.panX = r.panY = 0; r.zoom = 1;
  r.render('move'); await new Promise(f => setTimeout(f, 60)); r.render('move'); // pictures load in between
  return pts.map(([x, y]) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3));
}, [d, points]);
const main = c => { const i = c.indexOf(Math.max(...c)), rest = c.filter((v, k) => k !== i); return Math.max(...c) - Math.max(...rest) < 40 ? 'grey' : ['red', 'green', 'blue'][i]; };

test('GLB: node positions, materials, turning, animation, perspective box', async () => {
  const at = async o => main((await look(doc(o)))[0]);
  assert.equal(await at({}), 'green', 'front');
  assert.equal(await at({ rotY: -90 }), 'red', 'turned left: the right side comes to the front');
  assert.equal(await at({ rotY: 90 }), 'blue');
  assert.equal(await at({ rotX: 90 }), 'grey', 'top');
  assert.equal(await at({ modelAnim: '돌기', animTime: 0.99 }), 'red', 'the animation turns it too');
  assert.equal(await at({ modelAnim: '돌기', animTime: 1.01 }), 'green', 'and starts over');
  assert.equal(await at({ modelMat: 'color', fill: '#0000ff' }), 'blue', 'one colour');
  const [mid, out, corner] = await look(doc({}), [[150, 150], [55, 55], [90, 150]]);
  assert.deepEqual(out, [0, 0, 0], 'fits inside its box');
  assert.ok(mid[1] > 120 && corner[1] > 100, JSON.stringify([mid, corner]));
});

test('textures: the picture inside the file, and a texture of the document', async () => {
  const g = cubeGltf(); g.json.materials[1] = { pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } };
  const pts = [[115, 115], [185, 115], [115, 185]];
  assert.deepEqual((await look(doc({}, glb(g)), pts)).map(main), ['red', 'green', 'blue'], 'the right way up');
  const tex = { textures: [{ id: 't', name: 't', size: 64, nodes: [{ id: 'g', type: 'gradient' }, { id: 'out', type: 'output' }], links: [{ from: 'g', fromPort: 'val', to: 'out', toPort: 'col' }] }] };
  const [l, , r] = await look(doc({ modelMat: 'texture', fillTexture: 't' }, undefined, 'glb', tex), [[105, 150], [150, 150], [195, 150]]);
  assert.ok(r[0] > l[0] + 60, `dark to light: ${l} ${r}`);
});

test('OBJ and glTF with its data inside; files that cannot be read say why', async () => {
  const obj = 'v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4\nf -4 -3 -2\n';
  assert.equal(main((await look(doc({ modelMat: 'color', fill: '#ff0000' }, Buffer.from(obj), 'obj')))[0]), 'red');
  const g = cubeGltf(); g.json.buffers[0].uri = url(g.bin);
  assert.equal(main((await look(doc({}, Buffer.from(JSON.stringify(g.json)), 'gltf')))[0]), 'green');
  const r = await s.page.evaluate(list => list.map(([src, format]) => { const m = JSPenVisual.Model3D.of({ id: 'x' + Math.random(), src, format }); return m.error || m.notes.join(' '); }), [
    [url(Buffer.from('hello')), 'glb'],
    [url(glb(cubeGltf({ extensionsRequired: ['KHR_draco_mesh_compression'] }))), 'glb'],
    [url(Buffer.from(JSON.stringify(Object.assign({}, cubeGltf().json, { buffers: [{ uri: 'cube.bin', byteLength: 1 }] })))), 'gltf'],
    [url(glb(cubeGltf({ nodes: [{ children: [1, 0] }, { mesh: 0, skin: 0, children: [0] }] }))), 'glb'],
    [url(glb({ json: cubeGltf().json, bin: Buffer.alloc(8) })), 'glb'],
    [url(Buffer.from('v 0 0 0\n')), 'obj']]);
  assert.ok(r[0]); assert.match(r[1], /압축된 모델/); assert.match(r[2], /cube\.bin/); assert.match(r[3], /기본 자세/); assert.ok(r[4]); assert.match(r[5], /면이 없습니다/);
  const cleaned = await s.page.evaluate(() => JSPenVisual.Model3D.clean([null, { id: 'a"b' }, { id: 'ok', format: 'exe', src: 'https://x.y/a.glb', name: 5 }]));
  assert.deepEqual(cleaned, [{ id: 'ok', name: '5', format: 'glb', src: '' }], 'no outside addresses');
});

test('importing: a sprite, inspector values with keys, undo, no file copies in the history', async () => {
  const { page } = s, file = url(glb(cubeGltf()));
  await page.evaluate(() => jspenApp.loadProjectFromJSON({ name: 'n', width: 600, height: 400, layers: [{ name: 'L', sprites: [] }] }));
  await page.evaluate(f => jspenApp.insertModel('내 상자.glb', f), file);
  const sp = () => page.evaluate(() => { const x = jspenApp.doc.getSelectedSprite(false); return x && { type: x.type, name: x.name, rotY: x.rotY, zoom: x.zoom, rotX: x.rotX, keys: x.keyframes.rotY || null }; });
  assert.deepEqual([(await sp()).type, (await sp()).name, (await sp()).rotY], ['model3d', '내 상자', -30]);
  await page.click('[data-insp-tab="sprite"]');
  await page.fill('#inp3_zoom', '1.5'); await page.press('#inp3_zoom', 'Enter');
  assert.equal((await sp()).zoom, 1.5);
  assert.ok(await page.locator('.jspen-key-btn[data-key-prop="rotY"]').count(), 'a key button');
  // Alt + drag on the canvas turns it
  const c = await page.evaluate(() => { const x = jspenApp.doc.getSelectedSprite(false), p = jspenApp.renderer.worldToScreen(x.x + 20, x.y + 20), r = jspenApp.canvas.getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; });
  await page.keyboard.down('Alt');
  await page.mouse.move(...c); await page.mouse.down(); await page.mouse.move(c[0] + 60, c[1] + 20, { steps: 4 }); await page.mouse.up();
  await page.keyboard.up('Alt');
  assert.deepEqual([(await sp()).rotY, (await sp()).rotX], [0, 25]);
  await page.evaluate(() => { document.activeElement?.blur(); });
  await page.keyboard.press('Control+z');
  assert.deepEqual([(await sp()).rotY, (await sp()).zoom], [-30, 1.5], 'one undo step');
  const h = await page.evaluate(() => ({ biggest: Math.max(...jspenApp.doc.history.map(x => x.length)), src: jspenApp.doc.toJSON().models[0].src.length, drawn: !JSPenVisual.Model3D.of(jspenApp.doc.models.get(jspenApp.doc.getSelectedSprite(false).model)).error }));
  assert.ok(h.biggest < h.src, `history entry ${h.biggest}, file ${h.src}`);
  assert.ok(h.drawn);
  // delete it: the saved file no longer carries the model; undo brings both back
  await page.evaluate(() => { jspenApp.deleteSelection ? jspenApp.deleteSelection() : 0; });
  assert.equal(await page.evaluate(() => jspenApp.doc.toJSON().models), undefined);
  await page.evaluate(() => { jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.ok(await page.evaluate(() => jspenApp.doc.toJSON().models[0].src.length > 100));
  assert.deepEqual(s.errors, []);
});

test('scrolling turns the model with one value link, in the studio and both exports', async () => {
  const { page } = s;
  const link = { id: 'v', type: 'value_link', name: 'v', enabled: true, params: { condition: 'always', source: 'scroll_progress', steps: [{ type: 'math', op: 'multiply', k: -90 }], outputProperty: 'rotY', outputMode: 'set' } };
  const tall = doc({ y: 150, modules: [link], alt: '돌아가는 상자' }, undefined, 'glb', { height: 1200 });
  tall.layers[0].sprites.push({ id: 'b', type: 'model3d', model: 'cube', x: 150, y: 1050, width: 200, height: 200, ...flatView, modules: [Object.assign({}, link, { id: 'w' })] });
  await page.evaluate(d => jspenApp.loadProjectFromJSON(d), tall);
  const out = await page.evaluate(() => [PhotoshopJSExporter.generateHTML(jspenApp.doc), jspenApp.generateWebsiteHTML(true)]);
  for (const [i, html] of out.entries()) {
    assert.ok(/class Model3D/.test(html));
    const q = await s.browser.newPage({ viewport: { width: 300, height: 400 }, deviceScaleFactor: 1 }), errs = [];
    q.on('pageerror', e => errs.push(e.message));
    await q.setContent(html);
    await q.waitForTimeout(500);
    const colour = async id => { const y = await q.evaluate(([web, sid]) => { if (web) { const r = document.querySelector(`[data-sid="${sid}"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; } const r = document.querySelector('canvas').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * (sid === 'a' ? 150 : 1050) / 1200]; }, [i === 1, id]);
      const b = (await q.screenshot({ clip: { x: y[0] - 2, y: y[1] - 2, width: 4, height: 4 } })).toString('base64');
      return main(await q.evaluate(async u => { const im = new Image(); im.src = 'data:image/png;base64,' + u; await im.decode(); const c = document.createElement('canvas'), x = c.getContext('2d'); x.drawImage(im, 0, 0); return [...x.getImageData(1, 1, 1, 1).data].slice(0, 3); }, b)); };
    assert.equal(await colour('a'), 'green', 'top of the page, export ' + i);
    await q.evaluate(() => window.scrollTo(0, 1e6));
    await q.waitForTimeout(500);
    assert.equal(await colour('b'), 'red', 'scrolled to the end, export ' + i);
    if (i === 1) assert.equal(await q.getAttribute('[data-sid="a"] canvas', 'aria-label'), '돌아가는 상자');
    assert.deepEqual(errs, []);
    await q.close();
  }
});

test('masks and effects work on a model; other documents carry no 3D code', async () => {
  const d = doc({ modules: [{ id: 'm', type: 'fx_mask', name: 'm', enabled: true, params: { source: 'gradient', angle: 0, from: 49, to: 51 } }] });
  const [l, r] = await look(d, [[110, 150], [190, 150]]);
  assert.ok(l[1] > 100); assert.deepEqual(r, [0, 0, 0]);
  const plain = await s.page.evaluate(() => { jspenApp.loadProjectFromJSON({ name: 'p', width: 300, height: 300, layers: [{ name: 'L', sprites: [{ id: 'a', type: 'rect', x: 100, y: 100 }] }] }); return [PhotoshopJSExporter.generateJS(jspenApp.doc), jspenApp.generateWebsiteHTML(true)]; });
  for (const h of plain) assert.ok(!/class (Model3D|GLKit|ScreenFx)|Model3D\.draw|ScreenFx\.active/.test(h));
});

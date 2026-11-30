// Node graph = document: every wire stands for document data. Drawing or
// cutting a wire edits the modules (order, on/off, conditions, signals,
// value links, settings that follow another node), and the graph is rebuilt
// from the document, so a saved file shows and runs the same connections.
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

// Load a document into the studio and open the node graph.
const OPEN = (data) => {
  const mod = (id, type, p, extra) => Object.assign({ id, type, name: MODULE_REGISTRY[type].name, enabled: true,
    params: Object.assign(JSON.parse(JSON.stringify(MODULE_REGISTRY[type].defaultParams || {})), p || {}) }, extra || {});
  const sprite = (id, name, x, mods) => ({ id, name, type: 'rect', x, y: 300, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff',
    modules: mods.map(m => mod(...m)) });
  jspenApp.loadProjectFromJSON({ name: 'n', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: data.map(d => sprite(...d)) }] });
  jspenApp.doc.selectedSpriteId = data[0][0];
  if (!jspenApp.isNodeMode) jspenApp.toggleNodeMode();
  jspenApp.refreshUI();
};
const open = (data) => s.page.evaluate(OPEN, data);

// Run a copy of the studio document in a fresh engine (10 fps).
const RUN = ({ frames, data }) => {
  const Engine = jspenApp.moduleEngine.constructor;
  const doc = new DocumentModel();
  doc.loadFromData(data || jspenApp.doc.toJSON(), false);
  const eng = new Engine(doc);
  eng.start();
  const out = [];
  for (const f of frames) {
    const at = f.at || { x: -1000, y: -1000 };
    for (let i = 0; i < (f.n || 1); i++) eng.update(0.1, at, at, false, !!f.click && i === 0, f.click && i === 0 ? at : null);
    out.push(Object.fromEntries(doc.layers[0].sprites.map(sp => [sp.name, { x: +sp.runtime.x.toFixed(2), y: +sp.runtime.y.toFixed(2), sx: +sp.runtime.scaleX.toFixed(3),
      params: Object.fromEntries((sp.modules || []).map(m => [m.id, m.params])) }])));
    out[out.length - 1].vars = Object.fromEntries(eng.bus.vars);
  }
  return out;
};
const run = (frames, data) => s.page.evaluate(RUN, { frames, data });
const graph = () => s.page.evaluate(() => {
  const ne = jspenApp.nodeEditor;
  return { nodes: ne.nodes.map(n => n.id), wires: ne.wires.map(w => [w.kind, w.fromNode, w.fromPort, w.toNode, w.toPort].join(' ')) };
});
const reload = () => s.page.evaluate(() => { jspenApp.loadProjectFromJSON(JSON.parse(JSON.stringify(jspenApp.doc.toJSON()))); jspenApp.refreshUI(); });

test('flow wires: cutting one switches the modules above it off (saved), reconnecting and reordering edit the stack', async () => {
  await open([['a', 'A', 200, [['m0', 'pulse_scale'], ['m1', 'motion_wave'], ['m2', 'rainbow_shift']]]]);
  let g = await graph();
  assert.ok(g.wires.includes('flow sp_a Flow node_m0 In') && g.wires.includes('flow node_m2 Out output_master In'), g.wires.join('\n'));
  // Cut m0 → m1: m0 no longer reaches OUTPUT.
  await s.page.evaluate(() => { const ne = jspenApp.nodeEditor; ne.disconnect(ne.wires.find(w => w.fromNode === 'node_m0' && w.toNode === 'node_m1')); });
  await reload();
  const en = () => s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.map(m => [m.id, m.enabled]));
  assert.deepEqual(await en(), [['m0', false], ['m1', true], ['m2', true]], 'saved as switched off');
  g = await graph();
  assert.ok(g.wires.includes('flow sp_a Flow node_m1 In'), 'the chain skips the switched-off module');
  assert.ok(!g.wires.some(w => w.includes('node_m0')), 'the switched-off module has no wires');
  // Reconnect m0 to OUTPUT: on again.
  await s.page.evaluate(() => jspenApp.nodeEditor.connect('node_m0', 'Out', 'output_master', 'In'));
  assert.deepEqual(await en(), [['m0', true], ['m1', true], ['m2', true]]);
  // Sprite → m2: m2 becomes the first module.
  await s.page.evaluate(() => jspenApp.nodeEditor.connect('sp_a', 'Flow', 'node_m2', 'In'));
  assert.deepEqual((await en()).map(x => x[0]), ['m2', 'm0', 'm1']);
  // One undo step per graph edit.
  await s.page.evaluate(() => { jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.deepEqual((await en()).map(x => x[0]), ['m0', 'm1', 'm2']);
});

test('value wires: a sprite property drives another sprite, in the studio and the exported website', async () => {
  await open([['a', 'A', 200, [['w', 'motion_wave', { axis: 'x', amplitude: 50 }]]], ['b', 'B', 600, []]]);
  await s.page.evaluate(() => jspenApp.nodeEditor.connect('sp_a', 'val_x', 'sp_b', 'prop_y'));
  const link = await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.find(m => m.type === 'value_link').params);
  assert.equal(link.source, 'sprite_prop'); assert.equal(link.sourceProp, 'x');
  assert.equal(link.target, 'sprite'); assert.equal(link.targetSpriteId, 'b'); assert.equal(link.outputProperty, 'y');
  const g = await graph();
  const lid = g.nodes.find(n => n.startsWith('node_mod_'));
  assert.ok(g.wires.includes(`value sp_a val_x ${lid} Src`) && g.wires.includes(`value ${lid} Tgt sp_b prop_y`), g.wires.join('\n'));
  const r = await run([{ n: 3 }, { n: 2 }]);
  for (const f of r) assert.ok(Math.abs(f.B.y - f.A.x) < 0.01, `B.y follows A.x (${f.B.y} / ${f.A.x})`);
  assert.notEqual(r[0].A.x, r[1].A.x, 'A moves');
  // Exported website: the same link runs there.
  const web = await s.page.evaluate(() => jspenApp.generateWebsiteHTML(true));
  const q = await s.browser.newPage({ viewport: { width: 800, height: 600 } });
  await q.setContent(web); await q.waitForTimeout(500);
  const ab = await q.evaluate(() => { const m = window.JSPenWebRuntime.model, sp = id => m.findSpriteById(id).runtime; return [sp('a').x, sp('b').y]; });
  await q.close();
  assert.ok(Math.abs(ab[0] - ab[1]) < 0.5, `website: B.y follows A.x (${ab})`);
  // Cutting the target wire stops the output; the link stays as a node.
  await s.page.evaluate(() => { const ne = jspenApp.nodeEditor; ne.disconnect(ne.wires.find(w => w.fromPort === 'Tgt')); });
  assert.equal(await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.find(m => m.type === 'value_link').params.outputProperty), 'none');
});

test('event wires: an event of the same sprite sets the condition; another sprite sends a signal; cutting removes the made sender', async () => {
  const rules = { steps: [{ type: 'add_var', varName: 'n', value: 1 }], repeat: 'once', retrigger: 'restart' };
  await open([['a', 'A', 200, [['r', 'action_rules', Object.assign({ condition: 'always' }, rules)]]], ['b', 'B', 600, [['t', 'action_rules', Object.assign({ condition: 'always' }, rules, { steps: [{ type: 'add_var', varName: 'm', value: 1 }] })]]]]);
  await s.page.evaluate(() => jspenApp.nodeEditor.connect('sp_a', 'evt_on_click', 'node_r', 'When'));
  assert.equal(await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules[0].params.condition), 'on_click');
  // B's block runs when A is clicked.
  await s.page.evaluate(() => { jspenApp.doc.selectedSpriteId = 'b'; jspenApp.refreshUI(); jspenApp.nodeEditor.connect('sp_a', 'evt_on_click', 'node_t', 'When'); });
  const t = await s.page.evaluate(() => jspenApp.doc.findSpriteById('b').modules[0].params);
  assert.equal(t.condition, 'on_signal');
  const helper = await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.find(m => m.wireHelper));
  assert.ok(helper && helper.params.condition === 'on_click' && helper.params.steps[0].signal === t.condSignal, JSON.stringify(helper));
  const g = await graph();
  assert.ok(g.nodes.includes('sp_a') && g.wires.includes(`signal node_${helper.id} Sig node_t When`), 'B shows A, wired by the signal: ' + g.wires.join('\n'));
  const r = await run([{ n: 2 }, { at: { x: 200, y: 300 }, click: true }, { n: 3 }]);
  assert.equal(r[0].vars.m, undefined, 'nothing before the click');
  assert.equal(r[2].vars.m, 1, 'B ran once after A was clicked');
  assert.equal(r[2].vars.n, 1, 'A ran once on its own click');
  // Cut: the condition goes back to always and the made sender is removed.
  await s.page.evaluate(() => { const ne = jspenApp.nodeEditor; ne.disconnect(ne.wires.find(w => w.kind === 'signal')); });
  assert.equal(await s.page.evaluate(() => jspenApp.doc.findSpriteById('b').modules[0].params.condition), 'always');
  assert.equal(await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.some(m => m.wireHelper)), false);
});

test('setting wires follow the other node live, are saved, and keep the last value when cut', async () => {
  await open([['a', 'A', 200, [['m0', 'math_calculate', { inputA: 5, inputB: 7, operation: 'add' }], ['p', 'pulse_scale']]]]);
  await s.page.evaluate(() => jspenApp.nodeEditor.connect('node_m0', 'Result', 'node_p', 'param_speed'));
  await reload();
  const bind = await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules[1].binds);
  assert.deepEqual(bind, { speed: { modId: 'm0' } });
  assert.ok((await graph()).wires.includes('param node_m0 Result node_p param_speed'));
  // Change the source while running: the setting follows.
  const data = await s.page.evaluate(() => jspenApp.doc.toJSON());
  data.layers[0].sprites[0].modules[0].params.inputA = 20;
  const r = await run([{ n: 2 }], data);
  assert.equal(r[0].A.params.p.speed, 27);
  await s.page.evaluate(() => { const ne = jspenApp.nodeEditor; ne.disconnect(ne.wires.find(w => w.kind === 'param')); });
  const after = await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules[1]);
  assert.equal(after.binds, undefined); assert.equal(after.params.speed, 12);
});

test('graph view: positions and the view mode are saved; selected view shows wired sprites; node pick selects the sprite', async () => {
  await open([['a', 'A', 200, []], ['b', 'B', 400, []], ['c', 'C', 600, []]]);
  assert.deepEqual((await graph()).nodes.filter(n => n.startsWith('sp_')), ['sp_a'], 'only the selected sprite');
  await s.page.evaluate(() => { jspenApp.doc.nodeView = 'all'; jspenApp.refreshUI(); });
  assert.deepEqual((await graph()).nodes.filter(n => n.startsWith('sp_')), ['sp_a', 'sp_b', 'sp_c']);
  await s.page.evaluate(() => { jspenApp.doc.nodeView = 'selected'; jspenApp.nodeEditor.connect('sp_a', 'val_x', 'sp_c', 'prop_x'); });
  assert.deepEqual((await graph()).nodes.filter(n => n.startsWith('sp_')), ['sp_a', 'sp_c'], 'C is wired to A');
  // Drag a node: its place is saved with the document.
  const box = await s.page.locator('#sp_c .graph-node-header').boundingBox();
  await s.page.mouse.move(box.x + 20, box.y + 8); await s.page.mouse.down();
  await s.page.mouse.move(box.x + 120, box.y + 68, { steps: 4 }); await s.page.mouse.up();
  const saved = await s.page.evaluate(() => jspenApp.doc.toJSON().nodeLayout.sp_c);
  assert.ok(saved && isFinite(saved.x), JSON.stringify(saved));
  assert.equal(await s.page.evaluate(() => jspenApp.doc.selectedSpriteId), 'c', 'picking C in the graph selects it');
  await reload();
  const pos = await s.page.evaluate(() => { const n = jspenApp.nodeEditor.nodes.find(x => x.id === 'sp_c'); return { x: n.x, y: n.y }; });
  assert.deepEqual(pos, saved);
  await s.page.evaluate(() => jspenApp.toggleNodeMode());
});

// What moves a property: keyframes (key), modules that add to it (add, can
// still be moved) or overwrite it (set, locked on the canvas).
test('value states: inspector and sprite node marks; a drag on an overwritten place is refused with a way out', async () => {
  await open([['a', 'A', 200, [['w', 'motion_wave', { axis: 'x', amplitude: 20 }]]], ['b', 'B', 600, []]]);
  await s.page.evaluate(() => { jspenApp.nodeEditor.connect('sp_a', 'val_x', 'sp_b', 'prop_y'); jspenApp.doc.findSpriteById('a').addKeyframe('opacity', 10, 0.5); });
  const drv = await s.page.evaluate(() => {
    const e = jspenApp.moduleEngine, st = id => Object.fromEntries(Object.entries(e.drivers(jspenApp.doc.findSpriteById(id))).map(([k, v]) => [k, v.state]));
    return { a: st('a'), b: st('b') };
  });
  assert.equal(drv.a.x, 'add', 'a wave adds to x');
  assert.equal(drv.a.opacity, 'key');
  assert.equal(drv.b.y, 'set', 'the link overwrites B.y');
  // Marks: B's node port and B's inspector field.
  await s.page.evaluate(() => { jspenApp.doc.nodeView = 'all'; jspenApp.doc.selectedSpriteId = 'b'; jspenApp.refreshUI(); });
  assert.ok(await s.page.evaluate(() => document.querySelector('#sp_b .graph-port[data-port="prop_y"]').classList.contains('port-drv-set')));
  assert.ok(await s.page.evaluate(() => document.querySelector('#sp_a .graph-port[data-port="prop_x"]').classList.contains('port-drv-add')));
  await s.page.evaluate(() => jspenApp.toggleNodeMode());
  const field = await s.page.evaluate(() => { const i = document.querySelector('[data-key-prop="y"]:not(.jspen-key-btn)'); const f = i && (i.closest('.blender-scrub-group') || i); return f ? [f.classList.contains('drv-set'), f.title] : null; });
  assert.ok(field && field[0] && /B › |A › /.test(field[1]), JSON.stringify(field));
  // Dragging B: refused, B stays; "연결 끊고 직접 값으로" switches the link off.
  const r = await s.page.evaluate(() => {
    const tb = jspenApp.transformBox, b = jspenApp.doc.findSpriteById('b');
    tb.startDrag(b.x, b.y, 'body', b); tb.drag(b.x + 80, b.y + 10); tb.endDrag && tb.endDrag();
    return { x: b.x, modal: !!document.querySelector('.studio-modal-overlay [data-choice]') };
  });
  assert.equal(r.x, 600, 'not moved'); assert.ok(r.modal, 'asks what to do');
  await s.page.click('.studio-modal-overlay [data-choice="0"]');
  const link = await s.page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.find(m => m.type === 'value_link').enabled);
  assert.equal(link, false);
  // A (wave adds to x) can be dragged as usual.
  const ax = await s.page.evaluate(() => { jspenApp.doc.selectedSpriteId = 'a'; const tb = jspenApp.transformBox, a = jspenApp.doc.findSpriteById('a'); tb.startDrag(a.x, a.y, 'body', a); tb.drag(a.x + 50, a.y); return a.x; });
  assert.ok(Math.abs(ax - 250) <= 8, 'moved (snapping aside): ' + ax);
});

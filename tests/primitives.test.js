// Basic blocks that replace scripts: wheel / swipe conditions, variable steps
// in action blocks, and the value mapper's match / near / colour / text modes.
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

// Runs the engine at 10 fps. frames: [{ n, wheel, at: [x, y], down, snap }].
// `wheel` is the wheel delta given on every frame of that group.
const RUN = (spec) => {
  const Engine = jspenApp.moduleEngine.constructor;
  const doc = new DocumentModel();
  doc.loadFromData({ name: 't', width: 800, height: 600, layers: [{ name: 'L', sprites: spec.sprites.map(o => Object.assign(
    { type: 'rect', x: 400, y: 300, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff' }, o)) }] }, false);
  const eng = new Engine(doc);
  const signals = [];
  const emit = eng.bus.emitSignal;
  eng.bus.emitSignal = (n, src, pl) => { if (!/^var_/.test(n)) signals.push(n); emit(n, src, pl); };
  eng.start();
  const snaps = {};
  let at = { x: -1000, y: -1000 };
  const wants = [];
  for (const f of spec.frames) {
    if (f.at) at = { x: f.at[0], y: f.at[1] };
    if (f.wants) wants.push(eng.wantsWheel(at.x, at.y));
    for (let i = 0; i < (f.n || 1); i++) {
      if (f.wheel) eng.addWheel(f.wheel);
      eng.update(0.1, at, at, !!f.down, false, null);
    }
    if (f.snap) {
      const o = {};
      for (const sp of doc.layers[0].sprites) {
        o[sp.name] = { op: +sp.runtime.opacity.toFixed(3), y: +sp.runtime.y.toFixed(1), fill: sp.fill, text: Engine.getText(sp) };
      }
      snaps[f.snap] = { sprites: o, vars: Object.fromEntries([...eng.bus.vars].map(([k, v]) => [k, +(+v).toFixed(4)])) };
    }
  }
  return { snaps, signals, wants };
};
const run = spec => s.page.evaluate(RUN, spec);
const rules = (params, id = 'r') => ({ id, type: 'action_rules', name: '동작', enabled: true,
  params: Object.assign({ condition: 'on_click', repeat: 'once', retrigger: 'restart' }, params) });
const count = (cond, extra = {}) => rules(Object.assign({ condition: cond, steps: [{ type: 'add_var', varName: 'n', value: 1 }] }, extra));

test('wheel: one gesture counts once however many events it sends', async () => {
  const r = await run({
    sprites: [{ name: 'a', modules: [count('on_wheel')] }],
    frames: [
      { n: 10, wheel: 8, snap: 'burst' },            // a trackpad swipe: 1 s of small deltas
      { n: 4 },                                       // a pause
      { n: 1, wheel: 100, snap: 'notch' },           // the next notch is a new gesture
      { n: 1, wheel: -100, snap: 'up' },             // wheel up: not this module
      { n: 5 },
      { n: 2, wheel: 100, snap: 'after' }
    ]
  });
  assert.equal(r.snaps.burst.vars.n, 1);
  assert.equal(r.snaps.notch.vars.n, 2);
  assert.equal(r.snaps.up.vars.n, 2, 'wheel up does not count for "down"');
  assert.equal(r.snaps.after.vars.n, 3);
});

test('wheel: up, any direction, every event, and only over the sprite', async () => {
  const r = await run({
    sprites: [
      { name: 'up', modules: [count('on_wheel', { condWheelDir: 'up', steps: [{ type: 'add_var', varName: 'up', value: 1 }] })] },
      { name: 'any', modules: [count('on_wheel', { condWheelDir: 'any', steps: [{ type: 'add_var', varName: 'any', value: 1 }] })] },
      { name: 'each', modules: [count('on_wheel', { condWheelEach: true, steps: [{ type: 'add_var', varName: 'each', value: 1 }] })] },
      { name: 'over', x: 100, y: 100, modules: [count('on_wheel', { condWheelArea: 'over', steps: [{ type: 'add_var', varName: 'over', value: 1 }] })] }
    ],
    frames: [
      { at: [400, 300], wants: true },
      { n: 3, wheel: 50 },                // down x3 frames: one gesture
      { n: 1, wheel: -50 },               // direction change: a new gesture at once
      { n: 5 },
      { at: [100, 100], wants: true },
      { n: 1, wheel: 50, snap: 's' }
    ]
  });
  assert.deepEqual(r.snaps.s.vars, { up: 1, any: 3, each: 4, over: 1 });
  assert.deepEqual(r.wants, [true, true], 'the wheel goes to the engine (the page does not scroll)');
});

test('wheel: the page keeps scrolling when nothing waits for the wheel there', async () => {
  const r = await run({
    sprites: [{ name: 'over', x: 100, y: 100, modules: [count('on_wheel', { condWheelArea: 'over' })] }],
    frames: [{ at: [600, 500], wants: true }, { at: [100, 100], wants: true }]
  });
  assert.deepEqual(r.wants, [false, true]);
});

test('swipe: direction and minimum distance', async () => {
  const sw = (dir, name) => Object.assign(count('on_swipe', { condSwipeDir: dir, condSwipeMin: 80, steps: [{ type: 'add_var', varName: name, value: 1 }] }), { id: 'sw_' + dir });
  const r = await run({
    sprites: [{ name: 'a', modules: [sw('up', 'up'), sw('left', 'left'), sw('any', 'any')] }],
    frames: [
      { at: [400, 500], down: true }, { at: [400, 450], down: true }, { at: [400, 300], down: true }, { at: [400, 300] },  // up 200px
      { at: [400, 300], down: true }, { at: [360, 300] },                                                                 // left 40px: too short
      { at: [500, 300], down: true }, { at: [300, 310], snap: 's' }                                                       // left 200px
    ]
  });
  assert.deepEqual(r.snaps.s.vars, { up: 1, left: 1, any: 2 });
});

test('variables: animate to a value or to another variable, ending exactly on it', async () => {
  const r = await run({
    sprites: [{ name: 'a', modules: [rules({ condition: 'always', steps: [
      { type: 'set_var', varName: 'target', value: 3 },
      { type: 'animate_var', varName: 'p', toVar: 'target', duration: 1, ease: 'linear' },
      { type: 'animate_var', varName: 'q', to: -2, duration: 0.5, ease: 'easeInOutCubic' }
    ] })] }],
    frames: [{ n: 5, snap: 'half' }, { n: 5, snap: 'p_done' }, { n: 6, snap: 'end' }]
  });
  assert.ok(Math.abs(r.snaps.half.vars.p - 1.5) < 0.31, `p halfway: ${r.snaps.half.vars.p}`);
  assert.equal(r.snaps.p_done.vars.p, 3);
  assert.equal(r.snaps.end.vars.p, 3);
  assert.equal(r.snaps.end.vars.q, -2, 'eased steps end on the target');
});

test('variables: limits, wrapping, comparing with another variable, skipping steps, {name} in signals', async () => {
  const add = (v, extra = {}) => Object.assign({ type: 'add_var', varName: 'i', value: v, limit: true, min: 0, max: 4 }, extra);
  const r = await run({
    sprites: [{ name: 'a', modules: [rules({ condition: 'always', steps: [
      { type: 'set_var', varName: 'i', value: 3 },
      add(5), { type: 'set_var', varName: 'clamped', value: 0 },      // 3 + 5 -> 4
      add(1, { wrap: true }),                                          // 4 + 1 -> 0
      add(-1, { wrap: true }),                                         // 0 - 1 -> 4
      { type: 'emit', signal: 'step_{i}' },
      { type: 'set_var', varName: 'limit', value: 4 },
      { type: 'if_var', varName: 'i', compare: '<', valueVar: 'limit', onFail: 'skip', skip: 1 },
      { type: 'set_var', varName: 'ran', value: 1 },                  // skipped (4 < 4 is false)
      { type: 'set_var', varName: 'after', value: 1 },                // runs
      { type: 'if_var', varName: 'i', compare: '>=', valueVar: 'limit' },
      { type: 'set_var', varName: 'passed', value: 1 },
      { type: 'if_var', varName: 'i', compare: '<', value: 0 },        // stops here
      { type: 'set_var', varName: 'never', value: 1 }
    ] })] }],
    frames: [{ n: 2, snap: 's' }]
  });
  assert.deepEqual(r.snaps.s.vars, { i: 4, clamped: 0, limit: 4, after: 1, passed: 1 });
  assert.ok(r.signals.includes('step_4'), r.signals.join());
});

test('value mapper: same-value and nearness modes, colour and text outputs', async () => {
  const map = (params) => ({ id: 'm' + Math.random(), type: 'value_remapper', name: '매핑', enabled: true,
    params: Object.assign({ condition: 'always', inputSource: 'variable', varName: 'step', outputMode: 'absolute' }, params) });
  const r = await run({
    sprites: [
      { name: 'set', modules: [rules({ condition: 'always', steps: [{ type: 'set_var', varName: 'step', value: 2 }] })] },
      { name: 'dot1', modules: [map({ mapMode: 'match', matchValue: 1, outMin: 0.3, outMax: 1, outputProperty: 'opacity' })] },
      { name: 'dot2', modules: [map({ mapMode: 'match', matchValue: 2, outMin: 0.3, outMax: 1, outputProperty: 'opacity' })] },
      { name: 'near', modules: [map({ mapMode: 'near', matchValue: 3, nearWidth: 2, outMin: 0, outMax: 1, outputProperty: 'opacity' })] },
      { name: 'color', modules: [map({ inMin: 0, inMax: 4, outputProperty: 'fill', outColorMin: '#000000', outColorMax: '#ffffff' })] },
      { name: 'label', type: 'text', text: '', modules: [map({ inMin: 0, inMax: 4, outMin: 0, outMax: 100, outputProperty: 'text', textDecimals: 1, textPrefix: '진행 ', textSuffix: '%' })] }
    ],
    frames: [{ n: 2, snap: 's' }]
  });
  const sp = r.snaps.s.sprites;
  assert.equal(sp.dot1.op, 0.3);
  assert.equal(sp.dot2.op, 1);
  assert.equal(sp.near.op, 0.5, '1 away of 2 -> half');
  assert.match(sp.color.fill.replace(/\s/g, ''), /^rgba?\(12[78],12[78],12[78](,1)?\)$/i, sp.color.fill);
  assert.equal(sp.label.text, '진행 50.0%');
});

// ---------------- In the studio ----------------

test('studio: the wheel and swipe conditions and the new steps are editable', async () => {
  const { page } = s;
  await page.evaluate(() => {
    document.querySelectorAll('.jspen-tutorial-offer').forEach(e => e.remove());
    jspenApp.loadProjectFromJSON({ name: 'a', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'b', name: 'b', type: 'rect', x: 300, y: 300, width: 100, height: 100,
      modules: [{ id: 'r', type: 'action_rules', name: '동작', enabled: true, params: { condition: 'on_click', steps: [] } }] }] }] });
    jspenApp.doc.selectedSpriteId = 'b'; jspenApp.doc.selectedModuleId = 'r'; jspenApp.refreshUI();
  });
  await page.selectOption('#modCond', 'on_wheel');
  assert.match(await page.textContent('#modCondSummary'), /휠을 아래로 굴리면 \(한 번 굴릴 때마다 한 번\)/);
  await page.selectOption('#modCondWheelDir', 'up');
  await page.selectOption('#modCondWheelArea', 'over');
  assert.match(await page.textContent('#modCondSummary'), /이 스프라이트 위에서 휠을 위로 굴리면/);
  await page.selectOption('#modCond', 'on_swipe');
  await page.fill('#modCondSwipeMin', '120'); await page.press('#modCondSwipeMin', 'Enter');
  assert.match(await page.textContent('#modCondSummary'), /위로 120px 이상 밀면/);

  // animate_var: the number target hides once another variable is the target
  await page.selectOption('#actAddStep', 'animate_var');
  const fields = () => page.$$eval('.jspen-action [data-param-key]', els => els.map(e => e.dataset.paramKey));
  assert.deepEqual(await fields(), ['varName', 'toVar', 'to', 'duration', 'ease']);
  await page.evaluate(() => { const st = jspenApp.doc.findSpriteById('b').modules[0].params.steps[0]; st.varName = 'p'; st.toVar = 'step'; jspenApp.refreshUI(); });
  assert.deepEqual(await fields(), ['varName', 'toVar', 'duration', 'ease']);
  assert.match(await page.textContent('.jspen-action-sum'), /'p'을\(를\) 'step' 값까지 천천히 · 1초/);

  // add_var: limit fields appear when the limit is switched on
  await page.selectOption('#actAddStep', 'add_var');
  const second = () => page.$$eval('.jspen-action:nth-child(2) [data-param-key]', els => els.map(e => e.dataset.paramKey));
  assert.deepEqual(await second(), ['varName', 'value', 'limit']);
  await page.check('.jspen-action:nth-child(2) [data-param-key="limit"]');
  assert.deepEqual(await second(), ['varName', 'value', 'limit', 'min', 'max', 'wrap']);

  // value mapper: fields follow the mode and the output
  await page.evaluate(() => {
    const sp = jspenApp.doc.findSpriteById('b');
    sp.modules.push({ id: 'm', type: 'value_remapper', name: '매핑', enabled: true, params: Object.assign({}, MODULE_REGISTRY.value_remapper.defaultParams) });
    jspenApp.doc.selectedModuleId = 'm'; jspenApp.refreshUI();
  });
  const mf = () => page.$$eval('[data-param-key]', els => els.filter(e => !e.closest('#modCondSection')).map(e => e.dataset.paramKey));
  assert.ok((await mf()).includes('inMin') && !(await mf()).includes('matchValue'));
  await page.selectOption('[data-param-key="mapMode"]', 'match');
  assert.ok((await mf()).includes('matchValue') && !(await mf()).includes('inMin'));
  await page.selectOption('[data-param-key="outputProperty"]', 'fill');
  const f = await mf();
  assert.ok(f.includes('outColorMin') && !f.includes('outMin') && !f.includes('outputMode'), f.join());
});

// The wheel-driven step page of the prototype, without any script: two action
// blocks (wheel down / up), a variable eased toward the step, value mappers.
const STEP_DOC = (() => {
  const map = (id, from, to, prop, a, b) => ({ id, type: 'value_remapper', name: '매핑', enabled: true,
    params: { condition: 'always', inputSource: 'variable', varName: 'p', mapMode: 'range', inMin: from, inMax: to, outMin: a, outMax: b, outputProperty: prop, outputMode: 'absolute', clamp: true } });
  const step = (dir) => ({ id: 'wheel_' + dir, type: 'action_rules', name: '휠 ' + dir, enabled: true, params: {
    condition: 'on_wheel', condWheelDir: dir, repeat: 'once', retrigger: 'ignore', steps: [
      { type: 'if_var', varName: 'step', compare: dir === 'down' ? '<' : '>', value: dir === 'down' ? 3 : 0 },
      { type: 'add_var', varName: 'step', value: dir === 'down' ? 1 : -1, limit: true, min: 0, max: 3 },
      { type: 'emit', signal: 'step_{step}' },
      { type: 'animate_var', varName: 'p', toVar: 'step', duration: 0.6, ease: 'easeInOutCubic' },
      { type: 'wait', seconds: 0.1 }] } });
  const dot = i => ({ id: 'dot' + i, name: 'dot' + i, type: 'circle', x: 770, y: 200 + i * 40, width: 12, height: 12, fill: '#ffffff', opacity: 0.3,
    modules: [{ id: 'dm' + i, type: 'value_remapper', name: '점', enabled: true, params: { condition: 'always', inputSource: 'variable', varName: 'step',
      mapMode: 'match', matchValue: i, outMin: 0.3, outMax: 1, outputProperty: 'opacity', outputMode: 'absolute' } }] });
  return { name: 'steps', width: 800, height: 450, backgroundColor: '#101020', transparentBackground: false, layers: [{ id: 'L', name: 'L', sprites: [
    { id: 'ui', name: 'ui', type: 'rect', x: 400, y: 380, width: 200, height: 50, fill: '#f0d080', modules: [map('m1', 0, 1, 'opacity', 1, 0)] },
    { id: 'water', name: 'water', type: 'rect', x: 400, y: 700, width: 800, height: 450, fill: '#3050a0', modules: [map('m2', 1, 2, 'y', 700, 225)] },
    { id: 'title', name: 'title', type: 'rect', x: 400, y: 200, width: 300, height: 60, fill: '#ffffff', opacity: 0, modules: [map('m3', 2, 3, 'opacity', 0, 1)] },
    { id: 'catcher', name: 'catcher', type: 'rect', x: 400, y: 225, width: 800, height: 450, fill: 'rgba(0,0,0,0)', modules: [step('down'), step('up')] },
    dot(0), dot(1), dot(2), dot(3)] }] };
})();

const stepState = () => {
  const by = id => document.querySelector(`[data-sid="${id}"]`);
  const op = id => +(+getComputedStyle(by(id)).opacity).toFixed(2);
  return { dots: [0, 1, 2, 3].map(i => op('dot' + i)), ui: op('ui'), title: op('title'), waterTop: Math.round(by('water').getBoundingClientRect().top), scrollY: scrollY };
};

test('no script needed: the wheel step page works in the exported website with a real wheel', async () => {
  const types = STEP_DOC.layers.flatMap(l => l.sprites).flatMap(sp => (sp.modules || []).map(m => m.type));
  assert.ok(!types.includes('custom_script'), 'built from blocks only');
  const html = await s.page.evaluate(doc => { jspenApp.loadProjectFromJSON(doc); return jspenApp.generateWebsiteHTML(true); }, STEP_DOC);
  const q = await s.browser.newPage({ viewport: { width: 800, height: 450 } });
  try {
    const errors = [];
    q.on('pageerror', e => errors.push(e.message));
    await q.setContent(html); await q.waitForTimeout(300);
    await q.mouse.move(400, 225);
    const states = [];
    for (let i = 0; i < 3; i++) { await q.mouse.wheel(0, 100); await q.waitForTimeout(900); states.push(await q.evaluate(stepState)); }
    await q.mouse.wheel(0, 100); await q.waitForTimeout(900); states.push(await q.evaluate(stepState));          // past the end: stays
    for (let k = 0; k < 30; k++) { await q.mouse.wheel(0, -6); await q.waitForTimeout(16); }                   // a trackpad swipe up
    await q.waitForTimeout(900); states.push(await q.evaluate(stepState));
    assert.deepEqual(states.map(st => st.dots.indexOf(1)), [1, 2, 3, 3, 2], JSON.stringify(states));
    assert.deepEqual(states.map(st => st.ui), [0, 0, 0, 0, 0]);
    assert.equal(states[2].title, 1);
    assert.equal(states[4].title, 0, 'back to step 2: the title fades out again');
    assert.ok(states[1].waterTop < 50, 'the water has risen at step 2');
    assert.ok(states.every(st => st.scrollY === 0), 'the page itself does not scroll');
    assert.deepEqual(errors, []);
  } finally { await q.close(); }
});

test('no script needed: the same page in the studio preview', async () => {
  const { page } = s;
  await page.evaluate(doc => {
    jspenApp.loadProjectFromJSON(doc);
    const r = jspenApp.renderer; r.zoom = 1; r.panX = 0; r.panY = 0; jspenApp.renderCanvas();
  }, STEP_DOC);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+Space');
  const cv = await (await page.$('#viewportCanvas')).boundingBox();
  await page.mouse.move(cv.x + 400, cv.y + 225);
  const vars = () => page.evaluate(() => ({ step: jspenApp.moduleEngine.bus.vars.get('step'), p: +(+jspenApp.moduleEngine.bus.vars.get('p')).toFixed(3) }));
  await page.mouse.wheel(0, 100); await page.waitForTimeout(900);
  assert.deepEqual(await vars(), { step: 1, p: 1 });
  for (let k = 0; k < 30; k++) { await page.mouse.wheel(0, 6); await page.waitForTimeout(16); }
  await page.waitForTimeout(900);
  assert.deepEqual(await vars(), { step: 2, p: 2 }, 'a trackpad swipe is one step');
  await page.keyboard.press('Escape');
});

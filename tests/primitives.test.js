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

// Runs the engine at 10 fps. frames: [{ n, wheel, at: [x, y], down, click, scroll, snap }].
// `wheel` is the wheel delta given on every frame of that group.
const RUN = (spec) => {
  const Engine = jspenApp.moduleEngine.constructor;
  const doc = new DocumentModel();
  doc.loadFromData({ name: 't', width: 800, height: 600, layers: [{ name: 'L', sprites: spec.sprites.map(o => Object.assign(
    { type: 'rect', x: 400, y: 300, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: '#ffffff' }, o)) }] }, false);
  const eng = new Engine(doc);
  const played = [];
  Engine.playSynth = (snd) => played.push(+eng.bus.time.toFixed(1));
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
    if (f.scroll !== undefined) eng.bus.scroll.scrollY = f.scroll;
    for (let i = 0; i < (f.n || 1); i++) {
      if (f.wheel) eng.addWheel(f.wheel);
      const click = !!f.click && i === 0;
      eng.update(0.1, at, at, !!f.down, click, click ? at : null);
    }
    if (f.snap) {
      const o = {};
      for (const sp of doc.layers[0].sprites) {
        o[sp.name] = { op: +sp.runtime.opacity.toFixed(3), x: +sp.runtime.x.toFixed(2), y: +sp.runtime.y.toFixed(1), sx: +sp.runtime.scaleX.toFixed(3), rot: +sp.runtime.rotation.toFixed(2), fill: sp.fill, text: Engine.getText(sp), own: sp.runtime._vars ? Object.fromEntries(sp.runtime._vars) : {} };
      }
      snaps[f.snap] = { sprites: o, vars: Object.fromEntries([...eng.bus.vars].map(([k, v]) => [k, +(+v).toFixed(4)])) };
    }
  }
  return { snaps, signals, wants, played };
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

// ================= Phase 2: one set of events, value links, sprite variables =================

test('events: on screen / off screen, mouse leaving, press and release, a variable condition', async () => {
  const c = (cond, name, extra = {}) => Object.assign(count(cond, Object.assign({ steps: [{ type: 'add_var', varName: name, value: 1 }] }, extra)), { id: 'c_' + name });
  const r = await run({
    sprites: [
      { name: 'far', y: 1000, modules: [c('on_view_enter', 'enter'), c('on_view_exit', 'exit')] },
      { name: 'btn', x: 100, y: 100, modules: [c('on_hover_exit', 'left'), c('on_release', 'released'), c('on_var', 'big', { condVar: 'enter', condCompare: '>=', condValue: 1 })] }
    ],
    frames: [
      { n: 2, snap: 'start' },                          // nothing has entered or left yet
      { scroll: 700, n: 1, snap: 'in' },                 // scrolled: 'far' is on screen
      { scroll: 0, n: 1, snap: 'out' },
      { at: [100, 100], n: 2 }, { at: [500, 500], n: 1, snap: 'hover' },
      { at: [100, 100], down: true, n: 2 }, { at: [100, 100], n: 1, snap: 'press' }
    ]
  });
  assert.deepEqual(r.snaps.start.vars, {}, 'leaving conditions do not fire at the start');
  assert.deepEqual(r.snaps.in.vars, { enter: 1, big: 1 });
  assert.deepEqual(r.snaps.out.vars, { enter: 1, big: 1, exit: 1 });
  assert.equal(r.snaps.hover.vars.left, 1);
  assert.equal(r.snaps.press.vars.released, 1);
});

test('events: a module trigger can follow the condition ("위의 발동 조건이 될 때")', async () => {
  const r = await run({
    sprites: [{ name: 'a', modules: [
      { id: 'snd', type: 'synth_sfx', name: '소리', enabled: true, params: { condition: 'on_wheel', trigger: 'cond', sound: 'pop' } },
      { id: 'cnt', type: 'count_up', name: '숫자', enabled: true, params: { condition: 'on_click', startOn: 'cond', from: 0, to: 10, duration: 1, decimals: 0, prefix: '', suffix: '', separator: false, easing: 'linear' } }
    ] }],
    frames: [
      { at: [400, 300], n: 3, snap: 'idle' },
      { n: 8, wheel: 10 }, { n: 5 }, { n: 1, wheel: 10 },        // two gestures
      { click: true, n: 1 }, { n: 10, snap: 'counted' }
    ]
  });
  assert.equal(r.played.length, 2, 'one sound per wheel gesture: ' + r.played.join());
  assert.ok(['', '0'].includes(r.snaps.idle.sprites.a.text), 'count-up waits for the click: ' + r.snaps.idle.sprites.a.text);
  assert.equal(r.snaps.counted.sprites.a.text, '10');
});

test('sprite variables: "self." names are kept per sprite', async () => {
  const inc = { type: 'add_var', varName: 'self.hits', value: 1 };
  const show = { id: 'show', type: 'value_link', name: '표시', enabled: true, params: { condition: 'always', source: 'variable', varName: 'self.hits', steps: [], target: 'self', outputProperty: 'text', textDecimals: 0, textPrefix: '', textSuffix: '' } };
  const r = await run({
    sprites: [
      { name: 'a', x: 100, y: 100, type: 'text', text: '', modules: [rules({ steps: [inc, { type: 'add_var', varName: 'total', value: 1 }] }), show] },
      { name: 'b', x: 300, y: 100, type: 'text', text: '', modules: [rules({ steps: [inc, { type: 'add_var', varName: 'total', value: 1 }] }), show] }
    ],
    frames: [{ at: [100, 100], click: true }, { n: 1 }, { at: [100, 100], click: true }, { n: 1 }, { at: [300, 100], click: true }, { n: 1, snap: 's' }]
  });
  assert.deepEqual(r.snaps.s.sprites.a.own, { 'self.hits': 2 });
  assert.deepEqual(r.snaps.s.sprites.b.own, { 'self.hits': 1 });
  assert.deepEqual(r.snaps.s.vars, { total: 3 }, 'shared variables are unchanged');
  assert.equal(r.snaps.s.sprites.a.text, '2');
  assert.equal(r.snaps.s.sprites.b.text, '1');
});

test('value link: inputs, transforms, targets and outputs', async () => {
  const link = (id, params) => ({ id, type: 'value_link', name: id, enabled: true, params: Object.assign({ condition: 'always', steps: [], target: 'self', outputMode: 'set' }, params) });
  const r = await run({
    sprites: [
      { id: 'src', name: 'src', x: 250, rotation: 40 },
      // another sprite's property, mapped with a curve
      { name: 'follow', modules: [link('l1', { source: 'sprite_prop', sourceSpriteId: 'src', sourceProp: 'x',
        steps: [{ type: 'map', mode: 'range', inMin: 0, inMax: 500, outMin: 0, outMax: 1, clamp: true, ease: 'linear' }], outputProperty: 'opacity' })] },
      // time -> square wave (blink) -> opacity; then x via math and wrap
      { name: 'blink', modules: [link('l2', { source: 'time', steps: [{ type: 'wave', shape: 'square', freq: 1, amp: 0.5, center: 0.5 }], outputProperty: 'opacity' }),
        link('l3', { source: 'time', steps: [{ type: 'math', op: 'multiply', k: 100 }, { type: 'wrap', min: 0, max: 150 }], outputProperty: 'x' })] },
      // smoothing toward a jump; spring overshoots
      { name: 'lerp', modules: [link('l4', { source: 'variable', varName: 'goal', steps: [{ type: 'smooth', mode: 'lerp', speed: 5 }], outputProperty: 'y' })] },
      { name: 'spring', modules: [link('l5', { source: 'variable', varName: 'goal', steps: [{ type: 'smooth', mode: 'spring', stiffness: 200, damping: 6 }], outputProperty: 'y' })] },
      // to every sprite whose name has "dot", staggered by order; and add/multiply/var outputs
      { name: 'dot A', x: 0, modules: [] }, { name: 'dot B', x: 0, modules: [] }, { name: 'dot C', x: 0, modules: [] },
      { name: 'ctl', modules: [link('l6', { source: 'index', target: 'name', targetName: 'dot', stagger: 0, steps: [{ type: 'math', op: 'multiply', k: 10 }], outputProperty: 'x', outputMode: 'add' }),
        link('l7', { source: 'time', steps: [{ type: 'step', size: 0.5 }], outputProperty: 'var', outVar: 'stepped' }),
        link('l8', { source: 'variable', varName: 'goal', steps: [{ type: 'clamp', min: 0, max: 2 }], outputProperty: 'scale', outputMode: 'multiply' })] },
      { name: 'set', modules: [rules({ condition: 'always', steps: [{ type: 'set_var', varName: 'goal', value: 0 }, { type: 'wait', seconds: 0.25 }, { type: 'set_var', varName: 'goal', value: 100 }] })] }
    ],
    frames: [{ n: 4, snap: 't04' }, { n: 3, snap: 't07' }, { n: 30, snap: 'late' }]
  });
  const a = r.snaps.t04.sprites, b = r.snaps.t07.sprites, z = r.snaps.late.sprites;
  assert.equal(a.follow.op, 0.5, "another sprite's x 250 of 0..500");
  assert.equal(a.blink.op, 1, 'square wave, first half: on');
  assert.equal(b.blink.op, 0, 'second half: off');
  // The module clock starts at 0 on the first frame: frame 7 is 0.6 s.
  assert.equal(b.blink.x, 60, 'time 0.6 × 100 = 60 (inside 0..150)');
  assert.equal(z.blink.x, 60, 'time 3.6 × 100 = 360 wraps to 60');
  assert.ok(b.lerp.y > 0 && b.lerp.y < 100, 'lerp moves toward the new goal: ' + b.lerp.y);
  assert.ok(Math.abs(z.lerp.y - 100) < 0.5, 'and arrives: ' + z.lerp.y);
  assert.ok(Object.values(r.snaps).some(sn => sn.sprites.spring.y > 100) || z.spring.y > 100 || b.spring.y > 0, 'spring moves');
  assert.deepEqual([z['dot A'].x, z['dot B'].x, z['dot C'].x], [0, 10, 20], 'each target gets its own order number');
  assert.equal(r.snaps.t07.vars.stepped, 0.5);
  assert.equal(z.ctl.sx, 2, 'multiply: scale × clamp(100, 0..2)');
});

test('value transform: transforms the value passed down the stack', async () => {
  const r = await run({
    sprites: [{ name: 'a', modules: [
      { id: 'v1', type: 'value_remapper', name: '입력', enabled: true, params: { condition: 'always', inputSource: 'time', mapMode: 'range', inMin: 0, inMax: 1, outMin: 0, outMax: 1, outputProperty: 'none', clamp: false } },
      { id: 'v2', type: 'value_transform', name: '가공', enabled: true, params: { condition: 'always', steps: [{ type: 'math', op: 'multiply', k: 90 }] } },
      { id: 'v3', type: 'value_remapper', name: '출력', enabled: true, params: { condition: 'always', inputSource: 'stack', mapMode: 'range', inMin: 0, inMax: 360, outMin: 0, outMax: 360, outputProperty: 'rotation', outputMode: 'absolute', clamp: false } }
    ] }],
    frames: [{ n: 5, snap: 's' }]
  });
  assert.equal(r.snaps.s.sprites.a.rot, 36, 'time 0.4 (frame 5) × 90');
});

test('studio: value link panel, transform list, condition options stay in their section, sprite variables', async () => {
  const { page } = s;
  await page.evaluate(() => {
    document.querySelectorAll('.jspen-tutorial-offer').forEach(e => e.remove());
    jspenApp.loadProjectFromJSON({ name: 'a', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [{ id: 'b', name: 'b', type: 'rect', x: 300, y: 300, width: 100, height: 100,
      modules: [{ id: 'v', type: 'value_link', name: '값', enabled: true, params: JSON.parse(JSON.stringify(MODULE_REGISTRY.value_link.defaultParams)) },
        { id: 'w', type: 'pulse_scale', name: '펄스', enabled: true, params: { condition: 'on_wheel', condWheelDir: 'up', minScale: 0.9, maxScale: 1.1, speed: 1 } }] }] }] });
    jspenApp.doc.selectedSpriteId = 'b'; jspenApp.doc.selectedModuleId = 'v'; jspenApp.refreshUI();
  });
  const fields = () => page.$$eval('[data-param-key]', els => els.filter(e => !e.closest('#modCondSection') && !e.closest('.jspen-action')).map(e => e.dataset.paramKey));
  assert.deepEqual(await fields(), ['source', 'sourceWhen', 'target', 'outputProperty', 'outputMode']);
  assert.match(await page.textContent('.jspen-action-sum'), /0~800 → 0~1/);
  await page.selectOption('#actAddStep', 'smooth');
  assert.match(await page.$$eval('.jspen-action-sum', e => e.map(x => x.textContent).join('|')), /천천히 따라감/);
  await page.selectOption('.jspen-action:nth-child(2) [data-param-key="mode"]', 'spring');
  assert.deepEqual(await page.$$eval('.jspen-action:nth-child(2) [data-param-key]', e => e.map(x => x.dataset.paramKey)), ['mode', 'start', 'stiffness', 'damping']);
  await page.selectOption('[data-param-key="target"]', 'name');
  assert.ok((await fields()).includes('targetName') && (await fields()).includes('stagger'));
  await page.selectOption('[data-param-key="outputProperty"]', 'var');
  assert.ok((await fields()).includes('outVar') && !(await fields()).includes('outputMode'));

  // a sprite variable made from the picker
  await page.selectOption('[data-param-key="outVar"]', '__new__');
  await page.selectOption('.jspen-new-scope', 'self');
  await page.fill('.jspen-new-name', '점수');
  await page.press('.jspen-new-name', 'Enter');
  assert.equal(await page.evaluate(() => jspenApp.doc.findSpriteById('b').modules[0].params.outVar), 'self.점수');
  assert.match(await page.$eval('[data-param-key="outVar"] option:checked', o => o.textContent), /^\[내\] 점수/);

  // a non-action module with a wheel condition: the options are not shown twice
  await page.evaluate(() => { jspenApp.doc.selectedModuleId = 'w'; jspenApp.refreshUI(); });
  assert.ok(!(await fields()).some(k => /^cond/.test(k)), (await fields()).join());
  assert.equal(await page.$eval('#modCondWheelDir', e => e.value), 'up');
});

test('studio: a signal sent as "step_{step}" counts as a sender of step_2', async () => {
  const note = await s.page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'a', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [
      { id: 'a', name: 'a', type: 'rect', x: 100, y: 100, width: 50, height: 50, modules: [{ id: 'r', type: 'action_rules', name: '보냄', enabled: true, params: { condition: 'on_click', steps: [{ type: 'emit', signal: 'step_{step}' }] } }] },
      { id: 'b', name: 'b', type: 'rect', x: 300, y: 100, width: 50, height: 50, modules: [{ id: 'p', type: 'pulse_scale', name: '받음', enabled: true, params: { condition: 'on_signal', condSignal: 'step_2' } }] }] }] });
    const UI = jspenApp.inspector.constructor;
    return UI.linkNote('signal-in', 'step_2', UI.linkCatalog(jspenApp.doc));
  });
  assert.doesNotMatch(note, /보내는 곳이 없습니다/);
  assert.match(note, /보내는 곳: a › 보냄/);
});

test('value link works in the exported website', async () => {
  const html = await s.page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'a', width: 600, height: 300, backgroundColor: '#000000', transparentBackground: false, layers: [{ id: 'L', name: 'L', sprites: [
      { id: 'box', name: 'box', type: 'rect', x: 300, y: 150, width: 100, height: 100, fill: '#ffffff', modules: [{ id: 'l', type: 'value_link', name: '값', enabled: true, params: {
        condition: 'always', source: 'mouse_x', steps: [{ type: 'map', mode: 'range', inMin: 0, inMax: 600, outMin: 0, outMax: 1, clamp: true }], target: 'self', outputProperty: 'opacity', outputMode: 'set' } }] }] }] });
    return jspenApp.generateWebsiteHTML(true);
  });
  const q = await s.browser.newPage({ viewport: { width: 600, height: 300 } });
  try {
    const errors = [];
    q.on('pageerror', e => errors.push(e.message));
    await q.setContent(html); await q.waitForTimeout(200);
    const op = async x => { await q.mouse.move(x, 280); await q.waitForTimeout(250); return q.$eval('[data-sid="box"]', e => +(+getComputedStyle(e).opacity).toFixed(2)); };
    assert.equal(await op(150), 0.25);
    assert.equal(await op(450), 0.75);
    assert.deepEqual(errors, []);
  } finally { await q.close(); }
});

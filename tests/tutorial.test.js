// The tutorial, the link module's wording and long names in the inspector.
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

const card = page => page.evaluate(() => {
  const c = document.querySelector('.jspen-tutorial-card');
  return c && !document.querySelector('.jspen-tutorial').classList.contains('is-covered')
    ? { title: c.querySelector('.jspen-tutorial-title').textContent, progress: c.querySelector('.jspen-tutorial-progress').textContent } : null;
});

test('a first visit offers the tutorial once; it can be declined', async () => {
  await studio(async ({ page }) => {
    await page.waitForSelector('.jspen-tutorial-offer', { timeout: 4000 });
    await page.click('[data-offer="no"]');
    await page.reload();
    await page.waitForFunction(() => window.jspenApp?.renderer);
    await page.waitForTimeout(1800);
    assert.equal(await page.$('.jspen-tutorial-offer'), null, 'not offered again');
  });
});

const title = page => page.evaluate(() => document.querySelector('.jspen-tutorial-title')?.textContent || '');
const waitTitle = (page, re) => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.jspen-tutorial-title')?.textContent || ''), re.source, { timeout: 4000 });
const next = page => page.click('[data-tut="next"]');

// Drag (or click) on the canvas at document coordinates.
async function onCanvas(page, from, to) {
  const pt = xy => page.evaluate(([x, y]) => {
    const s = jspenApp.renderer.worldToScreen(x, y), b = document.querySelector('#viewportCanvas').getBoundingClientRect();
    return [b.left + s.x, b.top + s.y];
  }, xy);
  const [ax, ay] = await pt(from);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  if (to) { const [bx, by] = await pt(to); await page.mouse.move(bx, by, { steps: 6 }); }
  await page.mouse.up();
}

test('the tutorial is followed by doing the steps, with the studio usable throughout', async () => {
  await studio(async ({ page }) => {
    await page.evaluate(() => jspenApp.loadProjectFromJSON({ name: 't', width: 1200, height: 800, layers: [{ name: '레이어 1', sprites: [] }] }));
    await page.hover('.ps-menu-item:has-text("도움말")');
    await page.click('#mTutorial');
    assert.equal((await card(page)).progress, '기본 · 1 / 30');
    await next(page);
    await next(page);
    assert.match(await title(page), /사각형/);

    // draw a rectangle, then move it with the move tool
    await page.click('#leftToolbox [data-t="shape"]');
    await onCanvas(page, [300, 200], [500, 340]);
    await waitTitle(page, /이동 도구/);
    await page.click('#leftToolbox [data-t="move"]');
    await onCanvas(page, [400, 270], [460, 300]);
    await waitTitle(page, /속성/);
    await next(page);

    // write a text; the first click on +fx afterwards still lands
    await page.click('#leftToolbox [data-t="text"]');
    await onCanvas(page, [900, 600]);
    await page.waitForSelector('.jspen-inline-text-editor');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('눌러 보세요');
    await waitTitle(page, /모듈$/);
    await page.click('#layersContainer .ps-sprite-sub-item:has-text("사각형") .ps-btn-add-module');

    // the module library: the card stays and points at the module to pick
    await page.waitForSelector('.ps-module-library-overlay:not(.hidden)');
    await page.waitForFunction(() => /펄스/.test(document.querySelector('.jspen-tutorial-status')?.textContent || ''));
    assert.ok(await card(page), 'shown beside the module library');
    await page.waitForTimeout(400); // the spotlight glides over
    const placed = await page.evaluate(() => {
      const s = document.querySelector('.jspen-tutorial-spot').getBoundingClientRect();
      const c = document.querySelector('.ps-module-card[data-key="pulse_scale"]').getBoundingClientRect();
      const k = document.querySelector('.jspen-tutorial-card').getBoundingClientRect();
      return { on: s.left <= c.left && s.right >= c.right && s.top <= c.top && s.bottom >= c.bottom,
        apart: k.right <= c.left || k.left >= c.right || k.bottom <= c.top || k.top >= c.bottom };
    });
    assert.ok(placed.on, 'the spotlight is on the module to pick');
    assert.ok(placed.apart, 'the card does not hide it');
    await page.click('.ps-module-card[data-key="pulse_scale"]');
    await waitTitle(page, /모듈 설정/);
    await page.waitForTimeout(300);
    const inView = await page.evaluate(() => {
      const f = document.querySelector('#inspectorContainer [data-param-key="speed"]'), p = document.querySelector('#inspectorContainer .ps-insp-scroll-area');
      const a = f.getBoundingClientRect(), b = p.getBoundingClientRect();
      return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    });
    assert.ok(inView, 'the settings the step talks about are scrolled into view');
    await next(page);
    assert.match(await title(page), /발동 조건/);
    await next(page);

    // the preview step waits for the person to look and leave
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+Space');
    await waitTitle(page, /미리보기 중/);
    await page.waitForTimeout(1200);
    assert.match(await title(page), /미리보기 중/, 'stays while the preview runs');
    await page.keyboard.press('Escape');
    await waitTitle(page, /동작 블록/);

    // an action block on the text, then one more action
    await page.click('#layersContainer .ps-sprite-sub-item:has-text("눌러") .ps-btn-add-module');
    await page.click('.ps-module-card[data-key="action_rules"]');
    await waitTitle(page, /동작 쌓기/);
    await page.selectOption('#actAddStep', 'rotate_by');

    // nodes: canvas and graph side by side, then two wires drawn by hand
    await waitTitle(page, /나란히/);
    await page.click('#workspaceTabs [data-workspace="nodes"]');
    await waitTitle(page, /선 긋기/);
    await page.waitForTimeout(300);
    const ids = await page.evaluate(() => {
      const sps = jspenApp.doc.layers[0].sprites, rect = sps.find(sp => sp.type === 'rect'), text = sps.find(sp => sp.type === 'text');
      return { rect: rect.id, text: text.id, pulse: rect.modules[0].id };
    });
    const dragPort = async (from, to) => {
      const c = async sel => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
      const [ax, ay] = await c(from), [bx, by] = await c(to);
      await page.mouse.move(ax, ay); await page.mouse.down();
      await page.mouse.move(bx, by, { steps: 8 }); await page.mouse.up();
    };
    await dragPort(`#sp_${ids.text} .graph-port[data-port="evt_on_click"]`, `#node_${ids.pulse} .graph-port[data-port="When"]`);
    await waitTitle(page, /값 선/);
    const pulse = await page.evaluate(id => jspenApp.doc.layers[0].sprites.flatMap(sp => sp.modules).find(m => m.id === id).params, ids.pulse);
    assert.equal(pulse.condition, 'on_signal', 'the pulse now waits for the text click');
    await page.waitForTimeout(300);
    await dragPort(`#sp_${ids.rect} .graph-port[data-port="val_x"]`, `#sp_${ids.text} .graph-port[data-port="prop_y"]`);
    await waitTitle(page, /OUTPUT/);
    await next(page);

    // clips: make one, key it, play it with the clip player
    await waitTitle(page, /클립 만들기/);
    assert.equal(await page.evaluate(() => jspenApp.editorView), 'canvas', 'back to the canvas for the clip steps');
    await page.selectOption('#tlClip', '__new__');
    await page.fill('#studioModalInput', '튀어 오르기');
    await page.press('#studioModalInput', 'Enter');
    await waitTitle(page, /클립에 움직임/);
    await page.fill('#tlCurFrame', '15');
    await page.press('#tlCurFrame', 'Enter');
    const at = await page.evaluate(id => { const sp = jspenApp.doc.findSpriteById(id); return [sp.x, sp.y]; }, ids.rect);
    await page.click('#leftToolbox [data-t="move"]');
    await onCanvas(page, at, [at[0], at[1] - 60]);
    await waitTitle(page, /클립 불러오기/);
    const clip = await page.evaluate(() => ({ editing: !!jspenApp.doc.editingClip, clips: jspenApp.doc.clips.map(c => ({ name: c.name, keys: c.slots.flatMap(sl => Object.values(sl.tracks)).length })) }));
    assert.equal(clip.editing, false, 'the timeline is back on the document');
    assert.equal(clip.clips[0].name, '튀어 오르기'); assert.ok(clip.clips[0].keys > 0, 'the drag became clip keys');
    assert.deepEqual(await page.evaluate(id => [jspenApp.doc.findSpriteById(id).x, jspenApp.doc.findSpriteById(id).y], ids.rect), at, 'the rectangle itself stayed');
    await page.click(`#layersContainer .ps-sprite-sub-item[data-sprite-id="${ids.rect}"] .ps-btn-add-module`);
    await page.click('.ps-module-card[data-key="clip_player"]');
    await waitTitle(page, /클립 재생 설정/);
    const player = await page.evaluate(id => jspenApp.doc.findSpriteById(id).modules.find(m => m.type === 'clip_player').params.clipId === jspenApp.doc.clips[0].id, ids.rect);
    assert.ok(player, 'the new clip player plays the new clip');
    await next(page);

    // textures, effects, 3D
    await waitTitle(page, /무늬 만들기/);
    await page.click('[data-tx-new="cloud"]');
    await waitTitle(page, /무늬 입히기/);
    await page.click('[data-tx="apply"]');
    await waitTitle(page, /화면 효과/);
    await page.click(`#layersContainer .ps-sprite-sub-item[data-sprite-id="${ids.rect}"] .ps-btn-add-module`);
    await page.click('.ps-module-card[data-key="fx_dissolve"]');
    await waitTitle(page, /화면 전체 효과/);
    assert.ok(await page.isVisible('.jspen-fx-stack[data-fx-where="screen"]'), 'the document tab is open');
    await next(page);
    assert.match(await title(page), /3D 모델/);
    await next(page);
    assert.match(await title(page), /반응형/);
    await next(page);
    assert.match(await title(page), /스크롤로 재생/);
    await next(page);
    await next(page);
    assert.match(await title(page), /더 알아보기/);
    await next(page);
    assert.equal(await page.$('.jspen-tutorial'), null, 'finished and removed');
    const r = await page.evaluate(() => jspenApp.doc.layers[0].sprites.map(sp => ({ type: sp.type, mods: sp.modules.map(m => m.type) })));
    assert.deepEqual(r, [{ type: 'rect', mods: ['pulse_scale', 'value_link', 'clip_player', 'fx_dissolve'] }, { type: 'text', mods: ['action_rules', 'action_rules'] }]);
  });
});

test('skipped steps still leave something to work on; preview and node mode are closed for the next step', async () => {
  await studio(async ({ page }) => {
    await page.evaluate(() => jspenApp.loadProjectFromJSON({ name: 't', width: 1200, height: 800, layers: [{ name: '레이어 1', sprites: [] }] }));
    await page.evaluate(() => jspenApp.tutorial.start());
    for (let i = 0; i < 3; i++) await next(page);
    assert.match(await title(page), /이동 도구/);
    assert.deepEqual(await page.evaluate(() => jspenApp.doc.layers[0].sprites.map(sp => sp.type)), ['rect'], 'a rectangle is made after skipping the drawing');
    for (let i = 0; i < 3; i++) await next(page);
    assert.match(await title(page), /모듈$/);
    const inRow = await page.evaluate(() => !!jspenApp.tutorial.list[jspenApp.tutorial.index].target()?.closest('.ps-sprite-sub-item'));
    assert.ok(inRow, 'points at the rectangle, not the layer');

    const step = re => page.evaluate(r => jspenApp.tutorial.go(jspenApp.tutorial.list.findIndex(x => new RegExp(r).test(x.title))), re.source);
    // a preview left running when the node part starts is stopped
    await page.evaluate(() => jspenApp.toggleModulePreview(true));
    await step(/나란히/);
    assert.equal(await page.evaluate(() => !!jspenApp.moduleEngine.active), false);
    await page.click('#workspaceTabs [data-workspace="nodes"]');
    assert.equal(await page.evaluate(() => jspenApp.editorView), 'split');
    // skipping the wire steps: a text is made so they have both ends
    await next(page);
    assert.match(await title(page), /선 긋기/);
    assert.ok(await page.evaluate(() => jspenApp.doc.layers[0].sprites.some(sp => sp.type === 'text')), 'a text to wire to');
    // leaving the node part goes back to the canvas; leaving the clip part ends clip editing
    await step(/클립 만들기/);
    assert.equal(await page.evaluate(() => jspenApp.editorView), 'canvas');
    await page.evaluate(() => { const c = jspenApp.doc.addClip('x'); jspenApp.doc.editClip(c.id); });
    await step(/클립 불러오기/);
    assert.equal(await page.evaluate(() => !!jspenApp.doc.editingClip), false);
    // skipping the texture step: one is made to fill with
    await step(/무늬 입히기/);
    assert.equal(await page.evaluate(() => jspenApp.doc.textures.length), 1);
    await page.click('[data-tx="apply"]');
    assert.equal(await page.evaluate(() => jspenApp.tutorial.rect().fillType), 'texture');
  });
});

test('the card is out of the way of the canvas as soon as the tool is picked', async () => {
  await studio(async ({ page }) => {
    const r = await page.evaluate(() => {
      const t = jspenApp.tutorial;
      t.start(); t.go(t.list.findIndex(x => /사각형 그리기/.test(x.title)));
      const top = () => document.querySelector('.jspen-tutorial-card').getBoundingClientRect().top;
      const before = top();
      document.querySelector('#leftToolbox [data-t="shape"]').click();
      return { before, after: top() }; // no timer has run in between
    });
    assert.ok(r.after > r.before + 100, JSON.stringify(r));
  });
});

test('the tutorial can be closed at any step', async () => {
  await studio(async ({ page }) => {
    await page.evaluate(() => jspenApp.tutorial.start());
    await page.click('[data-tut="next"]');
    await page.click('.jspen-tutorial-close');
    assert.equal(await page.$('.jspen-tutorial'), null);
  });
});

test('link module: says when it opens, and offers that choice', async () => {
  await studio(async ({ page }) => {
    await page.evaluate(() => {
      jspenApp.loadProjectFromJSON({ name: 'l', width: 800, height: 600, layers: [{ name: 'L', sprites: [{ id: 's', name: 'S', type: 'rect', x: 400, y: 300, width: 100, height: 60,
        modules: [{ id: 'm', type: 'hyperlink', name: '링크', enabled: true, params: { condition: 'always', url: 'https://example.com', trigger: 'click' } }] }] }] });
      jspenApp.doc.selectedSpriteId = 's'; jspenApp.doc.selectedModuleId = 'm'; jspenApp.inspector.render();
    });
    const text = () => page.textContent('#modCondSummary');
    assert.match(await text(), /클릭하면 이동합니다/);
    assert.match(await text(), /켜자마자 이동하지는 않습니다/);
    await page.selectOption('[data-param-key="trigger"]', 'signal');
    await page.selectOption('[data-param-key="signalName"]', '__new__');
    await page.fill('.jspen-new-name', 'go');
    await page.press('.jspen-new-name', 'Enter');
    assert.match(await text(), /'go' 신호를 받으면 이동합니다/);
  });
});

test('long names stay inside the inspector', async () => {
  await studio(async ({ page }) => {
    const r = await page.evaluate(() => {
      const name = '상단 네비게이션 무료 시작하기 버튼 스프라이트 이름이 아주 깁니다';
      jspenApp.loadProjectFromJSON({ name: 'n', width: 800, height: 600, layers: [{ name: '아주 긴 레이어 이름이 들어가는 섹션 레이어입니다', sprites: [{ id: 's', name, type: 'rect', x: 400, y: 300, width: 100, height: 60,
        modules: [{ id: 'm', type: 'pulse_scale', name: '펄스', enabled: true, params: {} }] }] }] });
      jspenApp.doc.selectedSpriteId = 's';
      const out = {};
      for (const mod of [null, 'm']) {
        jspenApp.doc.selectedModuleId = mod; jspenApp.inspector.render();
        const panel = document.querySelector('#inspectorContainer .ps-insp-scroll-area').getBoundingClientRect();
        out[mod || 'sprite'] = [...document.querySelectorAll('#inspectorContainer .ps-val-name')].map(t => {
          const b = t.getBoundingClientRect();
          return { inside: b.left >= panel.left - 0.5 && b.right <= panel.right + 0.5, title: t.title };
        });
      }
      return out;
    });
    assert.ok(r.sprite.length && r.m.length);
    for (const t of [...r.sprite, ...r.m]) assert.ok(t.inside && t.title.length > 10, JSON.stringify(t));
  });
});

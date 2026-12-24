// Studio layout: workspaces and areas (split, join, fold, maximize, float,
// saved per user), the command palette, the outliner as a tree, right-click
// menus, foldable properties, the pick list and the web preview area.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server;
before(async () => { server = await startServer(); });
after(async () => { if (server) await server.stop(); });

async function studio(fn) {
  const s = await openStudio(server.url);
  try {
    await s.page.evaluate(() => {
      jspenApp.tutorial.markSeen();
      jspenApp.loadProjectFromJSON({ name: 't', width: 800, height: 600, layers: [
        { id: 'L', name: '카드', sprites: [
          { id: 'a', name: '알파', type: 'rect', x: 200, y: 200, width: 100, height: 100, modules: [{ id: 'm', type: 'pulse_scale', name: '펄스', enabled: true, params: { condition: 'click' } }] },
          { id: 'b', name: '베타', type: 'rect', x: 500, y: 200, width: 100, height: 100 }] }] });
    });
    await fn(s);
    assert.deepEqual(s.errors, []);
  } finally { await s.browser.close(); }
}
const shown = page => page.evaluate(() => [...document.querySelectorAll('.jspen-area:not(.is-folded)')].map(a => a.dataset.editor));
const areaMenu = async (page, ed, act) => { await page.click(`.jspen-area[data-editor="${ed}"] [data-area-act="menu"]`); await page.click(`.jspen-menu [data-act="${act}"]`); };

test('the canvas has more room than before, and nothing hangs over the window', async () => {
  await studio(async ({ page }) => {
    const r = await page.evaluate(() => {
      const b = document.querySelector('#viewportContainer').getBoundingClientRect();
      return { w: b.width, h: b.height, scroll: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight };
    });
    // 1440 x 900: it was 1105 x 599 with the docks.
    assert.ok(r.w > 1105 && r.h > 780, JSON.stringify(r));
    assert.ok(r.scroll);
    await page.setViewportSize({ width: 1000, height: 640 });
    const over = await page.evaluate(() => { const b = document.querySelector('#btnExport').getBoundingClientRect(); return b.right <= innerWidth && b.width > 20; });
    assert.ok(over, 'the top bar still fits');
  });
});

test('workspaces change the whole arrangement; areas split, trade, fold, maximize and close', async () => {
  await studio(async ({ page }) => {
    assert.deepEqual(await shown(page), ['viewport', 'layers', 'inspector']);
    await page.click('#workspaceTabs [data-workspace="anim"]');
    assert.deepEqual(await shown(page), ['viewport', 'timeline', 'inspector']);
    assert.equal(await page.getAttribute('#workspaceTabs [data-workspace="anim"]', 'aria-selected'), 'true');
    await page.click('#workspaceTabs [data-workspace="layout"]');

    await areaMenu(page, 'inspector', 'split-col');
    const added = (await shown(page)).find(e => !['viewport', 'layers', 'inspector'].includes(e));
    assert.ok(added, 'the new area shows an editor that was not on screen');
    // choosing an editor that is on screen trades places
    await page.click(`.jspen-area[data-editor="${added}"] [data-area-act="editor"]`);
    await page.click('.jspen-menu [data-ed="layers"]');
    assert.deepEqual((await shown(page)).indexOf('layers'), 3);
    assert.equal(new Set(await shown(page)).size, 4);

    await areaMenu(page, 'layers', 'fold');
    assert.ok(!(await shown(page)).includes('layers'));
    await page.click('.jspen-area.is-folded .jspen-area-unfold');
    assert.ok((await shown(page)).includes('layers'));

    await areaMenu(page, 'viewport', 'max');
    assert.deepEqual(await shown(page), ['viewport']);
    await page.keyboard.press('Control+Alt+Space');
    assert.equal((await shown(page)).length, 4);
    await areaMenu(page, added, 'close');
    assert.equal((await shown(page)).length, 3);
  });
});

test('a layout is remembered for the user, survives damaged storage, and is not in the document', async () => {
  await studio(async ({ page }) => {
    await areaMenu(page, 'layers', 'close');
    await page.reload();
    await page.waitForFunction(() => window.jspenApp?.renderer);
    assert.deepEqual(await shown(page), ['viewport', 'inspector']);
    assert.ok(!/"(workspace|trees|layout\.v1)"/.test(await page.evaluate(() => JSON.stringify(jspenApp.doc.toJSON()))));
    for (const bad of ['{', '{"workspace":"layout","trees":{"layout":{"t":"row","kids":[{"t":"leaf","ed":"constructor","w":1},{"t":"leaf","ed":"layers","w":"x"}]}}}', '[1]']) {
      await page.evaluate(b => localStorage.setItem('jspen.layout.v1', b), bad);
      await page.reload();
      await page.waitForFunction(() => window.jspenApp?.renderer);
      assert.deepEqual(await shown(page), ['viewport', 'layers', 'inspector'], bad);
    }
  });
});

test('an area is resized by its bar, and can float', async () => {
  await studio(async ({ page }) => {
    const width = () => page.evaluate(() => document.querySelector('#viewportContainer').offsetWidth);
    const before = await width();
    const b = await page.locator('.jspen-split.is-row > .jspen-area-bar').first().boundingBox();
    await page.mouse.move(b.x + 2, b.y + 200); await page.mouse.down();
    await page.mouse.move(b.x - 148, b.y + 200, { steps: 5 }); await page.mouse.up();
    assert.ok(Math.abs(before - 150 - await width()) < 4, `${before} → ${await width()}`);
    assert.equal(await page.evaluate(() => jspenApp.canvas.width), await width(), 'the canvas follows');
    await areaMenu(page, 'layers', 'float');
    assert.ok(await page.isVisible('.jspen-area.is-floating[data-editor="layers"]'));
    await areaMenu(page, 'layers', 'float');
    assert.equal(await page.$('.jspen-area.is-floating'), null);
    assert.ok((await shown(page)).includes('layers'));
  });
});

test('command palette: finds commands, modules and sprites; Korean composition Enter does not run', async () => {
  await studio(async ({ page }) => {
    await page.keyboard.press('Control+k');
    await page.fill('.jspen-palette-input', '베타');
    // Enter that only finishes a syllable
    await page.evaluate(() => document.querySelector('.jspen-palette-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
    assert.ok(await page.isVisible('.jspen-palette'), 'still open');
    await page.keyboard.press('Enter');
    assert.equal(await page.$('.jspen-palette'), null);
    assert.equal(await page.evaluate(() => jspenApp.doc.selectedSpriteId), 'b');

    await page.click('#btnPalette');
    await page.fill('.jspen-palette-input', '부유 진동');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => jspenApp.doc.findSpriteById('b').modules.map(m => m.type)), ['motion_wave']);

    await page.keyboard.press('Control+k');
    await page.fill('.jspen-palette-input', '애니메이션');
    const active = await page.evaluate(() => { const i = document.querySelector('.jspen-palette-input'); return document.getElementById(i.getAttribute('aria-activedescendant')).textContent; });
    assert.match(active, /애니메이션/);
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => jspenApp.areas.workspace), 'anim');
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    assert.equal(await page.$('.jspen-palette'), null);
  });
});

test('outliner by keyboard: F6, arrows, fold, rename, delete with undo, menu key', async () => {
  await studio(async ({ page }) => {
    const at = () => page.evaluate(() => document.querySelector('.is-tree-at')?.dataset.tree || null);
    assert.equal(await at(), null, 'no focus mark before the tree has the keys');
    await page.evaluate(() => { jspenApp.selectSprite('b'); document.activeElement?.blur(); });
    await page.keyboard.press('F6');
    assert.equal(await at(), 's:b');
    await page.keyboard.press('Home');
    assert.equal(await at(), 'l:L');
    await page.keyboard.press('ArrowLeft'); // fold the layer
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-tree]').length), 1);
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('End');
    assert.equal(await at(), 'm:m');
    assert.equal(await page.evaluate(() => jspenApp.doc.selectedModuleId), 'm', 'selected in the studio too');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await at(), 's:a');
    // the arrows did not nudge the sprite
    assert.deepEqual(await page.evaluate(() => { const s = jspenApp.doc.findSpriteById('a'); return [s.x, s.y]; }), [200, 200]);
    await page.keyboard.press('F2'); await page.keyboard.type('이름'); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => jspenApp.doc.findSpriteById('a').name), '이름');

    await page.evaluate(() => jspenApp.layersUI.focusTree());
    await page.keyboard.press('Delete');
    assert.equal(await page.evaluate(() => !!jspenApp.doc.findSpriteById('a')), false);
    await page.click('.studio-toast button');
    assert.equal(await page.evaluate(() => jspenApp.doc.findSpriteById('a').modules.length), 1, 'back with its module');

    await page.evaluate(() => { jspenApp.selectSprite('a'); jspenApp.layersUI.focusTree(); });
    await page.keyboard.press('Shift+F10');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.jspen-menu') !== null), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.$('.jspen-menu'), null);
    assert.equal(await at(), 's:a', 'focus is back in the tree');
    // also when the list was drawn again while the menu was open
    await page.keyboard.press('Shift+F10');
    await page.evaluate(() => jspenApp.refreshUI());
    await page.keyboard.press('Escape');
    assert.equal(await at(), 's:a', 'focus is back in the redrawn tree');
  });
});

test('a menu opened with the mouse keeps the arrow keys', async () => {
  await studio(async ({ page }) => {
    await page.click('.jspen-area[data-editor="layers"] [data-area-act="menu"]');
    await page.waitForTimeout(120); // clicked buttons give up the focus shortly after
    const at = () => page.evaluate(() => [...document.querySelectorAll('.jspen-menu button:not([disabled])')].indexOf(document.activeElement));
    assert.equal(await at(), 0);
    await page.keyboard.press('ArrowDown');
    assert.equal(await at(), 1);
  });
});

test('right-click on the canvas: the sprite under the pointer, or the empty canvas', async () => {
  await studio(async ({ page }) => {
    const pt = (x, y) => page.evaluate(([a, b]) => { const p = jspenApp.renderer.worldToScreen(a, b), r = jspenApp.canvas.getBoundingClientRect(); return [r.left + p.x, r.top + p.y]; }, [x, y]);
    await page.mouse.click(...await pt(500, 200), { button: 'right' });
    assert.equal(await page.evaluate(() => jspenApp.doc.selectedSpriteId), 'b');
    await page.click('.jspen-menu button:has-text("뒤로")');
    assert.deepEqual(await page.evaluate(() => jspenApp.doc.layers[0].sprites.map(s => s.id)), ['b', 'a']);
    await page.mouse.click(...await pt(400, 500), { button: 'right' });
    assert.ok(await page.isVisible('.jspen-menu button:has-text("전체 선택")'));
  });
});

test('properties: vertical tabs, folded sections are remembered, long lists can be searched', async () => {
  await studio(async ({ page }) => {
    await page.evaluate(() => jspenApp.selectSprite('a'));
    await page.click('[data-insp-tab="module"]');
    assert.ok(await page.isVisible('#modCondSection'), 'its only module opens');
    await page.click('[data-insp-tab="document"]');
    assert.ok(await page.isVisible('#inpCanvasW'));
    await page.click('[data-insp-tab="sprite"]');
    await page.click('.ps-prop-header:has-text("변형")');
    assert.equal(await page.isVisible('#inpX'), false);
    await page.reload();
    await page.waitForFunction(() => window.jspenApp?.renderer);
    await page.evaluate(() => { jspenApp.loadProjectFromJSON({ name: 'x', width: 400, height: 300, layers: [{ id: 'L', name: 'L', sprites: Array.from({ length: 20 }, (_, i) => ({ id: 's' + i, name: '스프라이트 ' + i, type: 'rect', x: 50, y: 50, width: 10, height: 10,
      modules: i ? [] : [{ id: 'v', type: 'value_link', name: 'v', enabled: true, params: { target: 'sprite' } }] })) }] }); jspenApp.selectSprite('s0'); });
    assert.equal(await page.isVisible('#inpX'), false, 'still folded');
    await page.click('.ps-prop-header:has-text("변형")');
    assert.ok(await page.isVisible('#inpX'));
    await page.click('[data-insp-tab="module"]');
    await page.click('[data-param-key="targetSpriteId"]');
    await page.fill('.jspen-combo-input', '트 17');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => jspenApp.doc.findSpriteById('s0').modules[0].params.targetSpriteId), 's17');
  });
});

test('web workspace shows the page live, cut off from the studio', async () => {
  await studio(async ({ page }) => {
    await page.click('#workspaceTabs [data-workspace="web"]');
    await page.waitForSelector('.jspen-web-stage iframe');
    const frame = await (await page.$('.jspen-web-stage iframe')).contentFrame();
    await frame.waitForSelector('[data-sid="a"]');
    assert.equal(await frame.evaluate(() => { try { return !!window.parent.jspenApp; } catch (e) { return 'blocked'; } }), 'blocked');
    await page.evaluate(() => { jspenApp.doc.findSpriteById('a').fill = '#ff0000'; jspenApp.doc.saveState(); });
    await page.waitForFunction(() => /ff0000/.test(document.querySelector('.jspen-web-stage iframe').srcdoc));
    assert.equal(await page.textContent('#saveState'), '바뀐 내용 있음');
    await page.click('[data-web-w="390"]');
    assert.equal(await page.evaluate(() => document.querySelector('.jspen-web-stage iframe').style.width), '390px');
  });
});

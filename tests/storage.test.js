// What the studio keeps: undo history with embedded files held once, files
// kept inside the document (audio), preferences, and the recovery copy.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openStudio } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); });
after(async () => { if (s) await s.browser.close(); if (server) await server.stop(); });

// A PNG of random pixels: about `side * side * 4` bytes that do not compress.
const noisePng = (page, side) => page.evaluate(n => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(n, n);
  for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3) ? 255 : Math.floor(Math.random() * 256);
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}, side);

const loadImageDoc = (page, png) => page.evaluate(src => jspenApp.loadProjectFromJSON({ name: 'img', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [
  { id: 'pic', name: 'pic', type: 'image', x: 200, y: 200, width: 200, height: 200, imageUrl: src },
  { id: 'box', name: 'box', type: 'rect', x: 500, y: 300, width: 80, height: 80, fill: '#00ff00' }] }] }), png);

const historyState = page => page.evaluate(() => {
  const d = jspenApp.doc;
  return { steps: d.history.length, snapshots: d.history.reduce((n, h) => n + h.length, 0), files: d.historyAssets.size, size: d.historySize(),
    image: String((d.findSpriteById('pic') || {}).imageUrl || '').length, x: d.findSpriteById('box').x, dirty: jspenApp.isDirty() };
});

test('undo history keeps an embedded image once, however many steps there are', async () => {
  const { page } = s;
  const png = await noisePng(page, 300);
  assert.ok(png.length > 300000, `test image is big enough (${png.length})`);
  await loadImageDoc(page, png);
  await page.evaluate(() => { for (let i = 1; i <= 25; i++) { jspenApp.doc.findSpriteById('box').x = 500 + i; jspenApp.doc.saveState(); } });
  let h = await historyState(page);
  assert.equal(h.steps, 26);
  assert.equal(h.files, 1);
  assert.ok(h.snapshots < png.length / 2, `26 snapshots take ${h.snapshots} characters, the image alone ${png.length}`);
  assert.ok(h.size < png.length * 1.5);

  // Undo and redo bring back the whole document, image included.
  await page.evaluate(() => { const d = jspenApp.doc; d.findSpriteById('pic').imageUrl = ''; d.saveState(); d.undo(); jspenApp.refreshUI(); });
  h = await historyState(page);
  assert.deepEqual([h.image, h.x], [png.length, 525]);
  await page.evaluate(() => { while (jspenApp.doc.undo()) { /* back to the opened state */ } jspenApp.refreshUI(); });
  h = await historyState(page);
  assert.deepEqual([h.image, h.x, h.dirty], [png.length, 500, false]);
  await page.evaluate(() => { while (jspenApp.doc.redo()) { /* forward again */ } });
  assert.deepEqual([(await historyState(page)).image, (await historyState(page)).x], [0, 525]);

  // An image that only undone steps used is forgotten once those steps are gone.
  const other = await noisePng(page, 120);
  await page.evaluate(src => {
    const d = jspenApp.doc;
    d.undo();                                  // image is back
    d.findSpriteById('pic').imageUrl = src; d.saveState();
    d.undo();
    d.findSpriteById('box').x = 9; d.saveState();   // cuts the step that used the other image
  }, other);
  assert.equal((await historyState(page)).files, 1);
  assert.deepEqual(s.errors, []);
});

test('undo history survives the live preview and a file that fails to open', async () => {
  const { page } = s;
  const png = await noisePng(page, 200);
  await loadImageDoc(page, png);
  await page.evaluate(() => { const d = jspenApp.doc; d.findSpriteById('pic').imageUrl = ''; d.saveState(); });

  await page.evaluate(() => { jspenApp.toggleModulePreview(true); jspenApp.doc.findSpriteById('box').x = 1; jspenApp.doc.saveState(); jspenApp.toggleModulePreview(false); });
  assert.equal(await page.evaluate(() => jspenApp.doc.historyHold), null);
  assert.equal(await page.evaluate(() => jspenApp.loadProjectFromJSON('{ "layers": 5 }')), false);
  assert.equal(await page.evaluate(() => jspenApp.doc.historyHold), null);
  assert.equal(await page.evaluate(() => { jspenApp.doc.undo(); return jspenApp.doc.findSpriteById('pic').imageUrl.length; }), png.length);

  // Opening another document lets go of the files of the one it replaced.
  await page.evaluate(() => jspenApp.loadProjectFromJSON({ name: 'empty', width: 400, height: 300, layers: [{ id: 'L', name: 'L', sprites: [] }] }));
  assert.equal(await page.evaluate(() => jspenApp.doc.historyAssets.size), 0);
});

test('audio: a file can be kept inside the document, and is one undo step', async () => {
  const { page } = s;
  await page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'snd', width: 800, height: 600, layers: [{ id: 'L', name: 'L', sprites: [
      { id: 'a', name: 'a', type: 'rect', x: 100, y: 100, width: 50, height: 50, modules: [
        { id: 'm', type: 'audio_clip', name: '소리', enabled: true, params: { condition: 'always', audioUrl: '', volume: 0.8, trigger: 'click', listenSignal: '', loop: false } },
        { id: 'v', type: 'video_player', name: '영상', enabled: true, params: { condition: 'always', videoUrl: 'clip.webm' } }] }] }] });
    const d = jspenApp.doc;
    d.selectedSpriteId = 'a'; d.selectedModuleId = 'm';
    jspenApp.refreshUI();
  });
  const audioUrl = () => page.evaluate(() => jspenApp.doc.findSpriteById('a').modules[0].params.audioUrl);
  const pick = async file => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#inspectorContainer [data-param-file="audioUrl"]')]);
    await chooser.setFiles(file);
  };
  assert.equal(await page.locator('#inspectorContainer input[data-param-key="audioUrl"]').count(), 1, 'a URL can still be typed');

  // Too big: refused, nothing changes.
  await pick({ name: 'long.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await page.waitForFunction(() => /너무 큽니다/.test(document.body.textContent));
  assert.equal(await audioUrl(), '');
  // Not audio: refused.
  await pick({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await page.waitForFunction(() => /지원하지 않는/.test(document.body.textContent));
  assert.equal(await audioUrl(), '');

  // The type comes from the file name; what the browser reports is not trusted.
  await pick({ name: 'ding.WAV', mimeType: 'application/octet-stream', buffer: Buffer.alloc(2048, 1) });
  await page.waitForFunction(() => jspenApp.doc.findSpriteById('a').modules[0].params.audioUrl !== '');
  assert.match(await audioUrl(), /^data:audio\/wav;base64,/);
  assert.match(await page.locator('#inspectorContainer').textContent(), /문서에 넣은 파일 · 2KB/);
  assert.equal(await page.locator('#inspectorContainer input[data-param-key="audioUrl"]').count(), 0, 'the data is not shown as text');

  await page.evaluate(() => { jspenApp.doc.undo(); jspenApp.refreshUI(); });
  assert.equal(await audioUrl(), '');
  await page.evaluate(() => { jspenApp.doc.redo(); jspenApp.doc.selectedModuleId = 'm'; jspenApp.refreshUI(); });
  await page.click('#inspectorContainer [data-param-clear="audioUrl"]');
  assert.equal(await audioUrl(), '');

  // The note on what the desktop app cannot play is for the desktop app only.
  await page.evaluate(() => { jspenApp.doc.selectedModuleId = 'v'; jspenApp.refreshUI(); });
  assert.equal(await page.locator('#inspectorContainer input[data-param-key="videoUrl"]').count(), 1);
  assert.doesNotMatch(await page.locator('#inspectorContainer').textContent(), /데스크톱 앱은/);
  assert.deepEqual(s.errors, []);
});

test('preferences stay in localStorage in the browser; the recovery copy is desktop only', async () => {
  const { page } = s;
  const r = await page.evaluate(() => {
    localStorage.removeItem('jspen_custom_shortcuts');
    jspenApp.settingsModal.saveShortcuts();
    const saved = JSON.parse(localStorage.getItem('jspen_custom_shortcuts'));
    jspenApp.tutorial.markSeen();
    jspenApp.autosave(); // nothing to do outside the desktop shell
    return { undo: saved.undo, seen: localStorage.getItem('jspen.tutorial'), desktop: JSPenNative.isDesktop };
  });
  assert.deepEqual(r, { undo: 'Ctrl + Z', seen: 'seen', desktop: false });

  // What the desktop shell calls with the copy of the last run.
  const rec = await page.evaluate(() => {
    const ok = jspenApp.openRecovered(JSON.stringify({ name: 'left behind', width: 400, height: 300, layers: [{ id: 'L', name: 'L', sprites: [] }] }));
    return { ok, name: jspenApp.doc.name, dirty: jspenApp.isDirty() };
  });
  assert.deepEqual(rec, { ok: true, name: 'left behind', dirty: true });
  assert.equal(await page.evaluate(() => jspenApp.openRecovered('not json')), false);
  assert.deepEqual(s.errors, []);
});

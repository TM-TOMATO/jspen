// Keys on module settings; carousel, tabs, countdown and video modules.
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

const load = (page, layers) => page.evaluate(l => jspenApp.loadProjectFromJSON({ name: 't', width: 800, height: 600, layers: l }), layers);

test('module settings get keys too: numbers and colours, saved with the file', async () => {
  await studio(async ({ page }) => {
    await load(page, [{ name: 'L', sprites: [{ id: 'a', name: 'A', type: 'rect', x: 200, y: 200, width: 100, height: 100, modules: [
      { id: 'p', type: 'pulse_scale', name: '펄스', enabled: true, params: { condition: 'always', minScale: 0.9, maxScale: 1.1, speed: 1 } },
      { id: 'f', type: 'particle_emitter', name: '파티클', enabled: true, params: { condition: 'always', particleColor: '#ff0000' } }] }] }]);
    await page.evaluate(() => { const d = jspenApp.doc; d.selectedSpriteId = 'a'; d.selectedModuleId = 'p'; jspenApp.refreshUI(); });
    await page.click('.jspen-key-btn[data-key-prop="mod:p:speed"]');
    const r = await page.evaluate(() => {
      const d = jspenApp.doc, sp = d.findSpriteById('a'), ins = jspenApp.inspector;
      d.setFrame(30); sp.modules[0].params.speed = 5; ins.toggleKey(sp, 'mod:p:speed', 'set');
      d.setFrame(0); ins.toggleKey(sp, 'mod:f:particleColor', 'set');
      d.setFrame(30); sp.modules[1].params.particleColor = '#0000ff'; ins.toggleKey(sp, 'mod:f:particleColor', 'set');
      d.setFrame(15);
      jspenApp.timeline.renderTracks();
      const copy = new DocumentModel(); copy.loadFromData(d.toJSON(), false); copy.setFrame(15);
      return { speed: sp.modules[0].params.speed, color: sp.modules[1].params.particleColor, reloaded: copy.findSpriteById('a').modules[0].params.speed,
        tracks: [...document.querySelectorAll('#tlTrackTree .tl-track-name')].map(e => e.textContent).filter(t => t.includes(' · ')) };
    });
    assert.equal(r.speed, 3);
    assert.equal(r.color, '#800080');
    assert.equal(r.reloaded, 3);
    assert.deepEqual(r.tracks, ['펄스 · 빠르기 (초당 횟수)', '파티클 · 색']);
  });
});

test('no clutter: settings read once get no keys, the trigger help says it once, sticky has no "멈추면"', async () => {
  await studio(async ({ page }) => {
    await load(page, [{ name: 'L', sprites: [{ id: 'a', name: 'A', type: 'rect', x: 200, y: 200, width: 100, height: 100, modules: [
      { id: 'v', type: 'video_player', name: '영상', enabled: true, params: { condition: 'always' } },
      { id: 's', type: 'sticky_scroll', name: '고정', enabled: true, params: { condition: 'always' } }] }] }]);
    const look = id => page.evaluate(m => {
      const d = jspenApp.doc; d.selectedSpriteId = 'a'; d.selectedModuleId = m; jspenApp.refreshUI();
      return { keys: document.querySelectorAll('.jspen-key-btn[data-key-prop^="mod:"]').length,
        fields: [...document.querySelectorAll('[data-param-key]')].map(e => e.dataset.paramKey),
        help: document.querySelector('#modCondSection').innerText.split('\n').filter(l => l.includes('미리보기')).length };
    }, id);
    const v = await look('v'), s = await look('s');
    assert.equal(v.keys, 0, 'a video start position is read once');
    assert.equal(v.help, 1, 'one line about when it runs');
    assert.ok(!s.fields.includes('onStop') && !s.fields.includes('returnTime'), s.fields.join());
  });
});

test('carousel, tabs, countdown and video modules', async () => {
  await studio(async ({ page }) => {
    const r = await page.evaluate(() => {
      const M = (id, type, params) => ({ id, type, name: type, enabled: true, params: Object.assign({}, MODULE_REGISTRY[type].defaultParams, params) });
      const R = (id, x, y, extra = {}) => Object.assign({ id, name: id, type: 'rect', x, y, width: 100, height: 60, fill: '#333333' }, extra);
      jspenApp.loadProjectFromJSON({ name: 'm', width: 800, height: 600, layers: [
        { id: 'slides', name: 'slides', sprites: [R('s3', 400, 100), R('s2', 400, 100), R('s1', 400, 100)] },
        { id: 'btns', name: 'btns', sprites: [R('b2', 200, 300), R('b1', 100, 300)] },
        { id: 'panels', name: 'panels', sprites: [R('p2', 400, 400), R('p1', 400, 400)] },
        { id: 'ctl', name: 'ctl', sprites: [
          R('car', 400, 100, { modules: [M('cm', 'carousel', { slidesLayerId: 'slides', interval: 1, duration: 0.2, changeSignal: 'slid', nextSignal: 'go' })] }),
          R('tab', 600, 300, { modules: [M('tm', 'tabs_switch', { buttonsLayerId: 'btns', panelsLayerId: 'panels', activeFill: '#ff0000' })] }),
          R('cd', 600, 500, { width: 200, modules: [M('cdm', 'countdown', { seconds: 2, format: 'ms', endText: '끝', endSignal: 'done' })] }),
          R('vid', 100, 500, { modules: [M('vm', 'video_player', { videoUrl: 'clip.webm', playOn: 'click' })] })
        ] }] });
      const Engine = jspenApp.moduleEngine.constructor, d = jspenApp.doc, e = new Engine(d);
      // Names starting with ~ are a preset's own (internal) signals.
      const sigs = []; const em = e.bus.emitSignal; e.bus.emitSignal = (n, a, b) => { if (!String(n).startsWith('~')) sigs.push(n); em(n, a, b); };
      e.start();
      const rt = id => d.findSpriteById(id).runtime;
      const step = (n, at) => { for (let i = 0; i < n; i++) { const m = at ? { x: at[0], y: at[1] } : { x: -999, y: -999 }; e.update(1 / 60, m, m, false, !!at && i === 0, at ? { ...m } : null); } };
      const shown = () => ['s1', 's2', 's3'].filter(i => rt(i).visible);
      step(1); const first = shown(); const cd0 = Engine.getText(d.findSpriteById('cd'));
      step(80); const second = shown();
      e.bus.emitSignal('go'); step(20); const third = shown();
      const tab0 = [rt('p1').visible, rt('p2').visible, d.findSpriteById('b1').fill];
      step(1, [200, 300]); step(20);
      const tab1 = [rt('p1').visible, rt('p2').visible, d.findSpriteById('b1').fill, d.findSpriteById('b2').fill];
      step(1, [100, 500]); const v1 = rt('vid')._videoPlay; step(1, [100, 500]); const v2 = rt('vid')._videoPlay;
      step(60); const cdEnd = Engine.getText(d.findSpriteById('cd'));
      const web = jspenApp.generateWebsiteHTML(true);
      return { first, second, third, cd0, cdEnd, tab0, tab1, video: [v1, v2], sigs: [...new Set(sigs)].sort(),
        videoTag: /<video src="clip\.webm"[^>]* muted loop/.test(web), words: Engine.formatDuration(93784, 'words') };
    });
    assert.deepEqual(r.first, ['s1'], 'the top of the layer list is the first slide');
    assert.deepEqual(r.second, ['s2']);
    assert.deepEqual(r.third, ['s3'], 'a signal moves on');
    assert.equal(r.cd0, '00:02');
    assert.equal(r.cdEnd, '끝');
    assert.deepEqual(r.tab0, [true, false, '#ff0000']);
    assert.deepEqual(r.tab1, [false, true, '#333333', '#ff0000']);
    assert.deepEqual(r.video, [true, false], 'click plays, click again pauses');
    assert.deepEqual(r.sigs, ['done', 'go', 'slid']);
    assert.ok(r.videoTag, 'a real <video> in the website');
    assert.equal(r.words, '1일 2시간 3분 4초');
  });
});

test('a video module plays its frames on the canvas', async () => {
  await studio(async ({ page }) => {
    // A short clip recorded in the page, served as clip.webm.
    const b64 = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 160; c.height = 90; document.body.appendChild(c);
      const g = c.getContext('2d'), rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }), chunks = [];
      rec.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data); };
      rec.start(100);
      const t0 = performance.now();
      await new Promise(res => { const iv = setInterval(() => { const t = (performance.now() - t0) / 1000; g.fillStyle = 'hsl(' + (t * 360) + ',80%,50%)'; g.fillRect(0, 0, 160, 90); if ((t > 1.2 && chunks.reduce((n, b) => n + b.size, 0) > 4000) || t > 15) { clearInterval(iv); res(); } }, 33); });
      rec.stop(); await new Promise(res => { rec.onstop = res; }); c.remove();
      const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
      let s = ''; for (const x of buf) s += String.fromCharCode(x);
      return btoa(s);
    });
    await page.route('**/clip.webm', route => route.fulfill({ status: 200, contentType: 'video/webm', body: Buffer.from(b64, 'base64') }));
    await load(page, [{ name: 'L', sprites: [{ id: 'v', name: 'V', type: 'rect', x: 400, y: 300, width: 320, height: 180, fill: '#000000', cornerRadius: 20,
      modules: [{ id: 'vm', type: 'video_player', name: '영상', enabled: true, params: { condition: 'always', videoUrl: 'clip.webm', playOn: 'load', loop: true, muted: true } }] }] }]);
    await page.evaluate(() => jspenApp.renderCanvas());
    await page.waitForFunction(() => { const v = jspenApp.doc.findSpriteById('v')._video; return v && v.readyState >= 2; }, null, { timeout: 20000 })
      .catch(async e => { throw new Error('clip ' + b64.length + ' b64 chars; ' + JSON.stringify(await page.evaluate(() => { const v = jspenApp.doc.findSpriteById('v')._video; return v && { rs: v.readyState, ns: v.networkState, err: v.error && v.error.message, w: v.videoWidth }; }))); });
    const edit = await page.evaluate(() => jspenApp.doc.findSpriteById('v')._video.paused);
    await page.evaluate(() => jspenApp.toggleModulePreview(true));
    await page.waitForFunction(() => jspenApp.doc.findSpriteById('v')._video.currentTime > 0.2, null, { timeout: 20000 });
    const center = await page.evaluate(() => {
      const s = jspenApp.renderer.worldToScreen(400, 300), c = document.querySelector('#viewportCanvas');
      return [...c.getContext('2d').getImageData(Math.round(s.x), Math.round(s.y), 1, 1).data].slice(0, 3);
    });
    await page.evaluate(() => jspenApp.toggleModulePreview(false));
    assert.equal(edit, true, 'still while editing');
    assert.ok(Math.max(...center) > 60, 'video colour drawn, not the black fill: ' + center);
  });
});

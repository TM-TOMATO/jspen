// Export tests: JS/HTML player fidelity, website export, XSS in exports.
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { startServer, openStudio, canvasMismatchPct } = require('./helpers');

let server, s;
before(async () => { server = await startServer(); s = await openStudio(server.url); });
after(async () => { if (s) await s.browser.close(); if (server) await server.stop(); });

// Render the artboard with the studio renderer on the real viewport canvas
// (so CSS applies exactly as in the studio) and return a PNG + exported HTML.
const RENDER_STUDIO = async (file) => {
  if (file) jspenApp.loadProjectFromJSON(await JSPenNative.loadJSON('templates/' + file));
  const doc = jspenApp.doc;
  const c = jspenApp.renderer.canvas; const keep = [c.width, c.height];
  c.width = doc.width; c.height = doc.height;
  doc.layers.forEach(l => l.sprites.forEach(sp => { sp._wrapCache = null; }));
  const r = new jspenApp.renderer.constructor(c, doc); r.panX = 0; r.panY = 0; r.zoom = 1;
  const ctx = c.getContext('2d');
  if (!doc.transparentBackground) { ctx.fillStyle = doc.backgroundColor; ctx.fillRect(0, 0, doc.width, doc.height); }
  for (const l of doc.layers) if (l.visible) r.drawLayer(ctx, l);
  const png = c.toDataURL();
  c.width = keep[0]; c.height = keep[1]; jspenApp.renderCanvas();
  return { png, html: PhotoshopJSExporter.generateHTML(doc), js: PhotoshopJSExporter.generateJS(doc), w: doc.width, h: doc.height };
};

test('exported JS draws every template exactly like the studio', async () => {
  const files = await s.page.evaluate(async () => (await JSPenNative.loadJSON('templates/manifest.json')).map(t => t.file));
  for (const f of files) {
    const out = await s.page.evaluate(RENDER_STUDIO, f);
    const q = await s.browser.newPage({ viewport: { width: out.w, height: out.h }, deviceScaleFactor: 1 });
    const errs = []; q.on('pageerror', e => errs.push(e.message));
    await q.setContent(out.html);
    await q.waitForTimeout(300);
    const pct = await canvasMismatchPct(q, out.png);
    await q.close();
    assert.deepEqual(errs, [], f);
    assert.ok(pct < 0.01, `${f}: ${pct.toFixed(3)}% pixels differ`);
  }
});

test('exported JS is valid standalone JavaScript', async () => {
  const out = await s.page.evaluate(RENDER_STUDIO, 'hero.jspen');
  assert.doesNotThrow(() => new vm.Script(out.js));
});

test('exports escape document content (no XSS)', async () => {
  const out = await s.page.evaluate(() => {
    const doc = jspenApp.doc;
    const sp = doc.layers.flatMap(l => l.sprites)[0];
    sp.text = '</script><script>window.__x2=1</script>';
    sp.linkUrl = ' JaVa\tScript:alert(1)';
    sp.tag = 'img src=x onerror=alert(1)';
    doc.name = '</title><script>window.__x3=1</script>';
    return { web: jspenApp.generateWebsiteHTML(false), html: PhotoshopJSExporter.generateHTML(doc) };
  });
  for (const html of [out.web, out.html]) {
    const q = await s.browser.newPage();
    const dialogs = []; q.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await q.setContent(html); await q.waitForTimeout(200);
    const r = await q.evaluate(() => ({ x2: window.__x2, x3: window.__x3, js: [...document.querySelectorAll('[href]')].some(a => /script:/i.test(a.getAttribute('href'))) }));
    await q.close();
    assert.deepEqual(r, { x2: undefined, x3: undefined, js: false });
    assert.deepEqual(dialogs, []);
  }
});

test('website preview page scripts are valid (no SyntaxError)', async () => {
  const html = await s.page.evaluate(() => jspenApp.generateWebsiteHTML(false));
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length > 0);
  for (const code of scripts) assert.doesNotThrow(() => new vm.Script(code));
});

test('exported player plays keyframes and renders sharply at devicePixelRatio 2', async () => {
  const html = await s.page.evaluate(() => {
    jspenApp.loadProjectFromJSON({ name: 'kf', width: 400, height: 300, transparentBackground: false, backgroundColor: '#000000',
      layers: [{ name: 'L', sprites: [{ name: 'box', type: 'rect', x: 50, y: 150, width: 40, height: 40, fill: '#ff0000' }] }] });
    const sp = jspenApp.doc.layers[0].sprites[0];
    sp.addKeyframe('x', 0, 50); sp.addKeyframe('x', 10, 350);
    jspenApp.doc.setFrame(0);
    return PhotoshopJSExporter.generateHTML(jspenApp.doc);
  });
  const q = await s.browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 2 });
  await q.setContent(html);
  await q.waitForTimeout(800); // > 10 frames at 30 fps
  const r = await q.evaluate(() => {
    const c = document.querySelector('canvas');
    const px = (x, y) => Array.from(c.getContext('2d').getImageData(x * 2, y * 2, 1, 1).data).slice(0, 3).join(',');
    return { size: c.width + 'x' + c.height, left: px(50, 150) };
  });
  await q.close();
  assert.equal(r.size, '800x600');
  assert.notEqual(r.left, '255,0,0', 'box moved away from its start position');
});

test('static and link-only exports stay small, links still work, fallback text is present', async () => {
  const out = await s.page.evaluate(async () => {
    jspenApp.loadProjectFromJSON(await JSPenNative.loadJSON('templates/navbar.jspen'));
    const doc = jspenApp.doc;
    const linkSprite = doc.layers.flatMap(l => l.sprites).find(sp => (sp.modules || []).some(m => m.type === 'hyperlink' && /^https?:/.test(m.params?.url || '')));
    return { js: PhotoshopJSExporter.generateJS(doc), html: PhotoshopJSExporter.generateHTML(doc), web: jspenApp.generateWebsiteHTML(true),
      w: doc.width, h: doc.height, link: linkSprite ? { x: linkSprite.x, y: linkSprite.y } : null };
  });
  assert.ok(out.js.length < 140 * 1024, `link-only JS export is ${Math.round(out.js.length / 1024)} KB`);
  assert.ok(!/JSPenWebRuntime/.test(out.web), 'no runtime for a static website');
  assert.match(out.html, /<canvas id="viewportCanvas" aria-label="[^"]+"><(p|a)/, 'fallback content inside the canvas');
  assert.ok(out.link, 'template has an external link');
  const q = await s.browser.newPage({ viewport: { width: out.w, height: Math.max(out.h, 200) }, deviceScaleFactor: 1 });
  await q.setContent(out.html); await q.waitForTimeout(300);
  const [popup] = await Promise.all([q.context().waitForEvent('page', { timeout: 5000 }), q.mouse.click(out.link.x, out.link.y)]);
  await popup.close(); await q.close();
});

// Website export must lay out text and shapes like the canvas renderer:
// text_label alignment comes from the module, and the 16px/8px text inset
// applies only to sprites that show text (so small shapes keep their size).
test('website export keeps text_label alignment and the size of small shapes', async () => {
  const web = await s.page.evaluate(() => {
    const label = (text, textAlign) => ({ id: 'mod_' + textAlign, type: 'text_label', name: 'text', enabled: true,
      params: { text, fontSize: 20, color: '#ffffff', fontWeight: 'bold', textAlign, lineHeight: 1.35 } });
    const box = (id, type, x, y, width, height, modules = []) => ({ id, name: id, type, x, y, width, height, rotation: 0,
      scaleX: 1, scaleY: 1, opacity: 1, fill: '#334155', stroke: '#000000', strokeWidth: 0, cornerRadius: 0, visible: true, modules });
    jspenApp.loadProjectFromJSON({ name: 'align', width: 400, height: 240, backgroundColor: '#111111', transparentBackground: false,
      layers: [{ name: 'L', sprites: [
        box('left', 'rect', 200, 40, 300, 50, [label('Left', 'left')]),
        box('right', 'rect', 200, 100, 300, 50, [label('Right', 'right')]),
        box('center', 'rect', 200, 160, 300, 50, [label('Mid', 'center')]),
        box('dot', 'circle', 380, 220, 10, 10),
        box('chip', 'rect', 40, 220, 24, 12)
      ] }] });
    return jspenApp.generateWebsiteHTML(true);
  });
  const q = await s.browser.newPage({ viewport: { width: 400, height: 240 }, deviceScaleFactor: 1 });
  await q.setContent(web); await q.waitForTimeout(200);
  const m = await q.evaluate(() => {
    const out = {};
    const k = document.getElementById('webArtboard').getBoundingClientRect().width / 400; // artboard scale
    for (const el of document.querySelectorAll('[data-sid]')) {
      const r = el.getBoundingClientRect();
      const text = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
      let t = null;
      if (text) { const range = document.createRange(); range.selectNodeContents(text); const tr = range.getBoundingClientRect(); t = { left: (tr.left - r.left) / k, right: (r.right - tr.right) / k }; }
      out[el.dataset.sid] = { w: Math.round(r.width / k), h: Math.round(r.height / k), t };
    }
    return out;
  });
  await q.close();
  assert.deepEqual([m.dot.w, m.dot.h], [10, 10], 'a 10px circle stays 10px');
  assert.deepEqual([m.chip.w, m.chip.h], [24, 12], 'a small shape without text keeps its size');
  assert.ok(Math.abs(m.left.t.left - 16) <= 1, `left-aligned text starts at the 16px inset (${m.left.t.left.toFixed(1)})`);
  assert.ok(Math.abs(m.right.t.right - 16) <= 1, `right-aligned text ends at the 16px inset (${m.right.t.right.toFixed(1)})`);
  assert.ok(Math.abs(m.center.t.left - m.center.t.right) <= 1, 'centered text stays centered');
});

// Exports embed only the engine code of the modules a document has: the
// module cases of the update loop and the preset definitions of every other
// module are left out. Each single-module engine must still be valid code,
// and an exported document must still run its modules.
test('exports embed only the engine code of the modules the document uses', async () => {
  const out = await s.page.evaluate(() => {
    const docWith = (modules) => ({ name: 'p', width: 300, height: 200, backgroundColor: '#111111', transparentBackground: false,
      layers: [{ name: 'L', sprites: [{ id: 'a', name: 'a', type: 'rect', x: 150, y: 100, width: 60, height: 60, rotation: 0,
        scaleX: 1, scaleY: 1, opacity: 1, fill: '#38bdf8', stroke: '#000000', strokeWidth: 0, cornerRadius: 0, visible: true,
        modules: modules.map((type, i) => ({ id: 'm' + i, type, name: type, enabled: true,
          params: JSON.parse(JSON.stringify(MODULE_REGISTRY[type].defaultParams || {})) })) }] }] });
    const full = PhotoshopJSExporter.compactSource(jspenApp.moduleEngine.constructor.toString()).length;
    const engines = {};
    for (const type of Object.keys(MODULE_REGISTRY)) {
      const used = PhotoshopJSExporter.usedModuleTypes(docWith([type]));
      engines[type] = PhotoshopJSExporter.compactSource(PhotoshopJSExporter.engineSource(used));
    }
    const exportOf = (modules) => { jspenApp.loadProjectFromJSON(docWith(modules)); return PhotoshopJSExporter.generateHTML(jspenApp.doc); };
    return {
      full, engines,
      used: [...PhotoshopJSExporter.usedModuleTypes(docWith(['motion_wave']))].sort(),
      scriptKeepsAll: PhotoshopJSExporter.usedModuleTypes(docWith(['custom_script'])) === null,
      // A module nested in a second view's data still counts.
      nested: [...PhotoshopJSExporter.usedModuleTypes({ layers: [], views: { mobile: { layers: [{ sprites: [{ modules: [{ type: 'physics_body' }] }] }] } } })],
      html: { preset: exportOf(['motion_wave']), engine: exportOf(['physics_body']) }
    };
  });
  // Every single-module engine parses as a class.
  for (const [type, src] of Object.entries(out.engines)) {
    assert.doesNotThrow(() => new vm.Script('(' + src + ')'), type);
    assert.ok(src.length <= out.full, type);
  }
  const wave = out.engines.motion_wave;
  assert.ok(wave.includes('motion_wave: (p)'), 'the used preset is kept');
  assert.ok(!wave.includes('carousel: (p'), 'unused presets are left out');
  assert.ok(!/case 'physics_body'/.test(wave), 'unused module cases are left out');
  assert.ok(/case 'value_link'/.test(wave), 'the basic blocks presets run as are kept');
  assert.ok(wave.length < out.full * 0.65, `one preset: ${(wave.length / 1024).toFixed(1)} KB of ${(out.full / 1024).toFixed(1)} KB`);
  assert.ok(!out.engines.physics_body.includes('motion_wave: (p)'), 'a document without presets has no preset definitions');
  assert.ok(out.used.includes('value_link') && out.used.includes('action_rules'));
  assert.equal(out.scriptKeepsAll, true, 'a user script keeps the whole engine');
  assert.deepEqual(out.nested, ['physics_body']);
  // The exported players still run a preset and an engine module.
  for (const [kind, html] of Object.entries(out.html)) {
    const q = await s.browser.newPage({ viewport: { width: 300, height: 200 }, deviceScaleFactor: 1 });
    const errs = []; q.on('pageerror', e => errs.push(e.message));
    await q.setContent(html); await q.waitForTimeout(250);
    const a = await q.evaluate(() => document.querySelector('canvas').toDataURL());
    await q.waitForTimeout(400);
    const b = await q.evaluate(() => document.querySelector('canvas').toDataURL());
    await q.close();
    assert.deepEqual(errs, [], kind);
    assert.notEqual(a, b, `${kind} export animates`);
  }
});

// The old implementations of the modules that now run as presets (basic
// blocks, see ModuleEngine.presetDefs in js/bundle.js). They are not part of
// the studio or of exports. tests/presets.test.js loads this file into the
// page and runs each module both ways (ModuleEngine.presetsOn = false / true)
// to check that the presets look the same.
'use strict';

window.installLegacyModules = function (ModuleEngine) {
  ModuleEngine.prototype.runLegacy = function (type, sprite, mod, p, ctx, clock, dt, layer) {
    switch (type) {
      case 'hover_proximity': {
        // Hover or within detectionRadius of the sprite edge: scale up and signal.
        const radius = Math.max(0, parseFloat(p.detectionRadius) || 0);
        const hw = (sprite.width * (sprite.scaleX || 1)) / 2 + radius;
        const hh = (sprite.height * (sprite.scaleY || 1)) / 2 + radius;
        const near = sprite.runtime.isHovered ||
          (Math.abs(this.bus.mouse.x - sprite.runtime.x) <= hw && Math.abs(this.bus.mouse.y - sprite.runtime.y) <= hh);
        const target = near ? (parseFloat(p.scaleOnHover) || 1) : 1;
        const cur = sprite.runtime._hoverScale || 1;
        const next = cur + (target - cur) * Math.min(1, dt * 12);
        sprite.runtime._hoverScale = next;
        sprite.runtime.scaleX *= next;
        sprite.runtime.scaleY *= next;
        if (near && !sprite.runtime._wasNear) this.bus.emitSignal('hover_enter', sprite.id);
        if (!near && sprite.runtime._wasNear) this.bus.emitSignal('hover_exit', sprite.id);
        sprite.runtime._wasNear = near;
        sprite.runtime.isTriggered = sprite.runtime.isTriggered || near;
        break;
      }

      case 'keyboard_trigger': {
        // Arrow keys / WASD move the sprite; any configured key emits a signal.
        const speed = parseFloat(p.moveSpeed) || 5;
        const k = this.bus.keyState;
        const step = speed * 60 * dt;
        if (k.ArrowLeft || k.KeyA) sprite.runtime.x -= step;
        if (k.ArrowRight || k.KeyD) sprite.runtime.x += step;
        if (k.ArrowUp || k.KeyW) sprite.runtime.y -= step;
        if (k.ArrowDown || k.KeyS) sprite.runtime.y += step;
        const tk = p.targetKey || 'ArrowRight';
        if (k[tk]) this.bus.emitSignal('key_' + tk, sprite.id);
        break;
      }

      case 'signal_relay': {
        const inSig = p.inputSignal || '*';
        const outSig = p.outputSignal || 'signal_relayed';
        const delay = parseFloat(p.delaySec !== undefined ? p.delaySec : 0.3);

        sprite.runtime._relayQueue = sprite.runtime._relayQueue || [];

        if (this.bus.hasSignal(inSig)) {
          const sObj = this.bus.signals.get(inSig) || { time: this.bus.time };
          if (!sprite.runtime._lastHandledSigTime || (sObj.time - sprite.runtime._lastHandledSigTime > 0.15)) {
            sprite.runtime._lastHandledSigTime = sObj.time;
            sprite.runtime._relayQueue.push({
              timer: delay,
              outputSignal: outSig,
              action: p.action || 'emit_signal',
              targetSpriteId: p.targetSpriteId,
              targetModuleId: p.targetModuleId,
              targetLayerId: p.targetLayerId,
              filterEffect: p.filterEffect || 'invert',
              filterValue: parseFloat(p.filterValue !== undefined ? p.filterValue : 100)
            });
          }
        }

        if (sprite.runtime._relayQueue.length > 0) {
          for (let qIdx = sprite.runtime._relayQueue.length - 1; qIdx >= 0; qIdx--) {
            const item = sprite.runtime._relayQueue[qIdx];
            item.timer -= dt;
            if (item.timer <= 0) {
              this.bus.emitSignal(item.outputSignal, sprite.id);
              if (item.targetSpriteId) {
                const tgt = this.doc.findSpriteById(item.targetSpriteId);
                if (tgt) {
                  tgt.runtime.isTriggered = true;
                  this.bus.activeTriggerTargets.add(tgt.id);
                  if (item.action === 'animate_filter' || item.action === 'set_filter') {
                    if (!tgt.filters) tgt.filters = {};
                    tgt.filters[item.filterEffect] = item.filterValue;
                  } else if (item.action === 'toggle_active') {
                    tgt.visible = !tgt.visible;
                  }
                }
              }
              if (item.targetLayerId) {
                const tgtL = this.doc.getLayer(item.targetLayerId);
                if (tgtL) {
                  if (item.action === 'animate_filter' || item.action === 'set_filter') {
                    if (!tgtL.filters) tgtL.filters = {};
                    tgtL.filters[item.filterEffect] = item.filterValue;
                  } else if (item.action === 'toggle_active') {
                    tgtL.visible = !tgtL.visible;
                  }
                }
              }
              sprite.runtime._relayQueue.splice(qIdx, 1);
            }
          }
        }
        break;
      }

      case 'toggle_switch': {
        const inSig = p.inputSignal || '';
        const shouldToggle = (inSig && this.bus.hasSignal(inSig)) || this.clickedOn(sprite);
        if (shouldToggle) {
          if (!sprite.runtime._lastToggleTime || (this.bus.time - sprite.runtime._lastToggleTime > 0.2)) {
            sprite.runtime._lastToggleTime = this.bus.time;
            sprite.runtime.toggleState = (sprite.runtime.toggleState === undefined ? !(p.initialValue || false) : !sprite.runtime.toggleState);
            this.bus.emitSignal(sprite.runtime.toggleState ? 'toggle_on' : 'toggle_off', sprite.id);
          }
        }
        break;
      }

      case 'counter_accumulator': {
        const inSig = p.inputSignal || '';
        const shouldCount = (inSig && this.bus.hasSignal(inSig)) || this.clickedOn(sprite) || sprite.runtime.isTriggered;
        if (shouldCount) {
          if (!sprite.runtime._lastCountTime || (this.bus.time - sprite.runtime._lastCountTime > 0.15)) {
            sprite.runtime._lastCountTime = this.bus.time;
            sprite.runtime.counterValue = (sprite.runtime.counterValue !== undefined ? sprite.runtime.counterValue : (p.startVal || 0)) + (p.stepVal || 1);
            if (p.maxVal !== undefined && sprite.runtime.counterValue > p.maxVal) {
              sprite.runtime.counterValue = p.startVal || 0;
              this.bus.emitSignal('counter_max', sprite.id);
            }
            if (sprite.type === 'text') { sprite.text = String(sprite.runtime.counterValue); sprite._wrapCache = null; }
            this.bus.emitSignal('counter_tick', sprite.id, sprite.runtime.counterValue);
          }
        }
        break;
      }

      case 'math_calculate': {
        const res = ModuleEngine.mathResult(p);
        p.outputResult = res;
        ctx.value = res;

        const tgt = p.targetParam || 'none';
        if (tgt === 'x') sprite.runtime.x = res;
        else if (tgt === 'y') sprite.runtime.y = res;
        else if (tgt === 'rotation') sprite.runtime.rotation = res;
        else if (tgt === 'scaleX') sprite.runtime.scaleX = res;
        else if (tgt === 'scaleY') sprite.runtime.scaleY = res;
        else if (tgt === 'opacity') sprite.runtime.opacity = Math.max(0, Math.min(1, res));
        else if (tgt.startsWith('filter_')) {
          if (!sprite.filters) sprite.filters = {};
          const fltrKey = tgt.replace('filter_', '');
          if (fltrKey === 'opacity') sprite.filters.opacity = Math.max(0, Math.min(100, res));
          else sprite.filters[fltrKey] = res;
        }
        break;
      }

      case 'look_at': {
        let tx = this.bus.mouse.x, ty = this.bus.mouse.y;
        if (p.targetLayerId) {
          const target = this.doc.getLayer(p.targetLayerId)?.primarySprite;
          if (target) { tx = target.runtime.x; ty = target.runtime.y; }
        }
        sprite.runtime.rotation = (Math.atan2(ty - sprite.runtime.y, tx - sprite.runtime.x) * 180 / Math.PI) + (p.rotationOffset || 0);
        break;
      }

      case 'motion_wave': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const amp = num(p.amplitude, 12), freq = num(p.frequency, 1.5), shape = p.shape || 'sine';
        const t = this.bus.time * freq + num(p.phase, 0) / 360;
        const w = ModuleEngine.waveShape(shape, t) * amp;
        const fx = {};
        if (p.axis === 'x') fx.x = w;
        else if (p.axis === 'rotation') fx.rotation = w;
        else if (p.axis === 'both') { fx.x = ModuleEngine.waveShape(shape, t + 0.25) * amp; fx.y = w; }
        else if (p.axis === 'figure8') { fx.x = w; fx.y = ModuleEngine.waveShape(shape, t * 2) * amp * 0.5; }
        else fx.y = w;
        this.applyFx(sprite, mod, fx);
        ctx.value = w;
        break;
      }

      case 'pulse_scale': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const minS = num(p.minScale, 0.9), maxS = num(p.maxScale, 1.1), spd = num(p.speed, 2.0);
        const u = (ModuleEngine.waveShape(p.shape || 'sine', this.bus.time * spd + num(p.phase, 0) / 360) + 1) / 2;
        const s = minS + u * (maxS - minS);
        this.applyFx(sprite, mod, { sx: p.axis === 'y' ? 1 : s, sy: p.axis === 'x' ? 1 : s });
        ctx.value = s;
        break;
      }

      case 'shake_vibrate': {
        // Jitter around the rest position without accumulating drift.
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const rt = sprite.runtime;
        const fade = num(p.fadeTime, 0);
        let intensity = num(p.intensity, 8);
        if (fade > 0) intensity *= Math.max(0, 1 - clock / fade);
        const st = rt._fx && rt._fx[mod.id];
        const due = !st || !st.fx || (this.bus.time - (st.at || 0)) >= 1 / Math.max(1, num(p.rate, 60));
        let fx = st && st.fx ? st.fx : {};
        if (due) {
          const r = () => (Math.random() - 0.5) * intensity;
          fx = p.axis === 'x' ? { x: r() } : p.axis === 'y' ? { y: r() } : p.axis === 'rotation' ? { rotation: r() } : { x: r(), y: r() };
        }
        this.applyFx(sprite, mod, fx);
        if (due) rt._fx[mod.id].at = this.bus.time;
        break;
      }

      case 'rainbow_shift': {
        const spd = parseFloat(p.speed);
        const st = sprite.runtime._fx && sprite.runtime._fx[mod.id];
        const hue = ((st && st.fx ? st.fx.hue : 0) + (isFinite(spd) ? spd : 60) * dt) % 360;
        this.applyFx(sprite, mod, { hue });
        break;
      }

      case 'orbit_spin': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const spd = num(p.speedDegPerSec, 45), radius = num(p.radius, 0);
        const st = sprite.runtime._fx && sprite.runtime._fx[mod.id];
        const angle = (st && st.angle !== undefined ? st.angle : num(p.startAngle, 0)) + spd * dt;
        const fx = {};
        if (p.selfRotate !== false && p.selfRotate !== 'false') fx.rotation = angle % 360;
        if (radius > 0) {
          const a = angle * Math.PI / 180;
          fx.x = Math.cos(a) * radius; fx.y = Math.sin(a) * radius;
        }
        this.applyFx(sprite, mod, fx);
        sprite.runtime._fx[mod.id].angle = angle;
        break;
      }

      case 'carousel': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const layer = p.slidesLayerId ? this.doc.getLayer(p.slidesLayerId) : null;
        const slides = layer ? [...layer.sprites].reverse().filter(o => o !== sprite) : [];
        const n = slides.length;
        if (!n) break;
        const rt = sprite.runtime;
        const loop = p.loop !== false && p.loop !== 'false';
        const st = rt._car || (rt._car = { index: Math.max(0, Math.min(n - 1, Math.round(num(p.startIndex, 1)) - 1)), prev: -1, at: -1e9, dir: 1, last: this.bus.time, seen: {} });
        const go = (to, dir) => {
          to = loop ? ((to % n) + n) % n : Math.max(0, Math.min(n - 1, to));
          if (to === st.index) return;
          st.prev = st.index; st.index = to; st.at = this.bus.time; st.dir = dir; st.last = this.bus.time;
          if (p.changeSignal) this.bus.emitSignal(p.changeSignal, sprite.id, { index: to + 1 });
        };
        const fresh = name => {
          if (!name) return false;
          const t = this.bus.signalTime(name);
          if (t === null || t <= (st.seen[name] ?? -1)) return false;
          st.seen[name] = t;
          return true;
        };
        const every = num(p.interval, 3);
        if (every > 0 && this.bus.time - st.last >= every) go(st.index + 1, 1);
        if (p.clickToAdvance !== false && p.clickToAdvance !== 'false' && this.clickedOn(sprite)) go(st.index + 1, 1);
        if (fresh(p.nextSignal)) go(st.index + 1, 1);
        if (fresh(p.prevSignal)) go(st.index - 1, -1);
        const dur = Math.max(0, num(p.duration, 0.5));
        const e = dur > 0 ? ModuleEngine.ease('easeInOutCubic', Math.min(1, (this.bus.time - st.at) / dur)) : 1;
        const tr = p.transition || 'fade';
        const W = sprite.width * Math.abs(sprite.scaleX || 1), H = sprite.height * Math.abs(sprite.scaleY || 1);
        slides.forEach((sl, i) => {
          const cur = i === st.index, old = i === st.prev && e < 1;
          sl.runtime.visible = cur || old;
          const base = sl.opacity ?? 1;
          let ox = 0, oy = 0, op = 0;
          if (cur || old) {
            const k = cur ? 1 - e : -e; // incoming: from its side to 0; outgoing: from 0 away
            if (tr === 'fade') op = cur ? -(1 - e) * base : -e * base;
            else if (tr === 'slide') ox = k * st.dir * W;
            else if (tr === 'slide_up') oy = k * st.dir * H;
          }
          this.offsetProp(sl, mod, 'x', ox);
          this.offsetProp(sl, mod, 'y', oy);
          this.offsetProp(sl, mod, 'opacity', op);
        });
        ctx.value = st.index + 1;
        break;
      }

      case 'tabs_switch': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const bl = p.buttonsLayerId ? this.doc.getLayer(p.buttonsLayerId) : null, pl = p.panelsLayerId ? this.doc.getLayer(p.panelsLayerId) : null;
        if (!bl || !pl) break;
        const btns = [...bl.sprites].reverse(), panels = [...pl.sprites].reverse();
        const rt = sprite.runtime;
        const st = rt._tabs || (rt._tabs = { index: Math.max(0, Math.round(num(p.startIndex, 1)) - 1), at: -1e9, fills: {} });
        btns.forEach((b, i) => {
          const hit = p.switchOn === 'hover' ? !!b.runtime.isHovered : this.clickedOn(b);
          if (hit && i !== st.index) {
            st.index = i; st.at = this.bus.time;
            if (p.changeSignal) this.bus.emitSignal(p.changeSignal, sprite.id, { index: i + 1 });
          }
        });
        const e = Math.min(1, (this.bus.time - st.at) / Math.max(0.001, num(p.duration, 0.25)));
        panels.forEach((pn, i) => {
          pn.runtime.visible = i === st.index;
          this.offsetProp(pn, mod, 'opacity', i === st.index ? -(1 - e) * (pn.opacity ?? 1) : 0);
        });
        btns.forEach((b, i) => {
          if (st.fills[b.id] === undefined) st.fills[b.id] = b.fill;
          b.fill = i === st.index && p.activeFill ? p.activeFill : st.fills[b.id];
        });
        ctx.value = st.index + 1;
        break;
      }

      case 'marquee_loop': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const dir = p.direction || 'left', horiz = dir === 'left' || dir === 'right';
        const size = horiz ? sprite.width * Math.abs(sprite.scaleX || 1) : sprite.height * Math.abs(sprite.scaleY || 1);
        const span = (horiz ? this.doc.width : this.doc.height) + size + Math.max(0, num(p.gap, 0));
        const st = sprite.runtime._fx && sprite.runtime._fx[mod.id];
        let d = (st && st.dist !== undefined ? st.dist : 0) + num(p.speed, 80) * dt;
        const pos = horiz ? sprite.x : sprite.y;
        // Wrap: leaving one edge, it comes back in from the other.
        const sign = dir === 'left' || dir === 'up' ? -1 : 1;
        const lead = pos + sign * d, half = size / 2, edge = horiz ? this.doc.width : this.doc.height;
        if (sign < 0 && lead + half < 0) d -= span;
        if (sign > 0 && lead - half > edge) d -= span;
        this.applyFx(sprite, mod, horiz ? { x: sign * d } : { y: sign * d });
        sprite.runtime._fx[mod.id].dist = d;
        break;
      }

      case 'sticky_scroll': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const scrollY = (this.bus.scroll && this.bus.scroll.scrollY) || 0;
        const top = sprite.y - sprite.height / 2;
        // Starts following once the page has scrolled past it (minus the offset).
        let off = Math.max(0, scrollY + num(p.topOffset, 0) - top);
        const max = num(p.maxDistance, 0);
        if (max > 0) off = Math.min(off, max);
        this.applyFx(sprite, mod, { y: off });
        ctx.value = off;
        break;
      }

      case 'blink_fade': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const lo = Math.max(0, Math.min(1, num(p.minOpacity, 0.2))), hi = Math.max(0, Math.min(1, num(p.maxOpacity, 1)));
        const u = (ModuleEngine.waveShape(p.shape || 'sine', this.bus.time * num(p.speed, 1)) + 1) / 2;
        const want = lo + (hi - lo) * u;
        const base = sprite.opacity ?? 1;
        this.applyFx(sprite, mod, { opacity: want * base - base });
        ctx.value = want;
        break;
      }

      case 'squash_stretch': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const every = num(p.repeatEvery, 0);
        const t = every > 0 ? clock % every : clock;
        const a = num(p.amount, 0.25) * Math.exp(-num(p.damping, 3) * t) * Math.sin(t * num(p.frequency, 3) * Math.PI * 2);
        this.applyFx(sprite, mod, { sx: 1 + a, sy: 1 - a });
        ctx.value = a;
        break;
      }

      case 'random_wander': {
        const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
        const t = this.bus.time * num(p.speed, 0.4), k = num(p.seed, 1) * 12.9898;
        // A sum of incommensurate sines: smooth, never repeating visibly.
        const n1 = (Math.sin(t * 1.0 + k) + Math.sin(t * 2.31 + k * 1.7) * 0.5 + Math.sin(t * 0.61 + k * 0.3) * 0.3) / 1.8;
        const n2 = (Math.sin(t * 1.17 + k * 2.1) + Math.sin(t * 2.71 + k * 0.9) * 0.5 + Math.sin(t * 0.53 + k * 1.3) * 0.3) / 1.8;
        const r = num(p.radius, 30);
        this.applyFx(sprite, mod, { x: n1 * r, y: n2 * r, rotation: n1 * num(p.rotate, 0) });
        break;
      }

      case 'scroll_progress': {
        const prog = p.range === 'element' ? this.elementProgress(sprite) : this.scrollProgress();
        const e = ModuleEngine.ease(p.easing || 'linear', prog);
        const from = parseFloat(p.fromValue) || 0;
        const to = parseFloat(p.toValue);
        const val = from + ((isFinite(to) ? to : from) - from) * e;
        const prop = p.property || 'y';
        if (p.outputMode === 'absolute') ModuleEngine.setProp(sprite, prop, val);
        else this.offsetProp(sprite, mod, prop, val);
        ctx.value = prog;
        break;
      }

      case 'entrance_animation': {
        const rt = sprite.runtime;
        const start = this.startTime(sprite, mod, p, p.once === false);
        const dur = Math.max(0.01, parseFloat(p.duration) || 0.7);
        const t = start === null ? -1 : this.bus.time - start - (parseFloat(p.delay) || 0);
        const prog = t < 0 ? 0 : ModuleEngine.ease(p.easing || 'easeOutCubic', Math.min(1, t / dur));
        const inv = 1 - prog;
        const dist = parseFloat(p.distance);
        const d = isFinite(dist) ? dist : 40;
        let ox = 0, oy = 0, orot = 0;
        switch (p.effect) {
          case 'fade_down': oy = -d * inv; break;
          case 'fade_in': break;
          case 'slide_left': ox = -d * inv; break;
          case 'slide_right': ox = d * inv; break;
          case 'zoom_in': rt.scaleX *= 0.6 + 0.4 * prog; rt.scaleY *= 0.6 + 0.4 * prog; break;
          case 'zoom_out': rt.scaleX *= 1.4 - 0.4 * prog; rt.scaleY *= 1.4 - 0.4 * prog; break;
          case 'rotate_in': orot = -15 * inv; oy = d * 0.5 * inv; break;
          default: oy = d * inv; // fade_up
        }
        this.offsetProp(sprite, mod, 'x', ox);
        this.offsetProp(sprite, mod, 'y', oy);
        this.offsetProp(sprite, mod, 'rotation', orot);
        this.offsetProp(sprite, mod, 'opacity', -(sprite.opacity ?? 1) * inv);
        ctx.value = prog;
        break;
      }

      case 'state_style': {
        const rt = sprite.runtime, m = this.bus.mouse;
        if (!rt._ssBase) {
          const lbl = (sprite.modules || []).find(x => x.type === 'text_label' && x.enabled !== false);
          rt._ssBase = { fill: sprite.fill, stroke: sprite.stroke, textColor: sprite.textColor, label: lbl ? lbl.params?.color : undefined };
        }
        const hovered = !!rt.isHovered && !this.draggedSprite;
        const pressed = hovered && m.isDown && this.isPointInside(m.pressX, m.pressY, sprite);
        const k = Math.min(1, dt / Math.max(0.01, parseFloat(p.transition) || 0.15));
        rt._ssH = (rt._ssH || 0) + ((hovered ? 1 : 0) - (rt._ssH || 0)) * k;
        rt._ssP = (rt._ssP || 0) + ((pressed ? 1 : 0) - (rt._ssP || 0)) * k;
        const h = rt._ssH, pr = rt._ssP, base = rt._ssBase;
        const mix = ModuleEngine.mixColor;
        if (p.hoverFill || p.pressFill) sprite.fill = mix(mix(base.fill, p.hoverFill, p.hoverFill ? h : 0), p.pressFill, p.pressFill ? pr : 0);
        if (p.hoverStroke) sprite.stroke = mix(base.stroke, p.hoverStroke, h);
        if (p.hoverTextColor) {
          const lbl = (sprite.modules || []).find(x => x.type === 'text_label' && x.enabled !== false);
          if (lbl) lbl.params.color = mix(base.label || '#ffffff', p.hoverTextColor, h);
          else if (sprite.type === 'text') sprite.fill = mix(base.fill, p.hoverTextColor, h);
          else sprite.textColor = mix(base.textColor || '#ffffff', p.hoverTextColor, h);
        }
        const hs = parseFloat(p.hoverScale), ps = parseFloat(p.pressScale);
        let sc = 1 + ((isFinite(hs) ? hs : 1) - 1) * h;
        sc += ((isFinite(ps) ? ps : sc) - sc) * pr;
        rt.scaleX *= sc; rt.scaleY *= sc;
        ctx.value = h;
        break;
      }

      case 'count_up': {
        const start = this.startTime(sprite, mod, p);
        const from = parseFloat(p.from) || 0, to = parseFloat(p.to);
        const dur = Math.max(0.01, parseFloat(p.duration) || 1.6);
        const prog = start === null ? 0 : Math.min(1, (this.bus.time - start) / dur);
        const v = from + ((isFinite(to) ? to : from) - from) * ModuleEngine.ease(p.easing || 'easeOutCubic', prog);
        const shown = prog >= 1 ? (isFinite(to) ? to : from) : v;
        ModuleEngine.setText(sprite, (p.prefix || '') + ModuleEngine.formatNumber(shown, p.decimals, p.separator !== false) + (p.suffix || ''));
        ctx.value = shown;
        break;
      }

      case 'typewriter': {
        const rt = sprite.runtime;
        if (rt._twFull === undefined) rt._twFull = ModuleEngine.getText(sprite);
        const chars = Array.from(rt._twFull);
        const start = this.startTime(sprite, mod, p);
        const cps = Math.max(1, parseFloat(p.charsPerSec) || 14);
        const t = start === null ? -1 : this.bus.time - start - (parseFloat(p.startDelay) || 0);
        let n = 0, typing = false;
        if (t >= 0) {
          const typeT = chars.length / cps, hold = Math.max(0, parseFloat(p.holdSec) || 0), delT = typeT / 2;
          if (p.loop) {
            const cyc = typeT + hold + delT + 0.4;
            const u = t % cyc;
            if (u < typeT) { n = Math.floor(u * cps); typing = true; }
            else if (u < typeT + hold) n = chars.length;
            else if (u < typeT + hold + delT) { n = Math.max(0, chars.length - Math.floor((u - typeT - hold) * cps * 2)); typing = true; }
            else n = 0;
          } else {
            n = Math.min(chars.length, Math.floor(t * cps));
            typing = n < chars.length;
          }
        }
        const blinkOn = typing || Math.floor(this.bus.time * 2) % 2 === 0;
        const cursor = p.cursor && blinkOn ? p.cursor : '';
        ModuleEngine.setText(sprite, chars.slice(0, n).join('') + cursor);
        ctx.value = n;
        break;
      }

      case 'magnetic': {
        const rt = sprite.runtime, m = this.bus.mouse;
        const radius = Math.max(1, parseFloat(p.radius) || 120);
        // Measure from the position without this module's own pull.
        const offs = rt._offs || {};
        const dx = m.x - (rt.x - (offs[mod.id + ':x'] || 0)), dy = m.y - (rt.y - (offs[mod.id + ':y'] || 0));
        const d = Math.hypot(dx, dy);
        const str = Math.max(0, Math.min(1, parseFloat(p.strength) || 0));
        const tx = d < radius ? dx * str : 0, ty = d < radius ? dy * str : 0;
        const k = Math.max(0.01, Math.min(1, parseFloat(p.smoothing) || 0.18));
        rt._magX = (rt._magX || 0) + (tx - (rt._magX || 0)) * k;
        rt._magY = (rt._magY || 0) + (ty - (rt._magY || 0)) * k;
        this.offsetProp(sprite, mod, 'x', rt._magX);
        this.offsetProp(sprite, mod, 'y', rt._magY);
        ctx.value = d < radius ? 1 - d / radius : 0;
        break;
      }

      case 'property_binding': {
        const src = p.targetSpriteId ? this.doc.findSpriteById(p.targetSpriteId) : null;
        if (!src || src === sprite) break;
        const v = ModuleEngine.getProp(src, p.sourceProperty || 'x');
        if (!isFinite(v)) break;
        const f = parseFloat(p.factor);
        const out = v * (isFinite(f) ? f : 1) + (parseFloat(p.offset) || 0);
        ModuleEngine.setProp(sprite, p.targetProperty || 'x', out);
        ctx.value = out;
        break;
      }

      case 'audio_reactive': {
        const rt = sprite.runtime;
        const src = p.source === 'document' ? 'document' : 'microphone';
        if (src === 'microphone') ModuleEngine.requestMicrophone();
        else ModuleEngine.audioContext();
        const raw = Math.min(1, ModuleEngine.audioLevel(src) * (parseFloat(p.sensitivity) || 1));
        const k = 1 - Math.max(0, Math.min(0.98, parseFloat(p.smoothing) || 0));
        rt._lvl = (rt._lvl || 0) + (raw - (rt._lvl || 0)) * k;
        const lo = parseFloat(p.minValue) || 0, hi = parseFloat(p.maxValue);
        const val = lo + ((isFinite(hi) ? hi : 1) - lo) * rt._lvl;
        const prop = p.property || 'scale';
        // Position properties move relative to the sprite's place.
        if (prop === 'x' || prop === 'y') this.offsetProp(sprite, mod, prop, val);
        else ModuleEngine.setProp(sprite, prop, val);
        ctx.value = rt._lvl;
        break;
      }

      case 'scene_transition': {
        if (!this.shouldFire(sprite, mod, p, 'fireOn')) break;
        const dur = Math.max(0.05, parseFloat(p.duration) || 0.6);
        if (p.action === 'url') {
          this.navigateHyperlink(String(p.url || ''), '_blank');
          break;
        }
        const tgt = p.targetSpriteId ? this.doc.findSpriteById(p.targetSpriteId) : null;
        if (!tgt) break;
        if (p.transition === 'fade') {
          this.bus.fade = { start: this.bus.time, duration: dur };
          this.queueNavigation(this.bus.time + dur / 2, tgt, { smooth: false });
        } else {
          if (typeof this.onNavigateAnchor === 'function') this.onNavigateAnchor(tgt, { smooth: p.transition !== 'instant', duration: dur });
        }
        this.bus.emitSignal('scene_change', sprite.id, tgt.id);
        break;
      }

      case 'mouse_tilt_3d': {
        // 2D approximation of a card tilt: rotate toward the pointer and
        // squash the axis facing away (perspective foreshortening).
        const rt = sprite.runtime;
        const hw = Math.max(1, sprite.width / 2), hh = Math.max(1, sprite.height / 2);
        let nx = 0, ny = 0;
        if (rt.isHovered) {
          nx = Math.max(-1, Math.min(1, (this.bus.mouse.x - rt.x) / hw));
          ny = Math.max(-1, Math.min(1, (this.bus.mouse.y - rt.y) / hh));
        }
        const k = Math.min(1, dt * 10);
        rt._tnx = (rt._tnx || 0) + (nx - (rt._tnx || 0)) * k;
        rt._tny = (rt._tny || 0) + (ny - (rt._tny || 0)) * k;
        const maxTilt = parseFloat(p.maxTilt) || 20;
        const strength = 800 / Math.max(100, parseFloat(p.perspective) || 800);
        rt.tiltAngle = rt._tnx * rt._tny * maxTilt * 0.25 * strength;
        const squash = maxTilt / 300 * strength;
        rt.scaleX *= 1 - Math.abs(rt._tnx) * squash;
        rt.scaleY *= 1 - Math.abs(rt._tny) * squash;
        break;
      }

      case 'mouse_position': {
        const rt = sprite.runtime;
        const k = Math.max(0.01, Math.min(1, parseFloat(p.smoothFactor) || 0.15));
        const tx = this.bus.mouse.x, ty = this.bus.mouse.y;
        if (rt._mx === undefined) { rt._mx = tx; rt._my = ty; }
        rt._mx += (tx - rt._mx) * k;
        rt._my += (ty - rt._my) * k;
        const speed = Math.hypot(this.bus.mouse.vx, this.bus.mouse.vy);
        rt._mspeed = (rt._mspeed || 0) + (speed - (rt._mspeed || 0)) * k;
        const rel = p.coordinateMode !== 'absolute';
        rt.mouseX = rel ? rt._mx - rt.x : rt._mx;
        rt.mouseY = rel ? rt._my - rt.y : rt._my;
        p.outputX = rt.mouseX; p.outputY = rt.mouseY; p.outputSpeed = rt._mspeed;
        ctx.value = rt._mspeed;
        if (speed > 20 && p.signalName) this.bus.emitSignal(p.signalName, sprite.id, { x: rt.mouseX, y: rt.mouseY });
        break;
      }

      case 'scroll_wheel': {
        const rt = sprite.runtime;
        const lo = parseFloat(p.minVal) || 0;
        const hi = p.maxVal !== undefined ? parseFloat(p.maxVal) : 100;
        if (rt._wheel === undefined) rt._wheel = Math.max(lo, Math.min(hi, parseFloat(p.startVal) || lo));
        const dy = this.bus.scroll.deltaY || 0;
        if (dy && rt.isHovered) {
          rt._wheel = Math.max(lo, Math.min(hi, rt._wheel - dy * 0.05 * (parseFloat(p.sensitivity) || 1)));
          this.bus.emitSignal(dy < 0 ? 'wheel_up' : 'wheel_down', sprite.id, rt._wheel);
        }
        p.outputValue = rt._wheel;
        ctx.value = rt._wheel;
        break;
      }

      case 'viewport_visibility': {
        const rt = sprite.runtime;
        const top = this.bus.scroll?.scrollY || 0;
        const vh = this.doc.viewportHeight || this.doc.height || 900;
        const hh = Math.abs(sprite.height * (rt.scaleY || 1)) / 2;
        let visible = (rt.y + hh >= top) && (rt.y - hh <= top + vh);
        if (p.triggerOnce && rt._seenOnce) visible = true;
        if (visible && !rt._wasVisible) this.bus.emitSignal(p.signalName || 'visible', sprite.id);
        if (visible) { rt._seenOnce = true; rt.isTriggered = true; this.bus.activeTriggerTargets.add(sprite.id); }
        rt._wasVisible = visible;
        break;
      }

      case 'timer_interval': {
        const rt = sprite.runtime;
        const iv = Math.max(0.05, parseFloat(p.intervalSec) || 1);
        const t = p.autoStart === false ? clock : this.bus.time;
        const ticks = Math.floor(t / iv);
        if (rt._ticks === undefined) rt._ticks = p.autoStart === false ? 0 : ticks;
        if (ticks > rt._ticks) {
          rt._ticks = ticks;
          rt._tickCount = (rt._tickCount || 0) + 1;
          this.bus.emitSignal(p.signalName || 'timer_tick', sprite.id, rt._tickCount);
          rt.isTriggered = true;
        }
        ctx.value = rt._tickCount || 0;
        break;
      }

      case 'node_math': {
        const v = ctx.value, f = parseFloat(p.factor);
        const k = isFinite(f) ? f : 1;
        let r;
        switch (p.op) {
          case 'add': r = v + k; break;
          case 'subtract': r = v - k; break;
          case 'divide': r = k !== 0 ? v / k : 0; break;
          case 'power': r = Math.pow(v, k); break;
          case 'min': r = Math.min(v, k); break;
          case 'max': r = Math.max(v, k); break;
          case 'clamp': r = Math.max(0, Math.min(k, v)); break;
          case 'modulo': r = k !== 0 ? v % k : 0; break;
          default: r = v * k;
        }
        ctx.value = r + (parseFloat(p.offset) || 0);
        p.outputResult = ctx.value;
        break;
      }

      case 'step_sequencer': {
        const rt = sprite.runtime;
        const n = Math.max(1, Math.round(parseFloat(p.stepCount) || 1));
        const iv = Math.max(0.05, parseFloat(p.stepInterval) || 0.5);
        const raw = Math.floor(clock / iv);
        let step;
        if ((ctx.loopMode || 'infinite') === 'once') step = Math.min(n - 1, raw);
        else if (ctx.loopMode === 'pingpong' && n > 1) { const f = raw % (2 * n - 2); step = f < n ? f : 2 * n - 2 - f; }
        else step = raw % n;
        if (step !== rt.step) {
          rt.step = step;
          this.bus.emitSignal((p.signalPrefix || 'step_') + step, sprite.id, step);
        }
        ctx.value = step;
        break;
      }
    }
  };
};

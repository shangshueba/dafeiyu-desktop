/* Multi-engine Rig: 60 FPS layered-rig cutout skeleton, cel-frames, mesh-atlas, and standard-atlas skins. */
(function (root) {
  'use strict';

  const textures = new Map();
  const originalMesh = root.WhaleOriginalMesh;
  const DEFAULT_CELL_BOUNDS = { x0: 0.15, y0: 0.06, x1: 0.85, y1: 0.97 };

  function clampNum(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function resolvePeekEdge(opts) {
    if (root.DafeiyuPetBounds?.computePeekEdge) {
      return root.DafeiyuPetBounds.computePeekEdge(opts);
    }
    const { preferredEdge = 390, charWidth = 260, visBounds = null, margin = 10 } = opts || {};
    const vb = visBounds || { left: -256, right: 768, top: -410, bottom: 716 };
    const safeW = Math.max(40, Number(charWidth) || 260);
    const minEdge = Math.max(-246, vb.left + margin + safeW);
    const maxEdge = Math.min(758, vb.right - margin);
    if (maxEdge < minEdge) return Math.round(clampNum(maxEdge, -246, 758));
    return Math.round(clampNum(preferredEdge, minEdge, maxEdge));
  }

  function resolveSafeNudge(box, visBounds, margin = 8) {
    if (root.DafeiyuPetBounds?.computeSafeNudge) {
      return root.DafeiyuPetBounds.computeSafeNudge(box, visBounds, margin);
    }
    if (!box || !visBounds) return { dx: 0, dy: 0 };
    let dx = 0;
    let dy = 0;
    if (visBounds.right - visBounds.left - margin * 2 >= box.right - box.left) {
      if (box.right > visBounds.right - margin) dx = (visBounds.right - margin) - box.right;
      else if (box.left < visBounds.left + margin) dx = (visBounds.left + margin) - box.left;
    }
    if (visBounds.bottom - visBounds.top - margin * 2 >= box.bottom - box.top) {
      if (box.top < visBounds.top + margin) dy = (visBounds.top + margin) - box.top;
      else if (box.bottom > visBounds.bottom - margin) dy = (visBounds.bottom - margin) - box.bottom;
    }
    return { dx: Math.round(dx), dy: Math.round(dy) };
  }

  function releaseMesh(art) {
    const mesh = art.mesh;
    art.mesh = null;
    if (!mesh) return;
    if (typeof mesh.destroy === 'function') {
      mesh.destroy();
      return;
    }
    mesh.disposed = true;
    mesh.available = false;
  }

  function syncMesh(entry) {
    if (!entry.art) return;
    if (entry.renderer !== 'mesh-atlas') {
      if (entry.art.mesh) releaseMesh(entry.art);
      return;
    }
    if (entry.active > 0 && !entry.art.mesh && !entry.failed) {
      try {
        entry.art.mesh = new originalMesh.Mesh(entry.art.image);
      } catch (error) {
        entry.failed = true;
        console.warn('Original-art mesh unavailable', error.message);
      }
    } else if (entry.active === 0 && entry.art.mesh) {
      releaseMesh(entry.art);
    }
  }

  function acquireTexture(url, renderer = 'mesh-atlas') {
    const key = `${renderer}::${url}`;
    let entry = textures.get(key);
    if (!entry) {
      entry = { key, url, renderer, refs: 0, active: 0, art: null, failed: false, promise: null };
      textures.set(key, entry);
      entry.promise = new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => {
          entry.art = { image, mesh: null };
          if (entry.refs > 0) syncMesh(entry);
          resolve(entry.art);
        };
        image.onerror = () => reject(new Error('角色图集加载失败'));
        image.src = url;
      });
    }
    entry.refs++;
    entry.active++;
    syncMesh(entry);
    return entry;
  }

  function releaseTexture(entry) {
    if (!entry) return;
    if (--entry.refs <= 0) {
      entry.refs = 0;
      entry.active = 0;
      syncMesh(entry);
      if (textures.get(entry.key) === entry) textures.delete(entry.key);
    } else {
      syncMesh(entry);
    }
  }

  class Rig {
    constructor(canvas, skinOrUrl) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.model = new WhaleMotion.Motion();
      this.art = null;
      this.enabled = false;
      this.reduced = false;
      this.paused = false;
      this.disposed = false;
      this.raf = 0;
      this.last = 0;
      this.frameCount = 0;
      this.particles = [];
      this.burst = -1;
      this.state = null;
      this.gpuActive = true;
      this.skin = null;
      this.texture = null;
      this.actionTextures = new Map();
      this.rigTextures = new Map();
      this.celMeta = null;
      this.rigMeta = null;
      this.viewportBounds = null;
      this.cellBoundsCache = new Map();
      this.ready = Promise.resolve();
      this.setSkin(skinOrUrl);
    }

    setViewportBounds(bounds) {
      this.viewportBounds = bounds && Number.isFinite(bounds.left) && Number.isFinite(bounds.right)
        ? { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom }
        : null;
    }

    getStandardCellBounds(col, row, cols, rows) {
      const img = this.art?.image;
      if (!img || !img.width || !img.height) return DEFAULT_CELL_BOUNDS;
      const key = `${this.skin?.atlasUrl || ''}:${col},${row}`;
      const cached = this.cellBoundsCache.get(key);
      if (cached) return cached;
      let result = DEFAULT_CELL_BOUNDS;
      try {
        const cw = Math.max(1, Math.floor(img.width / cols));
        const ch = Math.max(1, Math.floor(img.height / rows));
        const off = document.createElement('canvas');
        off.width = cw;
        off.height = ch;
        const octx = off.getContext('2d', { willReadFrequently: true });
        octx.drawImage(img, col * cw, row * ch, cw, ch, 0, 0, cw, ch);
        const data = octx.getImageData(0, 0, cw, ch).data;
        let minX = cw;
        let minY = ch;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < ch; y++) {
          const rowOff = y * cw * 4;
          for (let x = 0; x < cw; x++) {
            if (data[rowOff + x * 4 + 3] > 8) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX >= minX && maxY >= minY) {
          result = {
            x0: minX / cw,
            y0: minY / ch,
            x1: (maxX + 1) / cw,
            y1: (maxY + 1) / ch
          };
        }
      } catch {
        result = DEFAULT_CELL_BOUNDS;
      }
      this.cellBoundsCache.set(key, result);
      return result;
    }

    syncRigTextures(nextSkin) {
      for (const entry of this.rigTextures.values()) {
        releaseTexture(entry);
      }
      this.rigTextures.clear();
      if (nextSkin.renderer !== 'layered-rig' || !nextSkin.rig) return [];
      const waits = [];
      for (const [actKey, spec] of Object.entries(nextSkin.rig)) {
        for (const part of spec.parts || []) {
          if (!part?.url) continue;
          const k = `${actKey}:${part.id}`;
          const entry = acquireTexture(part.url, 'layered-rig');
          if (!this.gpuActive) entry.active = Math.max(0, entry.active - 1);
          this.rigTextures.set(k, entry);
          waits.push(entry.promise.catch(() => null));
        }
      }
      return waits;
    }

    syncActionTextures(nextSkin) {
      for (const entry of this.actionTextures.values()) {
        releaseTexture(entry);
      }
      this.actionTextures.clear();
      if (nextSkin.renderer !== 'cel-frames' || !nextSkin.actions) return [];
      const waits = [];
      for (const [key, spec] of Object.entries(nextSkin.actions)) {
        if (!spec?.sheetUrl) continue;
        const entry = acquireTexture(spec.sheetUrl, 'cel-frames');
        if (!this.gpuActive) entry.active = Math.max(0, entry.active - 1);
        this.actionTextures.set(key, entry);
        waits.push(entry.promise.catch(() => null));
      }
      return waits;
    }

    setSkin(skinOrUrl) {
      if (this.disposed) return Promise.resolve();
      const nextRenderer = typeof skinOrUrl === 'string'
        ? 'mesh-atlas'
        : ['standard-atlas', 'cel-frames', 'layered-rig', 'mesh-atlas'].includes(skinOrUrl?.renderer)
          ? skinOrUrl.renderer
          : 'mesh-atlas';
      const nextSkin = typeof skinOrUrl === 'string'
        ? { id: 'dafeiyu', renderer: 'mesh-atlas', atlasUrl: skinOrUrl, grid: { cols: 4, rows: 3 }, actions: null, rig: null }
        : {
            id: skinOrUrl?.id || 'dafeiyu',
            renderer: nextRenderer,
            atlasUrl: skinOrUrl?.atlasUrl || '',
            grid: skinOrUrl?.grid || { cols: 4, rows: 3 },
            actions: skinOrUrl?.actions || null,
            rig: skinOrUrl?.rig || null
          };

      const nextActionsSig = JSON.stringify(nextSkin.actions || null);
      const prevActionsSig = JSON.stringify(this.skin?.actions || null);
      const nextRigSig = JSON.stringify(nextSkin.rig || null);
      const prevRigSig = JSON.stringify(this.skin?.rig || null);
      if (
        this.skin &&
        this.skin.atlasUrl === nextSkin.atlasUrl &&
        this.skin.renderer === nextSkin.renderer &&
        prevActionsSig === nextActionsSig &&
        prevRigSig === nextRigSig
      ) {
        return this.ready;
      }

      const oldTexture = this.texture;
      this.skin = nextSkin;
      this.art = null;
      this.canvas.dataset.ready = 'loading';
      this.texture = acquireTexture(nextSkin.atlasUrl, nextSkin.renderer);
      const actionWaits = this.syncActionTextures(nextSkin);
      const rigWaits = this.syncRigTextures(nextSkin);
      if (!this.gpuActive) {
        this.texture.active = Math.max(0, this.texture.active - 1);
      }
      if (oldTexture) releaseTexture(oldTexture);

      const boundTexture = this.texture;
      this.ready = Promise.allSettled([boundTexture.promise, ...actionWaits, ...rigWaits]).then(results => {
        if (this.disposed || this.texture !== boundTexture) return;
        const primary = results[0];
        if (primary.status !== 'fulfilled') throw primary.reason;
        this.art = primary.value;
        this.canvas.dataset.ready = 'true';
        this.canvas.dataset.art = nextSkin.renderer === 'mesh-atlas'
          ? 'original-v01'
          : nextSkin.renderer === 'layered-rig'
            ? `rig-${nextSkin.id}`
            : nextSkin.renderer === 'cel-frames'
              ? `cel-${nextSkin.id}`
              : `skin-${nextSkin.id}`;
        this.draw(this.model.step(0, this.reduced));
        this.schedule();
      });
      this.ready.catch(() => {
        if (!this.disposed && this.texture === boundTexture) {
          this.canvas.dataset.ready = 'error';
        }
      });
      return this.ready;
    }

    configure({ size, enabled, reduced }) {
      if (this.disposed) return;
      const scale = Math.min(devicePixelRatio || 1, 2) * size / 512;
      const w = Math.round(1024 * scale);
      const h = Math.round(1126 * scale);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.enabled = enabled;
      this.reduced = reduced;
      this.setGpuActive(!!enabled && !reduced);
      if (reduced) this.particles = [];
      if (!enabled || reduced) {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        this.last = 0;
      }
      if (this.art && enabled) this.draw(this.model.step(0, reduced));
      this.schedule();
    }

    setPaused(paused) {
      if (this.disposed) return;
      const next = Boolean(paused);
      if (this.paused === next) return;
      this.paused = next;
      if (next) {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        this.last = 0;
      } else {
        this.last = 0;
        this.schedule();
      }
    }

    schedule() {
      if (this.enabled && !this.reduced && !this.paused && this.art && !this.disposed && !this.raf) {
        this.raf = requestAnimationFrame(t => this.tick(t));
      }
    }

    tick(now) {
      this.raf = 0;
      if (this.paused || !this.enabled || this.reduced || this.disposed) return;
      const curAction = this.model?.action;
      const minMs = !this.particles.length && curAction === 'sleep'
        ? 90
        : !this.particles.length && curAction === 'idle'
          ? 55
          : 0;
      if (minMs && this.last && (now - this.last) < minMs) {
        this.schedule();
        return;
      }
      const dt = this.last ? Math.min((now - this.last) / 1000, 0.08) : 1 / 60;
      this.last = now;
      try {
        const f = this.model.step(dt);
        this.updateParticles(f, dt);
        this.draw(f);
      } catch (err) {
        console.warn('Rig tick error', err?.message || err);
      }
      this.schedule();
    }

    play(action) {
      this.model.play(action);
      this.last = 0;
      this.burst = -1;
      this.particles = [];
      if (this.art) this.draw(this.model.step(0, this.reduced));
      this.schedule();
    }

    drag(vx) { this.model.drag(vx); }
    gaze(x, y) { this.model.gaze(x, y); }

    setGpuActive(active) {
      if (this.gpuActive === active) return;
      this.gpuActive = active;
      if (this.texture) {
        this.texture.active = Math.max(0, this.texture.active + (active ? 1 : -1));
        syncMesh(this.texture);
      }
    }

    destroy() {
      if (this.disposed) return;
      this.disposed = true;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.particles = [];
      this.setGpuActive(false);
      releaseTexture(this.texture);
      this.texture = null;
      for (const entry of this.actionTextures.values()) {
        releaseTexture(entry);
      }
      this.actionTextures.clear();
      for (const entry of this.rigTextures.values()) {
        releaseTexture(entry);
      }
      this.rigTextures.clear();
      this.art = null;
    }

    updateParticles(f, dt) {
      if (f.confetti) {
        const cycle = Math.floor(f.time / 1.05);
        const phase = f.time % 1.05;
        if (phase > 0.28 && cycle !== this.burst) {
          this.burst = cycle;
          for (let i = 0; i < 38; i++) {
            const fromSky = i >= 26;
            const side = i % 2 ? -1 : 1;
            this.particles.push({
              x: fromSky ? 60 + Math.random() * 400 : 256 + side * 115,
              y: fromSky ? -180 - Math.random() * 140 : 260 + f.bodyY,
              vx: fromSky ? (Math.random() - 0.5) * 70 : side * (55 + Math.random() * 120),
              vy: fromSky ? 55 + Math.random() * 80 : -170 - Math.random() * 150,
              life: 2.7 + Math.random(),
              angle: Math.random() * 6,
              spin: (Math.random() - 0.5) * 12,
              color: ['#78b6f0', '#efbb6e', '#e9a5c7', '#a5d3bf', '#a7a4e9'][i % 5]
            });
          }
        }
      }
      for (const p of this.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 110 * dt;
        p.vx *= Math.exp(-dt * 0.35);
        p.angle += p.spin * dt;
        p.life -= dt;
      }
      this.particles = this.particles.filter(p => p.life > 0 && p.y < 570).slice(-110);
    }

    original(rect) {
      const [x, y, w, h] = rect;
      const s = 512 / 380;
      this.ctx.drawImage(this.art.image, x, y, w, h, (512 - w * s) / 2, 499.2 - h * s, w * s, h * s);
    }

    drawStandardCell(index, f, neutral) {
      const cols = this.skin?.grid?.cols || 4;
      const rows = this.skin?.grid?.rows || 3;
      const cellW = this.art.image.width / cols;
      const cellH = this.art.image.height / rows;
      const col = index % cols;
      const row = Math.floor(index / cols);
      const c = this.ctx;
      const drawW = 552;
      const drawH = drawW * (cellH / cellW);
      const ox = (512 - drawW) / 2;
      const oy = 499.2 - drawH * (372 / 384);
      const cellBox = this.getStandardCellBounds(col, row, cols, rows);

      if (f.action === 'peek' && !neutral && !this.reduced) {
        const reveal = Math.min(1, Math.max(0, -f.headX / 75));
        const charW = Math.max(120, (cellBox.x1 - cellBox.x0) * drawW);
        const preferredEdge = Math.round(256 + charW * 0.48);
        const edge = resolvePeekEdge({
          preferredEdge,
          charWidth: charW,
          visBounds: this.viewportBounds,
          margin: 10
        });
        const drawOx = edge - drawW * cellBox.x1;
        const pivotY = oy + drawH * 0.65;
        const slide = (1 - reveal) * Math.min(220, charW * 0.92);
        const wallY = oy + drawH * Math.max(0.03, cellBox.y0 - 0.02);
        const wallH = Math.min(drawH, drawH * (cellBox.y1 - cellBox.y0 + 0.05));
        const wallMaxW = Math.max(0, Math.min(28, (this.viewportBounds ? this.viewportBounds.right : 512) - edge));

        c.save();
        c.beginPath();
        c.rect(-256, -410, edge + 256, 1126);
        c.clip();
        c.globalAlpha = Math.min(1, reveal * 3);
        c.translate(edge, pivotY);
        c.rotate(-0.04 * reveal);
        c.translate(-edge, -pivotY);
        c.drawImage(this.art.image, col * cellW, row * cellH, cellW, cellH, drawOx + slide, oy, drawW, drawH);
        c.restore();
        if (wallMaxW > 4) {
          c.fillStyle = '#edf2f9';
          c.fillRect(edge, wallY, wallMaxW, wallH);
          c.fillStyle = '#bdcee4';
          c.fillRect(edge, wallY, Math.min(3, wallMaxW), wallH);
        }
        return edge;
      }

      c.save();
      if (!neutral && !this.reduced) {
        let actDx = 0;
        let actDy = 0;
        if (f.action === 'profit') actDy = f.bodyY * 0.85;
        else if (f.action === 'buy') actDy = -Math.abs(Math.sin(f.time * 6.5)) * 10;
        else if (f.action === 'alert') {
          actDx = Math.sin(f.time * 13.5) * 5;
          actDy = f.bodyY * 0.85;
        } else if (f.action === 'comfort') actDx = Math.sin(f.time * 2.1) * 5;
        else if (f.action === 'pout') actDy = -Math.max(0, Math.sin(f.time * 13)) * Math.exp(-f.time * 0.6) * 10;
        else if (f.action === 'pat') actDy = f.bodyY * 0.55;

        if (f.action !== 'drag' && this.viewportBounds) {
          const nudge = resolveSafeNudge({
            left: ox + drawW * cellBox.x0 + actDx - 10,
            right: ox + drawW * cellBox.x1 + actDx + 10,
            top: oy + drawH * cellBox.y0 + actDy - 8,
            bottom: oy + drawH * cellBox.y1 + actDy + 4
          }, this.viewportBounds, 8);
          if (nudge.dx || nudge.dy) c.translate(nudge.dx, nudge.dy);
        }

        if (f.action === 'idle') {
          const b = Math.sin(f.time * 2.2) * 0.016;
          const dy = Math.sin(f.time * 1.4) * 1.8;
          const rot = f.headR * 0.65 + (f.gazeX / 5) * 0.014;
          c.translate(256, 492 + dy);
          c.rotate(rot);
          c.scale(1 - b * 0.45, 1 + b);
          c.translate(-256, -492);
        } else if (f.action === 'sleep') {
          const b = Math.sin(f.time * 1.1) * 0.022;
          const rot = Math.sin(f.time * 1.1 + 0.4) * 0.022;
          const dy = 4 + Math.sin(f.time * 1.1) * 2;
          c.translate(256, 492 + dy);
          c.rotate(rot);
          c.scale(1 - b * 0.4, 1 + b);
          c.translate(-256, -492);
        } else if (f.action === 'pat') {
          c.translate(256, 492 + f.bodyY * 0.55);
          c.rotate(f.headR * 1.2);
          c.scale(f.sx, f.sy);
          c.translate(-256, -492);
        } else if (f.action === 'buy') {
          const pulse = Math.abs(Math.sin(f.time * 6.5));
          const dy = -pulse * 10;
          const sy = 1 + pulse * 0.028;
          const sx = 1 - pulse * 0.018;
          const rot = Math.sin(f.time * 6.5) * 0.032;
          c.translate(256, 492 + dy);
          c.rotate(rot);
          c.scale(sx, sy);
          c.translate(-256, -492);
        } else if (f.action === 'profit') {
          const p = f.time % 1.05;
          let dy = f.bodyY * 0.85;
          let sx = 1;
          let sy = 1;
          let rot = 0;
          if (p < 0.18) {
            const k = Math.sin((p / 0.18) * Math.PI);
            dy = k * 5;
            sy = 1 - k * 0.06;
            sx = 1 + k * 0.05;
          } else if (p <= 0.82) {
            sy = 1.04;
            sx = 0.97;
            rot = Math.sin(f.time * 11) * 0.05;
          } else {
            const k = Math.sin(((p - 0.82) / 0.23) * Math.PI);
            dy = k * 4;
            sy = 1 - k * 0.05;
            sx = 1 + k * 0.04;
          }
          c.translate(256, 492 + dy);
          c.rotate(rot);
          c.scale(sx, sy);
          c.translate(-256, -492);
        } else if (f.action === 'close') {
          c.translate(256, 492 + f.headY * 0.35);
          c.rotate(f.bodyR * 1.25);
          c.scale(1 + (1 - f.sy) * 0.5, f.sy);
          c.translate(-256, -492);
        } else if (f.action === 'comfort') {
          const dx = Math.sin(f.time * 2.1) * 5;
          const rot = -0.028 + Math.sin(f.time * 2.1) * 0.024;
          const sy = 1 + Math.sin(f.time * 2.1) * 0.012;
          c.translate(256 + dx, 492);
          c.rotate(rot);
          c.scale(1, sy);
          c.translate(-256, -492);
        } else if (f.action === 'pout') {
          const stomp = Math.max(0, Math.sin(f.time * 13)) * Math.exp(-f.time * 0.6);
          const dy = -stomp * 10;
          const sx = 1 + stomp * 0.045;
          const sy = 1 - stomp * 0.035;
          const rot = -0.035 + Math.sin(f.time * 9) * 0.025 * Math.exp(-f.time * 0.45);
          c.translate(256, 492 + dy);
          c.rotate(rot);
          c.scale(sx, sy);
          c.translate(-256, -492);
        } else if (f.action === 'alert') {
          const phase = f.time * 13.5;
          const dx = Math.sin(phase) * 5;
          const dy = f.bodyY * 0.85;
          const rot = 0.045 + Math.sin(phase) * 0.035;
          const sy = 1 + Math.abs(Math.cos(phase)) * 0.025;
          const sx = 1 - Math.abs(Math.cos(phase)) * 0.015;
          c.translate(256 + dx, 492 + dy);
          c.rotate(rot);
          c.scale(sx, sy);
          c.translate(-256, -492);
        } else if (f.action === 'news') {
          const rot = Math.sin(f.time * 1.9) * 0.022;
          const dy = Math.sin(f.time * 3.8) * 1.8;
          const sy = 1 + Math.sin(f.time * 2.0) * 0.01;
          c.translate(256, 492 + dy);
          c.rotate(rot);
          c.scale(1, sy);
          c.translate(-256, -492);
        } else if (f.action === 'drag') {
          c.translate(256, 135 + f.bodyY);
          c.rotate(f.swing * 0.28 + Math.sin(f.time * 12) * 0.025);
          c.scale(0.985, 1.02);
          c.translate(-256, -135);
        } else {
          c.translate(256 + f.bodyX * 0.05, 490 + f.bodyY);
          c.rotate(f.bodyR);
          c.scale(f.sx, f.sy);
          c.translate(-256, -490);
        }
      }
      c.drawImage(this.art.image, col * cellW, row * cellH, cellW, cellH, ox, oy, drawW, drawH);
      c.restore();
      return 0;
    }

    fear(rect) {
      const c = this.ctx;
      const [sx, sy, w, h] = rect;
      const s = 512 / 380;
      const ox = (512 - w * s) / 2;
      const oy = 499.2 - h * s;
      c.save();
      c.translate(ox, oy);
      c.scale(s, s);
      const eyes = originalMesh.poses.drag.eyes;
      for (let i = 0; i < eyes.length; i++) {
        const [ex, ey, rx, ry] = eyes[i];
        c.save();
        c.beginPath();
        c.ellipse(ex, ey, rx + 3, ry + 3, -0.08, 0, Math.PI * 2);
        c.clip();
        c.drawImage(this.art.image, sx + ex - 12, sy + ey + ry + 3, 24, 2, ex - rx - 5, ey - ry - 5, (rx + 5) * 2, (ry + 5) * 2);
        c.restore();
        c.beginPath();
        if (i === 0) {
          c.moveTo(ex - 12, ey - 9);
          c.lineTo(ex + 5, ey);
          c.lineTo(ex - 12, ey + 9);
        } else {
          c.moveTo(ex + 12, ey - 9);
          c.lineTo(ex - 5, ey);
          c.lineTo(ex + 12, ey + 9);
        }
        c.strokeStyle = '#293256';
        c.lineWidth = 3.5;
        c.lineJoin = 'round';
        c.lineCap = 'round';
        c.stroke();
      }
      c.restore();
    }

    peek(rect, f) {
      const c = this.ctx;
      const [sx, sy, w, h] = rect;
      const s = 512 / 380;
      const ox = (512 - w * s) / 2;
      const oy = 499.2 - h * s;
      const charW = 212 * s;
      const edge = resolvePeekEdge({
        preferredEdge: Math.round(ox + charW),
        charWidth: charW,
        visBounds: this.viewportBounds,
        margin: 10
      });
      const drawOx = edge - charW;
      const reveal = Math.min(1, Math.max(0, -f.headX / 75));
      const slide = (1 - reveal) * Math.min(235, charW * 0.9);
      const wallMaxW = Math.max(0, Math.min(28, (this.viewportBounds ? this.viewportBounds.right : 512) - edge));
      c.save();
      c.beginPath();
      c.rect(-256, -410, edge + 256, 1126);
      c.clip();
      c.globalAlpha = Math.min(1, reveal * 3);
      c.drawImage(this.art.image, sx, sy, 212, h, drawOx + slide, oy, charW, h * s);
      c.restore();
      if (wallMaxW > 4) {
        c.fillStyle = '#edf2f9';
        c.fillRect(edge, oy, wallMaxW, h * s);
        c.fillStyle = '#bdcee4';
        c.fillRect(edge, oy, Math.min(3, wallMaxW), h * s);
      }
      return edge;
    }

    drawCelFrame(actionKey, f, neutral) {
      const spec = this.skin?.actions?.[actionKey];
      const entry = this.actionTextures.get(actionKey);
      const img = entry?.art?.image;
      if (!spec || !img || !img.width || !img.height) return false;

      const total = Math.max(1, spec.frames || 1);
      const cols = Math.max(1, spec.cols || total);
      const rows = Math.max(1, spec.rows || Math.ceil(total / cols));
      const t = Math.max(0, f.time || 0);
      const fps = spec.fps || 6;
      let frameIndex = 0;
      if (!neutral && !this.reduced && total > 1) {
        const step = Math.floor(t * fps);
        if (spec.mode === 'pingpong' && total > 2) {
          const cycle = total * 2 - 2;
          const pos = step % cycle;
          frameIndex = pos < total ? pos : cycle - pos;
        } else {
          frameIndex = step % total;
        }
      }

      const col = frameIndex % cols;
      const row = Math.floor(frameIndex / cols);
      const cellW = img.width / cols;
      const cellH = img.height / rows;
      const sx = col * cellW;
      const sy = row * cellH;
      const drawSize = 486;
      const ox = (512 - drawSize) / 2;
      const oy = 499.2 - drawSize;
      const c = this.ctx;
      const cycleDuration = total / fps;
      const cyclePhase = cycleDuration > 0 ? ((t % cycleDuration) / cycleDuration) : 0;

      let wallX = 0;
      if (actionKey === 'peek' && !neutral && !this.reduced) {
        const reveal = Math.min(1, Math.max(0, -f.headX / 75));
        const charW = drawSize * (314 / 320);
        const edge = resolvePeekEdge({
          preferredEdge: Math.round(ox + charW),
          charWidth: charW,
          visBounds: this.viewportBounds,
          margin: 10
        });
        const drawOx = edge - charW;
        const slide = (1 - reveal) * Math.min(195, charW * 0.9);
        const wallMaxW = Math.max(0, Math.min(28, (this.viewportBounds ? this.viewportBounds.right : 512) - edge));
        c.save();
        c.beginPath();
        c.rect(-256, -410, edge + 256, 1126);
        c.clip();
        c.globalAlpha = Math.min(1, reveal * 3);
        c.drawImage(img, sx, sy, cellW, cellH, drawOx + slide, oy, drawSize, drawSize);
        c.restore();
        if (wallMaxW > 4) {
          c.fillStyle = '#edf2f9';
          c.fillRect(edge, oy + 12, wallMaxW, drawSize - 24);
          c.fillStyle = '#bdcee4';
          c.fillRect(edge, oy + 12, Math.min(3, wallMaxW), drawSize - 24);
        }
        wallX = edge;
      } else {
        c.save();
        if (!neutral && !this.reduced) {
          const liftY = actionKey === 'profit'
            ? -Math.max(0, Math.sin(cyclePhase * Math.PI)) * 14
            : actionKey === 'alert'
              ? -Math.abs(Math.sin(cyclePhase * Math.PI * 2)) * 7
              : 0;
          if (actionKey !== 'drag' && this.viewportBounds) {
            const nudge = resolveSafeNudge({
              left: ox + 20,
              right: ox + drawSize - 20,
              top: oy + 20 + liftY,
              bottom: oy + drawSize - 10 + liftY
            }, this.viewportBounds, 8);
            if (nudge.dx || nudge.dy) c.translate(nudge.dx, nudge.dy);
          }
          if (actionKey === 'drag') {
            c.translate(256, 152 + f.bodyY * 0.6);
            c.rotate(f.bodyR * 0.85);
            c.translate(-256, -152);
          } else if (actionKey === 'idle') {
            const floatY = Math.sin(t * Math.PI) * 1.6;
            const gazeTilt = (f.gazeX || 0) * 0.004;
            c.translate(256, 492 + floatY);
            c.rotate(gazeTilt);
            c.translate(-256, -492);
          } else if (actionKey === 'sleep') {
            const heave = Math.sin(t * 2.2) * 0.008;
            c.translate(256, 492);
            c.scale(1 + heave, 1 - heave);
            c.translate(-256, -492);
          } else if (actionKey === 'alert') {
            const bobY = -Math.abs(Math.sin(cyclePhase * Math.PI * 2)) * 7;
            c.translate(256, 492 + bobY);
            c.rotate(-0.025);
            c.translate(-256, -492);
          } else if (actionKey === 'profit') {
            const liftY = -Math.max(0, Math.sin(cyclePhase * Math.PI)) * 14;
            c.translate(0, liftY);
          } else {
            const swayY = Math.sin(t * 6.2) * 1.5;
            const swayR = Math.sin(t * 3.1) * 0.012;
            c.translate(256, 492 + swayY);
            c.rotate(swayR);
            c.translate(-256, -492);
          }
        }
        c.drawImage(img, sx, sy, cellW, cellH, ox, oy, drawSize, drawSize);
        c.restore();
      }

      this.celMeta = { frameIndex, total, wallX };
      return true;
    }

    computeLayeredPose(actionKey, f, neutral, w, h) {
      const zero = { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 };
      const tf = {
        root: { anchor: [w * 0.5, h - 4], dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 },
        parts: {},
        wallReveal: 1,
        blinkAmt: 0,
        fearEyes: actionKey === 'drag'
      };
      if (neutral || this.reduced) {
        if (actionKey === 'peek') tf.wallReveal = 1;
        return tf;
      }

      const t = Math.max(0, f.time || 0);
      const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
      const setP = (id, rot = 0, dx = 0, dy = 0, sx = 1, sy = 1) => {
        tf.parts[id] = { dx, dy, rot, sx, sy };
      };

      if (actionKey === 'idle') {
        const br = Math.sin(t * 1.9);
        tf.root.dy = -Math.max(0, br) * 0.9;
        tf.root.sy = 1 + br * 0.005;
        tf.root.sx = 1 - br * 0.003;
        setP('tail', Math.sin(t * 2.1) * 0.14);
        setP('ahoge', Math.sin(t * 2.8 + 0.5) * 0.08);
        tf.blinkAmt = f.blinkAmt || 0;
      } else if (actionKey === 'sleep') {
        const heave = Math.sin(t * 1.75);
        tf.root.sy = 1 + heave * 0.011;
        tf.root.sx = 1 - heave * 0.006;
      } else if (actionKey === 'pat') {
        const bounce = t < 0.16
          ? -Math.sin((t / 0.16) * Math.PI) * 0.11
          : Math.sin((t - 0.16) * 13) * Math.exp(-(t - 0.16) * 3.8) * 0.12;
        const steady = Math.sin(t * 3.2) * 0.012;
        tf.root.sy = 1 + bounce + steady;
        tf.root.sx = 1 - (bounce + steady) * 0.58;
        tf.root.rot = Math.sin(t * 3.2) * 0.014;
        setP('tail', Math.sin(t * 9.5) * 0.22);
        setP('ahoge', Math.sin(t * 8.0) * 0.14 + bounce * 0.45);
        setP('hands', Math.sin(t * 6.5) * 0.035, 0, Math.sin(t * 7.5) * 1.8 * Math.exp(-t * 0.8) + Math.sin(t * 3.2) * 0.8);
      } else if (actionKey === 'buy') {
        const phase = t * 7.5;
        const bob = Math.abs(Math.sin(phase * 0.5));
        tf.root.dy = -bob * 4.5;
        tf.root.sy = 1 + (bob - 0.5) * 0.03;
        tf.root.sx = 1 - (bob - 0.5) * 0.018;
        const altL = Math.sin(phase);
        const altR = Math.sin(phase + Math.PI * 0.8);
        setP('arm_L', altL * 0.24 + 0.06, 0, -Math.max(0, altL) * 5.5);
        setP('arm_R', -altR * 0.24 - 0.06, 0, -Math.max(0, altR) * 5.5);
        setP('leg_L', Math.sin(phase * 0.5) * 0.04, 0, bob * 2.2);
        setP('leg_R', -Math.sin(phase * 0.5) * 0.04, 0, bob * 2.2);
        setP('tail', Math.sin(phase * 0.9) * 0.24);
        setP('ahoge', Math.sin(phase * 1.1) * 0.14);
      } else if (actionKey === 'profit') {
        const p = t % 1.05;
        if (p < 0.18) {
          const k = Math.sin((p / 0.18) * Math.PI);
          tf.root.dy = 8 * k;
          tf.root.sx = 1 + 0.055 * k;
          tf.root.sy = 1 - 0.075 * k;
          setP('arm_L', -0.26 * k);
          setP('arm_R', 0.26 * k);
          setP('leg_L', 0.16 * k);
          setP('leg_R', -0.16 * k);
          setP('tail', Math.sin(t * 8) * 0.14);
          setP('ahoge', 0.12 * k);
        } else if (p < 0.82) {
          const u = (p - 0.18) / 0.64;
          const air = Math.sin(u * Math.PI);
          const takeoff = Math.max(0, 1 - Math.abs(u - 0.14) * 5);
          tf.root.dy = -air * 52;
          tf.root.sy = 1 + 0.045 * takeoff;
          tf.root.sx = 1 - 0.03 * takeoff;
          const kickWave = Math.sin(u * Math.PI * 3.0);
          setP('leg_L', 0.16 * air + kickWave * 0.24 * air, 0, -air * 3);
          setP('leg_R', -0.14 * air + kickWave * 0.24 * air, 0, -air * 3);
          const wave = Math.sin(u * Math.PI * 4.0);
          setP('arm_L', (0.20 + wave * 0.22) * air, 0, -air * 3.5);
          setP('arm_R', (-0.20 - wave * 0.22) * air, 0, -air * 3.5);
          setP('tail', Math.sin(t * 11) * 0.24);
          setP('ahoge', -0.16 * air + Math.sin(t * 14) * 0.12);
        } else {
          const l = Math.sin(((p - 0.82) / 0.23) * Math.PI);
          tf.root.dy = 6 * l;
          tf.root.sx = 1 + 0.04 * l;
          tf.root.sy = 1 - 0.06 * l;
          setP('tail', Math.sin(t * 9) * 0.16);
          setP('ahoge', 0.14 * l);
        }
      } else if (actionKey === 'close') {
        const cyc = (t % 2.6) / 2.6;
        const bow = Math.pow(Math.sin(cyc * Math.PI), 1.35);
        tf.root.rot = 0.06 * bow;
        tf.root.dy = 8 * bow;
        tf.root.sy = 1 - 0.055 * bow;
        tf.root.sx = 1 + 0.025 * bow;
        setP('tail', -0.22 * bow + Math.sin(t * 2.5) * 0.08);
        setP('ahoge', 0.16 * bow + Math.sin(t * 3.5) * 0.07);
      } else if (actionKey === 'comfort') {
        const reach = 0.5 - 0.5 * Math.cos(((t % 2.8) / 2.8) * Math.PI * 2);
        tf.root.rot = -0.025 * reach;
        tf.root.dy = Math.sin(t * 2.2) * 1.2;
        setP('tissue', 0.065 * reach, -8 * reach, -2.5 * reach + Math.sin(t * 3.2) * 1.1);
        setP('tail', Math.sin(t * 3.5) * 0.14);
        setP('ahoge', Math.sin(t * 3.8) * 0.09);
      } else if (actionKey === 'pout') {
        const cyc = t % 1.35;
        const lift = cyc < 0.35 ? Math.sin((cyc / 0.35) * Math.PI) : 0;
        const recoil = cyc >= 0.35 && cyc < 0.60 ? Math.sin(((cyc - 0.35) / 0.25) * Math.PI) : 0;
        tf.root.dy = 4.5 * recoil - 1.5 * lift;
        tf.root.rot = -0.025 * lift + 0.03 * recoil;
        tf.root.sy = 1 - 0.03 * recoil;
        tf.root.sx = 1 + 0.02 * recoil;
        setP('leg_R', -0.24 * lift, 0, -13 * lift);
        setP('leg_L', 0, 0, -recoil * 1.2);
        setP('ahoge', -0.25 * lift + 0.32 * recoil + Math.sin(t * 8) * 0.08);
        setP('tail', 0.22 * Math.sin(t * 7.5));
      } else if (actionKey === 'alert') {
        const phase = t * 13.0;
        const sL = Math.sin(phase);
        const sR = -sL;
        const cL = Math.cos(phase);
        const cR = -cL;
        tf.root.dy = -Math.abs(cL) * 10;
        tf.root.rot = -0.055 + sL * 0.025;
        // Original alert leg_L sits at +28.3 deg (+0.49 rad) forward-left; center at -0.52 rad
        // so ±0.62 rad yields a true alternating scissor sprint: front leg +34° (↙), rear leg -37° (↘)!
        setP('leg_L', -0.52 + sL * 0.62, -sL * 10, -Math.max(0, cL) * 8);
        setP('leg_R', -0.52 + sR * 0.62, -sR * 10, -Math.max(0, cR) * 8);
        setP('arm_L', sR * 0.22 - 0.02, -sR * 2, -Math.max(0, sR) * 2.5);
        setP('arm_R', -0.18 + sL * 0.28, 2 - sL * 4, -Math.max(0, sL) * 2.5);
        setP('tail', -0.14 + Math.sin(phase - 0.65) * 0.28);
        setP('ahoge', -0.10 + Math.sin(phase - 0.45) * 0.20);
      } else if (actionKey === 'news') {
        tf.root.dy = Math.sin(t * 1.8) * 1.2;
        tf.root.rot = Math.sin(t * 0.9) * 0.012;
        setP('paper', Math.sin(t * 2.2) * 0.016, 0, Math.sin(t * 3.1) * 1.4);
        setP('tail', Math.sin(t * 2.4) * 0.14);
        setP('ahoge', Math.sin(t * 2.8) * 0.08);
        tf.blinkAmt = f.blinkAmt || 0;
      } else if (actionKey === 'drag') {
        // Strictly opposite to pointer velocity: moving right (vx > 0 => swing > 0) rotates legs LEFT (+rot)!
        const swingVal = f.swing !== undefined ? f.swing : f.bodyR / 0.12;
        const pend = clamp(swingVal * 0.85, -0.78, 0.78);
        tf.root.anchor = [w * 0.5, 92];
        tf.root.rot = pend * 0.16;
        tf.root.dy = -6;
        setP('leg_L', pend * 0.85 + Math.sin(t * 18) * 0.18);
        setP('leg_R', pend * 0.85 - Math.sin(t * 18 + 0.6) * 0.18);
        const flapL = Math.sin(t * 24) * 0.50;
        const flapR = Math.sin(t * 24 + 1.4) * 0.50;
        setP('arm_L', flapL);
        setP('arm_R', -flapR);
        setP('tail', clamp(-pend * 0.38 + Math.sin(t * 12) * 0.16, -0.42, 0.42));
        setP('ahoge', clamp(-pend * 0.36 + Math.sin(t * 15) * 0.14, -0.40, 0.40));
      } else if (actionKey === 'peek') {
        tf.wallReveal = Math.min(1, Math.max(0, -f.headX / 75));
        tf.root.dy = Math.sin(t * 2.4) * 1.2;
        setP('tail', Math.sin(t * 3.8) * 0.18);
        setP('ahoge', Math.sin(t * 4.2) * 0.10);
        tf.blinkAmt = f.blinkAmt || 0;
      }
      void zero;
      return tf;
    }

    drawLayeredEyes(c, bodyImg, spec, pose) {
      const eyes = spec.eyes;
      if (!eyes || !eyes.length || !bodyImg) return;
      const baseSkin = /^#[0-9a-fA-F]{6}$/.test(spec.skinColor || '') ? spec.skinColor : '#fde4dc';
      const sr = parseInt(baseSkin.slice(1, 3), 16);
      const sg = parseInt(baseSkin.slice(3, 5), 16);
      const sb = parseInt(baseSkin.slice(5, 7), 16);
      const topR = Math.round(sr * 0.84 + 231 * 0.16);
      const topG = Math.round(sg * 0.84 + 192 * 0.16);
      const topB = Math.round(sb * 0.84 + 184 * 0.16);
      const upperTint = `rgb(${topR}, ${topG}, ${topB})`;

      if (pose.fearEyes) {
        for (let i = 0; i < eyes.length; i++) {
          const [ex, ey, rx, ry] = eyes[i];
          c.save();
          c.beginPath();
          c.ellipse(ex, ey, rx + 2.5, ry + 2.5, -0.06, 0, Math.PI * 2);
          c.clip();
          const grad = c.createLinearGradient(0, ey - ry - 3, 0, ey + ry + 3);
          grad.addColorStop(0, upperTint);
          grad.addColorStop(1, baseSkin);
          c.fillStyle = grad;
          c.fillRect(ex - rx - 4, ey - ry - 4, (rx + 4) * 2, (ry + 4) * 2);
          c.restore();

          c.beginPath();
          if (i === 0) {
            c.moveTo(ex - 12, ey - 9);
            c.lineTo(ex + 5, ey);
            c.lineTo(ex - 12, ey + 9);
          } else {
            c.moveTo(ex + 12, ey - 9);
            c.lineTo(ex - 5, ey);
            c.lineTo(ex + 12, ey + 9);
          }
          c.strokeStyle = '#293256';
          c.lineWidth = 3.6;
          c.lineJoin = 'round';
          c.lineCap = 'round';
          c.stroke();
        }
      } else if (pose.blinkAmt > 0.05) {
        const b = pose.blinkAmt;
        for (let i = 0; i < eyes.length; i++) {
          const [ex, ey, rx, ry] = eyes[i];
          const coverH = (ry * 2 + 4) * b;
          c.save();
          c.beginPath();
          c.ellipse(ex, ey, rx + 1.5, ry + 1.5, 0, 0, Math.PI * 2);
          c.clip();
          const grad = c.createLinearGradient(0, ey - ry - 2, 0, ey + ry + 2);
          grad.addColorStop(0, upperTint);
          grad.addColorStop(1, baseSkin);
          c.fillStyle = grad;
          c.fillRect(ex - rx - 3, ey - ry - 2, (rx + 3) * 2, coverH);
          c.restore();

          if (b > 0.25) {
            const lidY = ey - ry - 1 + coverH * 0.86;
            c.save();
            c.globalAlpha = Math.min(1, Math.max(0, (b - 0.25) / 0.35));
            c.beginPath();
            c.moveTo(ex - rx * 0.84, lidY - 2);
            c.quadraticCurveTo(ex, lidY + 4.5, ex + rx * 0.84, lidY - 2);
            c.strokeStyle = '#263158';
            c.lineWidth = 2.7;
            c.lineCap = 'round';
            c.stroke();
            c.restore();
          }
        }
      }
    }

    drawLayeredRig(actionKey, f, neutral) {
      const spec = this.skin?.rig?.[actionKey];
      if (!spec || !spec.rect || !Array.isArray(spec.parts) || !spec.parts.length) return false;
      const bodyEntry = this.rigTextures.get(`${actionKey}:body`);
      const bodyImg = bodyEntry?.art?.image;
      if (!bodyImg) return false;

      const [, , w, h] = spec.rect;
      const pad = spec.pad || 28;
      const s = 512 / 380;
      const ox = (512 - w * s) / 2;
      const oy = 499.2 - h * s;
      const pose = this.computeLayeredPose(actionKey, f, neutral, w, h);
      const c = this.ctx;

      let wallX = 0;
      c.save();
      if (actionKey === 'peek' && !neutral && !this.reduced) {
        const charW = (w - 13) * s;
        const edge = resolvePeekEdge({
          preferredEdge: Math.round(ox + charW),
          charWidth: charW,
          visBounds: this.viewportBounds,
          margin: 10
        });
        const drawOx = edge - charW;
        const slide = (1 - pose.wallReveal) * Math.min(235, charW * 0.92);
        c.beginPath();
        c.rect(-256, -410, edge + 256, 1126);
        c.clip();
        c.globalAlpha = Math.min(1, pose.wallReveal * 3);
        c.translate(drawOx + slide, oy);
        wallX = edge;
      } else {
        let nudgeY = 0;
        let nudgeX = 0;
        if (actionKey !== 'drag' && !neutral && !this.reduced && this.viewportBounds) {
          const rootDy = (pose.root.dy || 0) * s;
          const rootDx = (pose.root.dx || 0) * s;
          const nudge = resolveSafeNudge({
            left: ox + rootDx - 18,
            right: ox + w * s + rootDx + 18,
            top: oy + rootDy - 16,
            bottom: oy + h * s + rootDy + 8
          }, this.viewportBounds, 8);
          nudgeX = nudge.dx;
          nudgeY = nudge.dy;
        }
        c.translate(ox + nudgeX, oy + nudgeY);
      }

      c.scale(s, s);
      const [ax, ay] = pose.root.anchor;
      c.translate(ax + pose.root.dx, ay + pose.root.dy);
      if (pose.root.rot) c.rotate(pose.root.rot);
      if (pose.root.sx !== 1 || pose.root.sy !== 1) c.scale(pose.root.sx, pose.root.sy);
      c.translate(-ax, -ay);

      const orderedParts = [...spec.parts].sort((a, b) => a.z - b.z);
      for (const part of orderedParts) {
        const entry = this.rigTextures.get(`${actionKey}:${part.id}`);
        const img = entry?.art?.image;
        if (!img) continue;
        const ptf = pose.parts[part.id];
        if (!ptf || (!ptf.rot && !ptf.dx && !ptf.dy && ptf.sx === 1 && ptf.sy === 1)) {
          c.drawImage(img, -pad, -pad);
        } else {
          const [px, py] = part.pivot;
          c.save();
          c.translate(px + ptf.dx, py + ptf.dy);
          if (ptf.rot) c.rotate(ptf.rot);
          if (ptf.sx !== 1 || ptf.sy !== 1) c.scale(ptf.sx, ptf.sy);
          c.drawImage(img, -(px + pad), -(py + pad));
          c.restore();
        }
        if (part.id === 'body' && !neutral && !this.reduced) {
          this.drawLayeredEyes(c, bodyImg, spec, pose);
        }
      }
      c.restore();

      if (actionKey === 'peek' && !neutral && !this.reduced) {
        const edge = wallX;
        const wallMaxW = Math.max(0, Math.min(28, (this.viewportBounds ? this.viewportBounds.right : 512) - edge));
        if (wallMaxW > 4) {
          c.fillStyle = '#edf2f9';
          c.fillRect(edge, oy, wallMaxW, h * s);
          c.fillStyle = '#bdcee4';
          c.fillRect(edge, oy, Math.min(3, wallMaxW), h * s);
        }
      }

      this.rigMeta = { parts: orderedParts.length, wallX };
      return true;
    }

    draw(f, neutral = false) {
      if (!this.art) return;
      const c = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, w, h);
      c.scale(w / 1024, h / 1126);
      c.translate(256, 410);

      const actionIndex = TrenchCore.ACTIONS[f.action].index;
      let wallX = 0;
      let usedCel = false;
      let usedRig = false;
      this.celMeta = null;
      this.rigMeta = null;

      if (this.skin?.renderer === 'layered-rig') {
        usedRig = this.drawLayeredRig(f.action, f, neutral);
        if (usedRig && this.rigMeta?.wallX) wallX = this.rigMeta.wallX;
        if (!usedRig) {
          this.original(WhaleSprite.rects[actionIndex]);
        }
      } else if (this.skin?.renderer === 'cel-frames') {
        usedCel = this.drawCelFrame(f.action, f, neutral);
        if (usedCel && this.celMeta?.wallX) wallX = this.celMeta.wallX;
        if (!usedCel) {
          this.original(WhaleSprite.rects[actionIndex]);
        }
      } else if (this.skin?.renderer === 'standard-atlas') {
        const stdWallX = this.drawStandardCell(actionIndex, f, neutral);
        if (stdWallX) wallX = stdWallX;
      } else {
        const rect = WhaleSprite.rects[actionIndex];
        c.save();
        if (!neutral && !this.reduced) {
          if (['pat', 'profit'].includes(f.action)) {
            c.translate(256, 490 + f.bodyY);
            c.scale(f.sx, f.sy);
            c.translate(-256, -490);
          } else if (f.action === 'alert') {
            c.translate(0, f.bodyY * 0.45);
          } else if (f.action === 'close') {
            c.translate(256, 380);
            c.scale(1, f.sy);
            c.translate(-256, -380);
          }
        }
        if (f.action === 'peek' && !neutral && !this.reduced) {
          wallX = this.peek(rect, f);
        } else if (neutral || this.reduced) {
          this.original(rect);
        } else {
          const mesh = this.art.mesh?.render(f.action, rect, f);
          if (mesh) {
            const unit = 512 / 380;
            c.drawImage(mesh, -66 * unit, -66 * unit, 512 * unit, 512 * unit);
          } else {
            this.original(rect);
          }
          if (f.action === 'drag') this.fear(rect);
        }
        c.restore();
      }

      if (!neutral) {
        if (f.zz) {
          for (let i = 0; i < f.zz; i++) {
            const phase = (f.time * 0.45 + i / 3) % 1;
            c.save();
            c.globalAlpha = Math.sin(phase * Math.PI) * 0.85;
            c.translate(352 + phase * 50 + Math.sin(phase * 5) * 9, 170 - phase * 135);
            c.rotate(-0.12);
            c.fillStyle = '#7c9ecb';
            c.font = `600 ${22 + phase * 20}px Georgia,serif`;
            c.fillText('Z', 0, 0);
            c.restore();
          }
        }
        for (const p of this.particles) {
          c.save();
          c.translate(p.x, p.y);
          c.rotate(p.angle);
          c.globalAlpha = Math.min(1, p.life);
          c.fillStyle = p.color;
          c.fillRect(-4, -2, 8, 4 + Math.abs(Math.sin(p.angle)) * 4);
          c.restore();
        }
      }

      const modeName = usedRig
        ? 'layered-rig'
        : usedCel
          ? 'cel-frames'
          : this.skin?.renderer === 'standard-atlas'
            ? 'standard-atlas'
            : this.art.mesh?.available ? 'original-mesh' : 'original-static';
      this.canvas.dataset.renderer = modeName;
      this.state = {
        ...f,
        renderer: modeName,
        rigParts: this.rigMeta ? this.rigMeta.parts : 0,
        celFrame: this.celMeta ? this.celMeta.frameIndex : 0,
        celTotal: this.celMeta ? this.celMeta.total : 1,
        wallX: wallX || f.wallX,
        particles: this.particles.length,
        frame: ++this.frameCount,
        art: this.skin?.id || 'dafeiyu',
        mesh: modeName === 'original-mesh'
      };
    }
  }

  root.WhaleRig = { create: (canvas, skinOrUrl) => new Rig(canvas, skinOrUrl) };
})(globalThis);

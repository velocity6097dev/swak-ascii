(() => {
  'use strict';

  // ASCII portrait: static (no zoom animation, no blinking) with the ORIGINAL hover feel.
  // All settings live in index.html -> window.PORTRAIT_CONFIG.

  const DATA = window.PORTRAIT_DATA;
  if (!DATA || !DATA.cells) {
    console.error('Portrait data missing. Run build_portrait_data.py first.');
    return;
  }

  const COLS = DATA.cols;
  const ROWS = DATA.rows;
  const SRC_W = DATA.srcW;
  const SRC_H = DATA.srcH;
  const CELL_W = SRC_W / COLS;
  const CELL_H = SRC_H / ROWS;
  const RAMP = DATA.ramp;
  const FONT_STACK = '"SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace';

  // ------------------------------------------------------------------ config (with safe defaults)
  const user = window.PORTRAIT_CONFIG || {};
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function cleanCrop(c) {
    if (!Array.isArray(c) || c.length < 4 || c.some((n) => typeof n !== 'number' || !isFinite(n))) return [0, 0, 1, 1];
    let [x, y, w, h] = c;
    x = clamp(x, 0, 0.98);
    y = clamp(y, 0, 0.98);
    w = clamp(w, 0.02, 1 - x);
    h = clamp(h, 0.02, 1 - y);
    return [x, y, w, h];
  }
  function cleanDevice(d) {
    d = d || {};
    const a = Array.isArray(d.align) && d.align.length >= 2 ? d.align : [0.5, 0.5];
    return {
      crop: cleanCrop(d.crop),
      fit: d.fit === 'contain' ? 'contain' : 'cover',
      align: [clamp(+a[0] || 0, 0, 1), clamp(+a[1] || 0, 0, 1)],
    };
  }
  const CFG = {
    desktop: cleanDevice(user.desktop),
    mobile: cleanDevice(user.mobile),
    hover: Object.assign({ radius: 96, strength: 1.3, maxDisplacement: 30, ripples: true }, user.hover || {}),
  };

  // Quick URL tests:  ?crop=0.2,0.1,0.6,0.8   ?fit=contain   ?align=0.5,1
  const params = new URLSearchParams(window.location.search);
  if (params.get('crop')) {
    const c = cleanCrop(params.get('crop').split(',').map(Number));
    CFG.desktop.crop = c;
    CFG.mobile.crop = c;
  }
  if (params.get('fit')) {
    const f = params.get('fit') === 'contain' ? 'contain' : 'cover';
    CFG.desktop.fit = f;
    CFG.mobile.fit = f;
  }
  if (params.get('align')) {
    const a = params.get('align').split(',').map(Number);
    if (a.length >= 2 && a.every(isFinite)) {
      CFG.desktop.align = [clamp(a[0], 0, 1), clamp(a[1], 0, 1)];
      CFG.mobile.align = [clamp(a[0], 0, 1), clamp(a[1], 0, 1)];
    }
  }

  // ------------------------------------------------------------------ canvas + palette
  const canvas = document.getElementById('wallpaper');
  const ctx = canvas.getContext('2d', { alpha: false });
  const staticCanvas = document.createElement('canvas');
  const sctx = staticCanvas.getContext('2d', { alpha: false });
  const glowCanvas = document.createElement('canvas');
  const gctx = glowCanvas.getContext('2d');

  const BUCKETS = 16;
  const PALETTE = [];
  for (let i = 0; i < BUCKETS; i++) {
    const t = i / (BUCKETS - 1);
    const v = Math.round(32 + t * 223);
    const r = Math.min(255, Math.round(v * (0.97 + 0.03 * t)));
    const g = Math.min(255, Math.round(v * (0.985 + 0.015 * t)));
    const b = Math.min(255, Math.round(v + (t > 0.65 ? (t - 0.65) * 10 : 0)));
    PALETTE[i] = `rgb(${r},${g},${b})`;
  }
  const bucketOf = (lum) => clamp(Math.floor(((lum - 16) / 239) * (BUCKETS - 1)), 0, BUCKETS - 1);

  // ------------------------------------------------------------------ cells
  const keep = [];
  for (let i = 0; i < DATA.cells.length; i++) {
    const c = DATA.cells[i];
    if (c[2] > 0 && c[3] >= 16) keep.push(c);
  }
  const N = keep.length;
  const baseX = new Float32Array(N);
  const baseY = new Float32Array(N);
  const charIdx = new Uint8Array(N);
  const baseLum = new Uint8Array(N);
  const cellMap = new Int32Array(COLS * ROWS).fill(-1);
  const inView = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const c = keep[i];
    baseX[i] = (c[0] + 0.5) * CELL_W;
    baseY[i] = (c[1] + 0.5) * CELL_H;
    charIdx[i] = c[2];
    baseLum[i] = c[3];
    cellMap[c[1] * COLS + c[0]] = i;
  }

  // ------------------------------------------------------------------ view (crop + fit to screen)
  let vw = 0, vh = 0, dpr = 1, scale = 1, offX = 0, offY = 0, fontSize = 8;
  let cropMode = false;
  let visList = [];
  const layoutListeners = [];

  const deviceKey = () => (window.innerWidth < window.innerHeight ? 'mobile' : 'desktop');

  function layout() {
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = vw + 'px';
    canvas.style.height = vh + 'px';
    staticCanvas.width = canvas.width;
    staticCanvas.height = canvas.height;

    let crop, fit, align;
    if (cropMode) {
      crop = [0, 0, 1, 1]; fit = 'contain'; align = [0.5, 0.5];
    } else {
      const d = CFG[deviceKey()];
      crop = d.crop; fit = d.fit; align = d.align;
    }
    const cx0 = crop[0] * SRC_W, cy0 = crop[1] * SRC_H;
    const cw = crop[2] * SRC_W, ch = crop[3] * SRC_H;

    scale = fit === 'cover' ? Math.max(vw / cw, vh / ch) : Math.min(vw / cw, vh / ch);
    offX = -cx0 * scale + (vw - cw * scale) * align[0];
    offY = -cy0 * scale + (vh - ch * scale) * align[1];
    fontSize = Math.max(5.5, CELL_H * scale * 1.13);

    // keep only characters inside the crop AND on screen
    visList = [];
    const m = 24;
    for (let i = 0; i < N; i++) {
      const x = baseX[i], y = baseY[i];
      let ok = x >= cx0 - CELL_W * 0.5 && x <= cx0 + cw + CELL_W * 0.5 &&
               y >= cy0 - CELL_H * 0.5 && y <= cy0 + ch + CELL_H * 0.5;
      if (ok) {
        const sx = offX + x * scale, sy = offY + y * scale;
        ok = sx >= -m && sx <= vw + m && sy >= -m && sy <= vh + m;
      }
      inView[i] = ok ? 1 : 0;
      if (ok) visList.push(i);
    }
  }

  function drawStatic() {
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, vw, vh);
    sctx.font = `500 ${fontSize.toFixed(2)}px ${FONT_STACK}`;
    sctx.textAlign = 'center';
    sctx.textBaseline = 'middle';

    const groups = Array.from({ length: BUCKETS }, () => []);
    const glow = [];
    for (let k = 0; k < visList.length; k++) {
      const i = visList[k];
      groups[bucketOf(baseLum[i])].push(i);
      if (baseLum[i] > 186) glow.push(i);
    }
    for (let b = 0; b < BUCKETS; b++) {
      const g = groups[b];
      if (!g.length) continue;
      sctx.fillStyle = PALETTE[b];
      for (let j = 0; j < g.length; j++) {
        const i = g[j];
        sctx.fillText(RAMP[charIdx[i]], offX + baseX[i] * scale, offY + baseY[i] * scale);
      }
    }

    if (glow.length) {
      const gw = Math.max(1, Math.round(vw * 0.28));
      const gh = Math.max(1, Math.round(vh * 0.28));
      glowCanvas.width = gw;
      glowCanvas.height = gh;
      gctx.font = `600 ${Math.max(2.5, fontSize * 0.28 * 1.18).toFixed(2)}px ${FONT_STACK}`;
      gctx.textAlign = 'center';
      gctx.textBaseline = 'middle';
      gctx.fillStyle = 'rgba(236,244,255,0.85)';
      for (let j = 0; j < glow.length; j++) {
        const i = glow[j];
        gctx.fillText(RAMP[charIdx[i]], (offX + baseX[i] * scale) * 0.28, (offY + baseY[i] * scale) * 0.28);
      }
      sctx.save();
      sctx.globalCompositeOperation = 'lighter';
      sctx.globalAlpha = 0.28;
      if ('filter' in sctx) sctx.filter = 'blur(3.5px)';
      sctx.drawImage(glowCanvas, 0, 0, vw, vh);
      sctx.restore();
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(staticCanvas, 0, 0, vw, vh);
  }

  function relayout() {
    layout();
    drawStatic();
    for (const cb of layoutListeners) cb();
    if (!cropMode) kick();
  }

  // ------------------------------------------------------------------ HOVER (same physics as the original)
  const CUR_RADIUS = +CFG.hover.radius;
  const CUR_RADIUS_SQ = CUR_RADIUS * CUR_RADIUS;
  const RESP = +CFG.hover.strength;
  const MAX_DISP = +CFG.hover.maxDisplacement;
  const SPRING_K = 28.0;
  const MAX_RIPPLES = 8;
  const HAIR_DRAG = 0.52 * 0.5; // cursor-velocity "wake"

  const offXArr = new Float32Array(N);
  const offYArr = new Float32Array(N);
  const velXArr = new Float32Array(N);
  const velYArr = new Float32Array(N);
  const isActive = new Uint8Array(N);
  let active = [];
  const ripples = [];
  const cursor = {
    on: false, sx: -9999, sy: -9999, px: -9999, py: -9999,
    prevPx: -9999, prevPy: -9999, vx: 0, vy: 0, speed: 0, cooldown: 0, idle: 0,
  };
  let running = false;
  let lastT = 0;

  const tI = [], tX = [], tY = [], tL = [], tG = [];

  function activateArea(cx, cy, radius) {
    const c0 = Math.max(0, Math.floor((cx - radius) / CELL_W));
    const c1 = Math.min(COLS - 1, Math.floor((cx + radius) / CELL_W));
    const r0 = Math.max(0, Math.floor((cy - radius) / CELL_H));
    const r1 = Math.min(ROWS - 1, Math.floor((cy + radius) / CELL_H));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = cellMap[r * COLS + c];
        if (i >= 0 && !isActive[i] && inView[i]) {
          isActive[i] = 1;
          active.push(i);
        }
      }
    }
  }

  function kick() {
    if (cropMode || running) return;
    running = true;
    lastT = performance.now();
    requestAnimationFrame(frame);
  }

  function frame(now) {
    if (cropMode) { running = false; return; }
    const dt = clamp((now - lastT) * 0.001, 0.001, 0.05);
    lastT = now;
    const damping = Math.exp(-dt * 7.8);

    // ---- cursor tracking (velocity-smoothed, spawns gliding ripples)
    cursor.cooldown = Math.max(0, cursor.cooldown - dt);
    cursor.idle += dt;
    if (cursor.on) {
      const nPx = (cursor.sx - offX) / scale;
      const nPy = (cursor.sy - offY) / scale;
      if (cursor.prevPx < -5000) { cursor.prevPx = nPx; cursor.prevPy = nPy; }
      const rvx = (nPx - cursor.prevPx) / Math.max(dt, 0.008);
      const rvy = (nPy - cursor.prevPy) / Math.max(dt, 0.008);
      const damp = 1 - Math.exp(-dt * 12);
      cursor.vx += (clamp(rvx, -900, 900) - cursor.vx) * damp;
      cursor.vy += (clamp(rvy, -900, 900) - cursor.vy) * damp;
      cursor.speed = Math.hypot(cursor.vx, cursor.vy);
      cursor.px = nPx; cursor.py = nPy;
      cursor.prevPx = nPx; cursor.prevPy = nPy;
      if (CFG.hover.ripples && cursor.speed > 55 && cursor.cooldown <= 0) {
        if (ripples.length >= MAX_RIPPLES) ripples.shift();
        ripples.push({
          x: nPx, y: nPy, radius: 10,
          maxRadius: 95 + Math.min(85, cursor.speed * 0.14),
          strength: Math.min(1.0, 0.35 + cursor.speed / 480),
          age: 0, life: 0.95,
        });
        cursor.cooldown = 0.11;
      }
    } else {
      const decay = Math.exp(-dt * 7);
      cursor.vx *= decay; cursor.vy *= decay; cursor.speed *= decay;
      cursor.prevPx = -9999; cursor.prevPy = -9999;
    }

    // ---- wake up the characters the cursor / ripples can touch
    if (cursor.on) activateArea(cursor.px, cursor.py, CUR_RADIUS);
    for (let r = 0; r < ripples.length; r++) activateArea(ripples[r].x, ripples[r].y, ripples[r].radius + 30);

    // ---- start from the clean static portrait
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(staticCanvas, 0, 0, vw, vh);

    // ---- integrate springs
    let n = 0;
    for (let k = active.length - 1; k >= 0; k--) {
      const i = active[k];
      const px = baseX[i];
      const py = baseY[i];
      let fx = 0, fy = 0, glint = 0;

      if (cursor.on) {
        const dx = px - cursor.px;
        const dy = py - cursor.py;
        const d2 = dx * dx + dy * dy;
        if (d2 < CUR_RADIUS_SQ && d2 > 0.001) {
          const dist = Math.sqrt(d2);
          const fall = 1 - dist / CUR_RADIUS;
          const sm = fall * fall * (3 - 2 * fall);
          const nx = dx / dist, ny = dy / dist;
          const push = 310 * sm * RESP;
          fx += nx * push - ny * push * 0.16;
          fy += ny * push + nx * push * 0.16;
          if (cursor.speed > 12) {
            const drag = sm * HAIR_DRAG;
            fx += cursor.vx * drag;
            fy += cursor.vy * drag;
          }
          glint += sm * 28 * RESP;
        }
      }
      for (let r = 0; r < ripples.length; r++) {
        const rp = ripples[r];
        const dx = px - rp.x, dy = py - rp.y;
        const dist = Math.hypot(dx, dy);
        const band = Math.abs(dist - rp.radius);
        if (band < 26 && dist > 1) {
          const wave = Math.cos((band / 26) * Math.PI * 0.5);
          const env = (1 - rp.age / rp.life) * rp.strength * wave * wave;
          const rPush = 240 * env * RESP;
          fx += (dx / dist) * rPush;
          fy += (dy / dist) * rPush;
          glint += env * 34;
        }
      }

      const vx = (velXArr[i] + (fx - offXArr[i] * SPRING_K) * dt) * damping;
      const vy = (velYArr[i] + (fy - offYArr[i] * SPRING_K) * dt) * damping;
      let ox = offXArr[i] + vx * dt;
      let oy = offYArr[i] + vy * dt;
      const mag = Math.hypot(ox, oy);
      if (mag > MAX_DISP) { ox *= MAX_DISP / mag; oy *= MAX_DISP / mag; }
      velXArr[i] = vx; velYArr[i] = vy; offXArr[i] = ox; offYArr[i] = oy;

      if (mag < 0.04 && Math.abs(vx) < 0.06 && Math.abs(vy) < 0.06 && glint === 0) {
        offXArr[i] = offYArr[i] = velXArr[i] = velYArr[i] = 0;
        isActive[i] = 0;
        active[k] = active[active.length - 1];
        active.pop();
        continue;
      }

      let lum = baseLum[i];
      let extra = 0;
      if (glint > 0.5) {
        lum = clamp(lum + glint, 0, 255);
        extra = Math.min(0.45, glint / 90);
      }
      tI[n] = i;
      tX[n] = offX + (px + ox) * scale;
      tY[n] = offY + (py + oy) * scale;
      tL[n] = lum;
      tG[n] = lum > 186 || extra > 0.14 ? 1 : 0;
      n++;
    }

    // ---- erase home slots of moving characters, then draw them at their new positions
    ctx.fillStyle = '#000';
    const cw = CELL_W * scale, ch = CELL_H * scale;
    for (let j = 0; j < n; j++) {
      const i = tI[j];
      ctx.fillRect(offX + baseX[i] * scale - cw / 2, offY + baseY[i] * scale - ch / 2, cw, ch);
    }
    ctx.font = `500 ${fontSize.toFixed(2)}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let glowCount = 0;
    for (let j = 0; j < n; j++) {
      ctx.fillStyle = PALETTE[bucketOf(tL[j])];
      ctx.fillText(RAMP[charIdx[tI[j]]], tX[j], tY[j]);
      if (tG[j]) glowCount++;
    }

    // ---- bloom on bright / glinting characters
    if (glowCount > 0) {
      const gw = glowCanvas.width, gh = glowCanvas.height;
      gctx.clearRect(0, 0, gw, gh);
      gctx.font = `600 ${Math.max(2.5, fontSize * 0.28 * 1.18).toFixed(2)}px ${FONT_STACK}`;
      gctx.textAlign = 'center';
      gctx.textBaseline = 'middle';
      gctx.fillStyle = 'rgba(236,244,255,0.85)';
      for (let j = 0; j < n; j++) {
        if (tG[j]) gctx.fillText(RAMP[charIdx[tI[j]]], tX[j] * 0.28, tY[j] * 0.28);
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.28;
      if ('filter' in ctx) ctx.filter = 'blur(3.5px)';
      ctx.drawImage(glowCanvas, 0, 0, vw, vh);
      ctx.restore();
    }

    // ---- advance ripples
    for (let r = ripples.length - 1; r >= 0; r--) {
      const rp = ripples[r];
      rp.age += dt;
      const p = rp.age / rp.life;
      if (p >= 1) ripples.splice(r, 1);
      else rp.radius = 10 + (rp.maxRadius - 10) * (1 - (1 - p) * (1 - p));
    }

    if ((cursor.on && cursor.idle < 1.5) || active.length || ripples.length) {
      requestAnimationFrame(frame);
    } else {
      running = false;
    }
  }

  // ------------------------------------------------------------------ input
  window.addEventListener('pointermove', (e) => {
    cursor.sx = e.clientX; cursor.sy = e.clientY;
    cursor.on = true; cursor.idle = 0;
    kick();
  }, { passive: true });
  window.addEventListener('pointerdown', (e) => {
    if (cropMode) return;
    cursor.sx = e.clientX; cursor.sy = e.clientY;
    cursor.on = true; cursor.idle = 0;
    if (ripples.length >= MAX_RIPPLES) ripples.shift();
    ripples.push({
      x: (e.clientX - offX) / scale, y: (e.clientY - offY) / scale,
      radius: 8, maxRadius: 155, strength: 1.0, age: 0, life: 1.1,
    });
    kick();
  }, { passive: true });
  const release = () => { cursor.on = false; cursor.prevPx = -9999; kick(); };
  window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') release(); }, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
  document.addEventListener('mouseleave', release);
  window.addEventListener('blur', release);

  // ------------------------------------------------------------------ API used by crop-tool.js
  window.PortraitApp = {
    size: { w: SRC_W, h: SRC_H },
    device: deviceKey,
    view: () => ({ offX, offY, scale, vw, vh }),
    getCrop: (dev) => CFG[dev].crop.slice(),
    setCrop: (dev, crop) => { CFG[dev].crop = cleanCrop(crop); },
    setCropMode: (on) => {
      cropMode = !!on;
      document.body.classList.toggle('cropping', cropMode);
      if (cropMode) { active = []; isActive.fill(0); offXArr.fill(0); offYArr.fill(0); velXArr.fill(0); velYArr.fill(0); ripples.length = 0; }
      relayout();
    },
    onLayout: (cb) => layoutListeners.push(cb),
  };

  // ------------------------------------------------------------------ go
  layout();
  drawStatic();
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(relayout, 80);
  });
})();

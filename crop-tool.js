(() => {
  'use strict';

  // Visual crop picker.  Open it with   index.html?crop   (works on a phone too)   or press  C.
  // Drag on the portrait to choose the part you want, press "Copy line",
  // then paste it into index.html (desktop or mobile block).

  const App = window.PortraitApp;
  if (!App) return;
  const W = App.size.w;
  const H = App.size.h;

  const ASPECT = { desktop: 16 / 9, mobile: 9 / 19.5 }; // width / height of the target screen
  let editing = App.device();
  let rect = { x: 0, y: 0, w: 1, h: 1 };
  let lock = true;
  let isOpen = false;

  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html) e.innerHTML = html;
    return e;
  };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // ------------------------------------------------------------------ DOM
  const root = el('div', 'crop-ui');
  const layer = el('div', 'crop-layer');
  const box = el('div', 'crop-box');
  ['nw', 'ne', 'sw', 'se'].forEach((h) => {
    const d = el('i', 'crop-handle crop-' + h);
    d.dataset.h = h;
    box.appendChild(d);
  });
  layer.appendChild(box);

  const panel = el('div', 'crop-panel', `
    <div class="crop-title">Crop mode <span class="crop-hint">drag on the portrait to choose the part you want</span></div>
    <div class="crop-row">
      <button data-act="desktop">Desktop</button>
      <button data-act="mobile">Mobile</button>
      <label><input type="checkbox" data-act="lock" checked> match screen shape</label>
    </div>
    <code class="crop-out"></code>
    <div class="crop-row">
      <button data-act="fit">Fit to screen shape</button>
      <button data-act="reset">Full image</button>
      <button data-act="copy" class="primary">Copy line</button>
      <button data-act="preview" class="primary">Preview</button>
      <button data-act="close">Close</button>
    </div>
    <div class="crop-status"></div>
  `);
  root.appendChild(layer);
  root.appendChild(panel);
  document.body.appendChild(root);

  const out = panel.querySelector('.crop-out');
  const status = panel.querySelector('.crop-status');
  const bDesktop = panel.querySelector('[data-act="desktop"]');
  const bMobile = panel.querySelector('[data-act="mobile"]');

  const fmt = (n) => (Math.round(n * 1000) / 1000).toString();
  const line = () => `crop: [${fmt(rect.x)}, ${fmt(rect.y)}, ${fmt(rect.w)}, ${fmt(rect.h)}],`;

  function render() {
    const v = App.view();
    const s = v.scale;
    box.style.left = v.offX + rect.x * W * s + 'px';
    box.style.top = v.offY + rect.y * H * s + 'px';
    box.style.width = rect.w * W * s + 'px';
    box.style.height = rect.h * H * s + 'px';
    out.textContent = line();
    bDesktop.classList.toggle('on', editing === 'desktop');
    bMobile.classList.toggle('on', editing === 'mobile');
  }

  function setStatus(msg) { status.textContent = msg || ''; }

  // ------------------------------------------------------------------ geometry helpers
  function toFrac(e) {
    const v = App.view();
    return {
      x: clamp((e.clientX - v.offX) / (W * v.scale), 0, 1),
      y: clamp((e.clientY - v.offY) / (H * v.scale), 0, 1),
    };
  }

  function fromAnchor(a, p) {
    let dx = p.x - a.x;
    let dy = p.y - a.y;
    if (lock) {
      const R = ASPECT[editing];
      let dxp = dx * W, dyp = dy * H;
      if (Math.abs(dxp) / Math.max(1e-6, Math.abs(dyp)) > R) dxp = (dxp < 0 ? -1 : 1) * Math.abs(dyp) * R;
      else dyp = (dyp < 0 ? -1 : 1) * Math.abs(dxp) / R;
      dx = dxp / W; dy = dyp / H;
      const maxX = dx >= 0 ? 1 - a.x : a.x;
      const maxY = dy >= 0 ? 1 - a.y : a.y;
      const k = Math.min(1, maxX / Math.max(1e-6, Math.abs(dx)), maxY / Math.max(1e-6, Math.abs(dy)));
      dx *= k; dy *= k;
    }
    rect = { x: Math.min(a.x, a.x + dx), y: Math.min(a.y, a.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
  }

  function fitToScreenShape() {
    const R = ASPECT[editing];
    let h = rect.h;
    let w = (h * H * R) / W;
    if (w > 1) { w = 1; h = (w * W) / (R * H); }
    if (h > 1) { h = 1; w = (h * H * R) / W; }
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
    rect = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
  }

  // ------------------------------------------------------------------ dragging
  let mode = null, anchor = null, grab = null, prev = null;
  layer.addEventListener('pointerdown', (e) => {
    layer.setPointerCapture(e.pointerId);
    const p = toFrac(e);
    prev = { ...rect };
    const h = e.target && e.target.dataset ? e.target.dataset.h : null;
    if (h) {
      mode = 'resize';
      anchor = {
        x: h.includes('w') ? rect.x + rect.w : rect.x,
        y: h.includes('n') ? rect.y + rect.h : rect.y,
      };
    } else if (!(rect.w > 0.98 && rect.h > 0.98) && p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h) {
      // (while the box is still the whole image, dragging draws a new box instead of moving)
      mode = 'move';
      grab = { dx: p.x - rect.x, dy: p.y - rect.y };
    } else {
      mode = 'draw';
      anchor = p;
    }
    setStatus('');
  });
  layer.addEventListener('pointermove', (e) => {
    if (!mode) return;
    const p = toFrac(e);
    if (mode === 'move') {
      rect.x = clamp(p.x - grab.dx, 0, 1 - rect.w);
      rect.y = clamp(p.y - grab.dy, 0, 1 - rect.h);
    } else {
      fromAnchor(anchor, p);
    }
    render();
  });
  const endDrag = () => {
    if (!mode) return;
    mode = null;
    if (rect.w < 0.03 || rect.h < 0.03) rect = prev; // ignore accidental tiny boxes
    render();
  };
  layer.addEventListener('pointerup', endDrag);
  layer.addEventListener('pointercancel', endDrag);

  // ------------------------------------------------------------------ buttons
  async function copyLine() {
    const text = line();
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`Copied. Paste it into index.html, in the "${editing}" block.`);
    } catch (err) {
      const r = document.createRange();
      r.selectNodeContents(out);
      const s = window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      setStatus('Select + copy the line above (Ctrl+C), then paste it into index.html.');
    }
  }

  panel.addEventListener('click', (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (!act) return;
    if (act === 'desktop' || act === 'mobile') {
      editing = act;
      rect = (() => { const c = App.getCrop(act); return { x: c[0], y: c[1], w: c[2], h: c[3] }; })();
      setStatus(`Editing the ${act} crop.`);
      render();
    } else if (act === 'reset') {
      rect = { x: 0, y: 0, w: 1, h: 1 };
      render();
    } else if (act === 'fit') {
      fitToScreenShape();
      render();
    } else if (act === 'copy') {
      copyLine();
    } else if (act === 'preview') {
      App.setCrop(editing, [rect.x, rect.y, rect.w, rect.h]);
      const same = editing === App.device();
      close();
      if (!same) console.info(`Preview applied to "${editing}". Make the window ${editing === 'mobile' ? 'tall/narrow' : 'wide'} (or open on that device) to see it.`);
    } else if (act === 'close') {
      close();
    }
  });
  panel.querySelector('[data-act="lock"]').addEventListener('change', (e) => { lock = e.target.checked; });

  // ------------------------------------------------------------------ open / close
  function open() {
    if (isOpen) return;
    isOpen = true;
    const c = App.getCrop(editing);
    rect = { x: c[0], y: c[1], w: c[2], h: c[3] };
    App.setCropMode(true);
    root.classList.add('open');
    render();
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    root.classList.remove('open');
    App.setCropMode(false);
  }

  App.onLayout(() => { if (isOpen) render(); });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'c' || e.key === 'C') (isOpen ? close : open)();
    if (e.key === 'Escape') close();
  });

  const p = new URLSearchParams(window.location.search);
  if (p.has('crop') && !p.get('crop')) open();
})();

// Live roofline renderer. Draws the real sequence (site/show-data/<slug>) on a
// canvas, one frame picked by a clock. The clock source is swappable:
//   - 'audio'     : an <audio> element's currentTime (local/demo, our own file)
//   - 'pulsemesh' : the PulseMesh player's getStatus().position (production;
//                   licensed audio, synced to what phones hear). Enabled by the
//                   page; this file only reads a positionMs() callback.
// Node positions and per-frame RGB come from tools/export_show_web.py.
(function () {
  const NS = {};
  window.Roofline = NS;

  async function fetchBytes(url) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(url + ' ' + resp.status);
    if ('DecompressionStream' in window) {
      const stream = resp.body.pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return new Uint8Array(await resp.arrayBuffer()); // assume already plain
  }

  // Old format: roofline-nodes.json + <slug>.json {frames, step_ms, nodes, data}.
  // New format (tools/export_web_shows.py): house-nodes.json {w, h, small, nodes} shared by every song.
  async function loadShow(slug, base, nodesFile) {
    base = base || 'show-data/';
    const [nodes, manifest] = await Promise.all([
      fetch(base + (nodesFile || 'roofline-nodes.json')).then(r => r.json()),
      fetch(base + slug + '.json').then(r => r.json()),
    ]);
    const bytes = await fetchBytes(base + manifest.data);
    return { nodes: nodes.nodes, small: nodes.small == null ? nodes.nodes.length : nodes.small,
             lines: nodes.lines || [], w: nodes.w, h: nodes.h, manifest, data: bytes };
  }

  function makeRenderer(canvas, show, opts) {
    opts = opts || {};
    const ctx = canvas.getContext('2d');
    const lit = document.createElement('canvas');
    const lc = lit.getContext('2d');
    let bg = null;
    if (opts.background) { bg = new Image(); bg.src = opts.background; }
    let { nodes, lines, w, h, manifest, data } = show;
    let small = show.small == null ? nodes.length : show.small;
    let N = manifest.nodes, step = manifest.step_ms, frames = manifest.frames;
    const gradCache = new Map();
    function grad(r, g, b) {
      const key = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
      let gd = gradCache.get(key);
      if (!gd) {
        const R = 10;
        gd = lc.createRadialGradient(0, 0, 0, 0, 0, R);
        gd.addColorStop(0, `rgba(${r},${g},${b},0.34)`);
        gd.addColorStop(0.35, `rgba(${r},${g},${b},0.09)`);
        gd.addColorStop(1, `rgba(${r},${g},${b},0)`);
        gradCache.set(key, gd);
      }
      return gd;
    }
    let scale = 1, ox = 0, oy = 0, dpr = 1;
    const sil = document.createElement('canvas');
    function buildSil() {
      sil.width = canvas.width; sil.height = canvas.height;
      const sc = sil.getContext('2d');
      sc.clearRect(0, 0, sil.width, sil.height);
      if (!(lines && lines.length)) return;
      sc.filter = 'blur(' + (2.4 * dpr) + 'px)';
      sc.strokeStyle = 'rgba(150,162,190,0.55)';
      sc.lineWidth = Math.max(1, 2 * dpr); sc.lineCap = 'round'; sc.lineJoin = 'round';
      sc.beginPath();
      for (let i = 0; i < lines.length; i++) {
        const L = lines[i];
        sc.moveTo(ox + L[0] * scale, oy + L[1] * scale);
        sc.lineTo(ox + L[2] * scale, oy + L[3] * scale);
      }
      sc.stroke(); sc.filter = 'none';
    }
    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.clientWidth, ch = canvas.clientHeight;
      canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
      lit.width = canvas.width; lit.height = canvas.height;
      const s = Math.min(cw / w, ch / h);
      scale = s * dpr;
      ox = (cw - w * s) / 2 * dpr; oy = (ch - h * s) / 2 * dpr;
      buildSil();
    }
    resize();
    window.addEventListener('resize', resize);

    function drawFrame(fi) {
      const dark = fi == null || fi < 0 || !data;      // between songs: the house, unlit
      fi = Math.max(0, Math.min(frames - 1, fi | 0));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#0b0d14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (bg && bg.complete && bg.naturalWidth) { ctx.globalAlpha = 0.9; ctx.drawImage(bg, ox, oy, w * scale, h * scale); ctx.globalAlpha = 1; }
      if (!bg && sil.width) { ctx.globalAlpha = 0.3; ctx.drawImage(sil, 0, 0); ctx.globalAlpha = 1; }
      // draw the lights onto an offscreen layer, then composite with a soft blur
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, lit.width, lit.height);
      lc.globalCompositeOperation = 'lighter';
      if (dark) return;
      const base = fi * N * 3;
      const R = 10;
      for (let i = 0; i < N; i++) {
        const c = base + i * 3;
        const r = data[c], g = data[c + 1], b = data[c + 2];
        if (r + g + b < 24) continue;
        const x = ox + nodes[i][0] * scale, y = oy + nodes[i][1] * scale;
        const k = i >= small ? 0.35 : 1;               // the window tree's bulbs are drawn small
        lc.setTransform(scale * k, 0, 0, scale * k, x, y);
        lc.fillStyle = grad(r, g, b);
        lc.fillRect(-R, -R, 2 * R, 2 * R);
      }
      lc.setTransform(1, 0, 0, 1, 0, 0);
      for (let i = 0; i < N; i++) {
        const c = base + i * 3;
        const r = data[c], g = data[c + 1], b = data[c + 2];
        if (r + g + b < 24) continue;
        const x = ox + nodes[i][0] * scale, y = oy + nodes[i][1] * scale;
        lc.fillStyle = `rgb(${r},${g},${b})`;
        lc.globalAlpha = 0.9; lc.beginPath(); lc.arc(x, y, (i >= small ? 0.8 : 1.7) * dpr, 0, 6.2832); lc.fill(); lc.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.filter = 'blur(' + (1.1 * dpr) + 'px)';
      ctx.globalAlpha = 0.85;
      ctx.drawImage(lit, 0, 0);
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.globalCompositeOperation = 'source-over';
    }

    let raf = 0, posFn = null;
    function loop() {
      if (posFn) { const p = posFn(); drawFrame(p == null ? -1 : Math.round(p / step)); }
      raf = requestAnimationFrame(loop);
    }
    const api = {
      start(positionMs) { posFn = positionMs; if (!raf) loop(); },
      stop() { cancelAnimationFrame(raf); raf = 0; },
      // swap in another song (same house); null shows the house unlit
      setShow(sh) {
        if (!sh) { data = null; return; }
        ({ nodes, lines, manifest, data } = sh);
        small = sh.small == null ? nodes.length : sh.small;
        N = manifest.nodes; step = manifest.step_ms; frames = manifest.frames;
        api.frames = frames; api.step = step; api.durationMs = frames * step;
        if (sh.w !== w || sh.h !== h) { w = sh.w; h = sh.h; resize(); }
      },
      drawFrame, frames, step,
      durationMs: frames * step,
    };
    return api;
  }

  NS.loadShow = loadShow;
  NS.makeRenderer = makeRenderer;
})();

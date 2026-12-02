/* Plywood Cut Planner — UI, persistence, logging. */
(function () {
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'plywood.state.v1';
  const QUEUE_KEY = 'plywood.pending.v1';
  const SESSION = Math.random().toString(36).slice(2, 10);
  const startedAt = Date.now();

  /* ---------- logging ---------- */
  function queue(url, rec) {
    try {
      const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
      q.push({ url, rec });
      localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-500)));
    } catch (e) { /* ignore */ }
  }
  async function send(url, rec) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec) });
      if (!r.ok) throw new Error(r.status);
      return true;
    } catch (e) { queue(url, rec); return false; }
  }
  async function flushQueue() {
    let q;
    try { q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (e) { q = []; }
    if (!q.length) return;
    localStorage.setItem(QUEUE_KEY, '[]');
    for (const { url, rec } of q) await send(url, rec);
  }
  function logEvent(event, data) {
    send('/api/log', { ts: new Date().toISOString(), session: SESSION, event, data: data || {} });
  }
  window.addEventListener('error', (e) => logEvent('js_error', { msg: e.message, src: e.filename, line: e.lineno }));
  window.addEventListener('pagehide', () => {
    const rec = { ts: new Date().toISOString(), session: SESSION, event: 'session_end', data: { seconds: Math.round((Date.now() - startedAt) / 1000) } };
    if (!navigator.sendBeacon('/api/log', new Blob([JSON.stringify(rec)], { type: 'application/json' }))) queue('/api/log', rec);
  });

  /* ---------- measurement parsing / formatting ---------- */
  function parseLen(raw) {
    let s = String(raw == null ? '' : raw).trim().toLowerCase()
      .replace(/(inches|inch|in\b|["”″])/g, '').trim();
    if (!s) return NaN;
    let feet = 0;
    const fm = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|’|ft|feet|foot)\s*-?\s*(.*)$/);
    if (fm) { feet = parseFloat(fm[1]); s = fm[2].trim(); if (!s) return feet * 12; }
    let m, v;
    if ((m = s.match(/^(\d*\.?\d+)$/))) v = parseFloat(m[1]);
    else if ((m = s.match(/^(\d+)\s*[-\s]\s*(\d+)\s*\/\s*(\d+)$/))) v = +m[1] + (+m[3] ? m[2] / m[3] : NaN);
    else if ((m = s.match(/^(\d+)\s*\/\s*(\d+)$/))) v = +m[2] ? m[1] / m[2] : NaN;
    else return NaN;
    return feet * 12 + v;
  }
  function fmt(x, denom) {
    denom = denom || 16;
    const neg = x < 0; x = Math.abs(x);
    let n = Math.round(x * denom);
    const whole = Math.floor(n / denom);
    let num = n % denom, den = denom;
    while (num && num % 2 === 0) { num /= 2; den /= 2; }
    const str = num ? (whole ? `${whole} ${num}/${den}` : `${num}/${den}`) : `${whole}`;
    return (neg ? '-' : '') + str + '"';
  }
  const fmtDim = (a, b) => `${fmt(a).slice(0, -1)} × ${fmt(b)}`;

  /* ---------- state ---------- */
  const defaults = {
    sheet: { length: '96', width: '48', grain: true, mode: 'unlimited', count: 1 },
    kerf: '1/8', trim: '0',
    parts: [
      { name: 'Side', length: '30', width: '15 1/2', qty: 2, rot: false },
      { name: 'Shelf', length: '28 1/2', width: '15', qty: 3, rot: false },
    ],
    view: { showCuts: true, showCutList: true },
  };
  let state;
  try { state = JSON.parse(localStorage.getItem(STORE_KEY)) || defaults; } catch (e) { state = defaults; }
  state = Object.assign({}, defaults, state);
  const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(state));

  /* ---------- parts table ---------- */
  function renderParts() {
    const tb = $('partsBody');
    tb.innerHTML = '';
    state.parts.forEach((p, i) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><input data-k="name" value="${esc(p.name)}" placeholder="Part ${i + 1}"></td>
        <td><input data-k="length" class="len" value="${esc(p.length)}"></td>
        <td><input data-k="width" class="len" value="${esc(p.width)}"></td>
        <td><input data-k="qty" type="number" min="1" class="num" value="${p.qty}"></td>
        <td class="c"><input data-k="rot" type="checkbox" ${p.rot || !state.sheet.grain ? 'checked' : ''} ${state.sheet.grain ? '' : 'disabled'}></td>
        <td><button class="icon" data-del="${i}" title="Remove">×</button></td>`;
      tr.querySelectorAll('input').forEach((inp) => {
        const k = inp.dataset.k;
        inp.addEventListener('input', () => {
          p[k] = k === 'rot' ? inp.checked : k === 'qty' ? Math.max(1, parseInt(inp.value, 10) || 1) : inp.value;
          changed();
        });
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && i === state.parts.length - 1) { addPart(); }
        });
      });
      tr.querySelector('[data-del]').addEventListener('click', () => { state.parts.splice(i, 1); renderParts(); changed(); });
      tb.appendChild(tr);
    });
  }
  function addPart(p) {
    state.parts.push(p || { name: '', length: '', width: '', qty: 1, rot: false });
    renderParts(); changed();
    const rows = $('partsBody').rows;
    if (!p) rows[rows.length - 1].querySelector('input').focus();
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  /* ---------- settings bindings ---------- */
  function bindSettings() {
    $('sheetLength').value = state.sheet.length;
    $('sheetWidth').value = state.sheet.width;
    $('kerf').value = state.kerf;
    $('trim').value = state.trim;
    $('sheetGrain').checked = state.sheet.grain;
    $('sheetCount').value = state.sheet.count;
    document.querySelector(`input[name=mode][value=${state.sheet.mode}]`).checked = true;
    $('showCuts').checked = state.view.showCuts;
    $('showCutList').checked = state.view.showCutList;

    $('sheetLength').oninput = (e) => { state.sheet.length = e.target.value; changed(); };
    $('sheetWidth').oninput = (e) => { state.sheet.width = e.target.value; changed(); };
    $('kerf').oninput = (e) => { state.kerf = e.target.value; changed(); };
    $('trim').oninput = (e) => { state.trim = e.target.value; changed(); };
    $('sheetGrain').onchange = (e) => { state.sheet.grain = e.target.checked; renderParts(); changed(); };
    $('sheetCount').oninput = (e) => {
      state.sheet.count = Math.max(1, parseInt(e.target.value, 10) || 1);
      state.sheet.mode = 'limited';
      document.querySelector('input[name=mode][value=limited]').checked = true;
      changed();
    };
    document.querySelectorAll('input[name=mode]').forEach((r) => (r.onchange = () => { state.sheet.mode = r.value; changed(); }));
    $('showCuts').onchange = (e) => { state.view.showCuts = e.target.checked; save(); renderResult(); };
    $('showCutList').onchange = (e) => { state.view.showCutList = e.target.checked; save(); renderResult(); };
  }

  /* ---------- validation + run ---------- */
  function readInput() {
    const errs = [];
    const L = parseLen(state.sheet.length), W = parseLen(state.sheet.width);
    const kerf = parseLen(state.kerf), trim = parseLen(state.trim);
    if (!(L > 0)) errs.push('Sheet length isn\'t a valid measurement.');
    if (!(W > 0)) errs.push('Sheet width isn\'t a valid measurement.');
    if (!(kerf >= 0)) errs.push('Kerf isn\'t a valid measurement.');
    if (!(trim >= 0)) errs.push('Edge trim isn\'t a valid measurement.');
    if (L > 0 && W > 0 && trim >= 0 && (L - 2 * trim <= 0 || W - 2 * trim <= 0)) errs.push('Edge trim is larger than the sheet.');
    const parts = [];
    state.parts.forEach((p, i) => {
      const blank = !p.name && !String(p.length).trim() && !String(p.width).trim();
      if (blank) return;
      const l = parseLen(p.length), w = parseLen(p.width);
      const label = p.name || `Part ${i + 1}`;
      if (!(l > 0) || !(w > 0)) { errs.push(`${label}: length and width need valid measurements.`); return; }
      parts.push({ name: label, l, w, qty: p.qty || 1, rot: !state.sheet.grain || !!p.rot });
    });
    return { errs, input: { L, W, kerf, trim, maxSheets: state.sheet.mode === 'limited' ? state.sheet.count : Infinity, parts } };
  }

  let result = null, runTimer = null, logTimer = null;
  function changed() {
    save();
    clearTimeout(runTimer);
    runTimer = setTimeout(run, 300);
  }
  function run() {
    const { errs, input } = readInput();
    $('inputErrors').innerHTML = errs.map((e) => `<div>${esc(e)}</div>`).join('');
    if (errs.length || !input.parts.length) {
      result = null;
      renderResult(errs.length ? null : 'Add some parts to see a cutting plan.');
      return;
    }
    result = PlyOpt.optimize(input);
    renderResult();
    clearTimeout(logTimer);
    logTimer = setTimeout(() => logEvent('optimize', {
      sheet: { L: input.L, W: input.W, grain: state.sheet.grain, mode: state.sheet.mode, count: state.sheet.count },
      kerf: input.kerf, trim: input.trim,
      parts: input.parts.map((p) => ({ n: p.name, l: p.l, w: p.w, q: p.qty, r: p.rot })),
      result: Object.assign({}, result.stats, { unplaced: result.unplaced.length }),
    }), 4000);
  }

  /* ---------- rendering ---------- */
  const PALETTE = ['#e9c46a', '#a8d5ba', '#9ecae1', '#f4a6a6', '#c3b1e1', '#f7c59f', '#b5d99c', '#f2d0a9', '#a0c4ff', '#ffd6a5'];

  function renderResult(msg) {
    const sum = $('summary'), out = $('sheets');
    if (!result) { sum.innerHTML = msg ? `<p class="hint">${esc(msg)}</p>` : ''; out.innerHTML = ''; return; }
    const st = result.stats;
    const totalQty = result.sheets.reduce((a, s) => a + s.parts.length, 0);
    let html = `<div class="stats">
      <div><b>${st.sheetCount}</b><span>sheet${st.sheetCount === 1 ? '' : 's'}</span></div>
      <div><b>${st.yieldPct.toFixed(0)}%</b><span>yield</span></div>
      <div><b>${totalQty}</b><span>parts placed</span></div>
      <div><b>${st.cutCount}</b><span>cuts</span></div>
    </div>`;
    if (result.unplaced.length) {
      const counts = {};
      result.unplaced.forEach((u) => (counts[u.name] = (counts[u.name] || 0) + 1));
      const tooBig = result.unplaced.filter((u) => !u.fitsEmpty);
      html += `<div class="warn"><b>Didn't fit (${result.unplaced.length}):</b> ${Object.entries(counts).map(([n, c]) => `${esc(n)} ×${c}`).join(', ')}` +
        (tooBig.length ? `<br>${tooBig.length} of these are bigger than the sheet${state.sheet.grain ? ' (try allowing rotation)' : ''}.` : '') + '</div>';
    }
    if (result.kerf > 0) html += `<p class="hint">Measurements in the cut steps are to the <b>near side of the blade</b>; the blade (${fmt(result.kerf)}) goes into the leftover side.</p>`;
    sum.innerHTML = html;

    out.innerHTML = '';
    result.sheets.forEach((s) => out.appendChild(renderSheet(s)));
  }

  function renderSheet(s) {
    const { L, W, trim } = result;
    const wrap = document.createElement('div');
    wrap.className = 'sheet';
    const pct = (100 * s.partArea) / (L * W);
    wrap.innerHTML = `<h3>Sheet ${s.index} <span class="hint">${fmtDim(L, W)} · ${pct.toFixed(0)}% used</span></h3>`;

    const NS = 'http://www.w3.org/2000/svg';
    const pad = 2.5;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`);
    svg.setAttribute('class', 'sheet-svg');
    const el = (tag, attrs, text) => {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      if (text != null) e.textContent = text;
      svg.appendChild(e);
      return e;
    };
    svg.innerHTML = `<defs><pattern id="hatch" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="1.2" stroke="#c9b79c" stroke-width="0.35"/></pattern></defs>`;
    el('rect', { x: 0, y: 0, width: L, height: W, class: 'stock' });
    if (trim > 0) el('rect', { x: trim, y: trim, width: L - 2 * trim, height: W - 2 * trim, class: 'trimline' });

    s.offcuts.forEach((o) => {
      el('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'url(#hatch)', class: 'offcut' });
      const label = `offcut ${fmtDim(o.w, o.h)}`;
      const fs = Math.min(1.6, o.h / 3, (o.w * 0.9) / (label.length * 0.55));
      if (fs >= 0.9) el('text', { x: o.x + o.w / 2, y: o.y + o.h / 2 + fs / 3, 'font-size': fs, class: 'offcut-label' }, label);
    });

    s.parts.forEach((p) => {
      el('rect', { x: p.x, y: p.y, width: p.pw, height: p.ph, fill: PALETTE[p.pi % PALETTE.length], class: 'part' });
      const name = p.name + (p.rotated ? ' ↻' : '');
      const dims = fmtDim(p.l, p.w);
      const longest = Math.max(name.length, dims.length);
      const fs = Math.max(0.6, Math.min(2.4, p.ph / 3.2, p.pw / (longest * 0.62)));
      const cx = p.x + p.pw / 2, cy = p.y + p.ph / 2;
      if (p.ph > fs * 2.6) {
        el('text', { x: cx, y: cy - fs * 0.2, 'font-size': fs, class: 'part-name' }, name);
        el('text', { x: cx, y: cy + fs * 1.0, 'font-size': fs * 0.85, class: 'part-dim' }, dims);
      } else {
        el('text', { x: cx, y: cy + fs / 3, 'font-size': fs, class: 'part-name' }, `${name} ${dims}`);
      }
    });

    if (state.view.showCuts) {
      const k = result.kerf;
      s.cuts.forEach((c) => {
        let x1, y1, x2, y2;
        if (c.o === 'H') { x1 = c.a; x2 = c.b; y1 = y2 = c.pos + k / 2; } else { y1 = c.a; y2 = c.b; x1 = x2 = c.pos + k / 2; }
        el('line', { x1, y1, x2, y2, class: 'cutline' });
        const bx = c.o === 'H' ? x1 + 1.4 : x1, by = c.o === 'H' ? y1 : y1 + 1.4;
        el('circle', { cx: bx, cy: by, r: 1.1, class: 'cut-badge' });
        el('text', { x: bx, y: by + 0.45, 'font-size': 1.25, class: 'cut-num' }, c.n);
      });
    }
    wrap.appendChild(svg);

    if (state.view.showCutList) {
      const ol = document.createElement('ol');
      ol.className = 'cutlist';
      let pre = '';
      if (trim > 0) pre = `<li class="pre">First trim ${fmt(trim)} off every edge of the sheet.</li>`;
      ol.innerHTML = pre + s.cuts.map((c) => {
        const verb = c.o === 'H' ? 'Rip' : 'Crosscut';
        const edge = c.o === 'H' ? 'top' : 'left';
        return `<li value="${c.n}"><b>${verb}</b> the ${fmtDim(c.pieceW, c.pieceH)} piece at <b>${fmt(c.off)}</b> from its ${edge} edge</li>`;
      }).join('');
      const det = document.createElement('details');
      det.open = true;
      det.innerHTML = `<summary>Cut steps (${s.cuts.length})</summary>`;
      det.appendChild(ol);
      wrap.appendChild(det);
    }
    return wrap;
  }

  /* ---------- bulk paste ---------- */
  function bulkAdd() {
    const lines = $('bulkText').value.split('\n').map((l) => l.trim()).filter(Boolean);
    let added = 0;
    const bad = [];
    lines.forEach((line) => {
      const cells = line.split(/\t|,/).map((c) => c.trim());
      let rot = false;
      if (cells.length && /^(r|rot|rotate)$/i.test(cells[cells.length - 1])) { rot = true; cells.pop(); }
      let name = '', rest = cells;
      if (cells.length && isNaN(parseLen(cells[0]))) { name = cells[0]; rest = cells.slice(1); }
      const [l, w, q] = rest;
      if (isNaN(parseLen(l)) || isNaN(parseLen(w))) { bad.push(line); return; }
      state.parts.push({ name, length: l, width: w, qty: Math.max(1, parseInt(q, 10) || 1), rot });
      added++;
    });
    // drop empty placeholder rows
    state.parts = state.parts.filter((p) => p.name || String(p.length).trim() || String(p.width).trim());
    $('bulkText').value = bad.join('\n');
    renderParts(); changed();
    logEvent('bulk_add', { added, rejected: bad.length });
    if (bad.length) $('inputErrors').innerHTML = `<div>Couldn't read ${bad.length} line(s) — left them in the box.</div>`;
  }

  /* ---------- feedback modal ---------- */
  async function loadHistory() {
    try {
      const r = await fetch('/api/feedback');
      const list = await r.json();
      $('fbList').innerHTML = list.slice(-20).reverse().map((f) =>
        `<li><span class="tag ${esc(f.type)}">${esc(f.type)}</span> ${esc(f.text)} <span class="hint">${esc((f.ts || '').slice(0, 10))}</span></li>`).join('') || '<li class="hint">None yet.</li>';
    } catch (e) { $('fbList').innerHTML = '<li class="hint">Server not reachable — notes are queued and sent later.</li>'; }
  }
  function openModal() {
    $('modal').hidden = false; $('fbStatus').textContent = ''; $('fbText').focus();
    loadHistory(); logEvent('feedback_open');
  }
  async function sendFeedback() {
    const text = $('fbText').value.trim();
    if (!text) { $('fbStatus').textContent = 'Write something first.'; return; }
    const rec = {
      ts: new Date().toISOString(), session: SESSION,
      type: document.querySelector('input[name=fbType]:checked').value, text,
      context: $('fbAttach').checked ? { state, stats: result && result.stats, unplaced: result && result.unplaced.length, ua: navigator.userAgent } : null,
    };
    const ok = await send('/api/feedback', rec);
    $('fbText').value = '';
    $('fbStatus').textContent = ok ? 'Saved. Thanks!' : 'Server offline — saved locally, will send next time.';
    loadHistory();
  }

  /* ---------- wire up ---------- */
  $('addPart').onclick = () => addPart();
  $('bulkToggle').onclick = () => { $('bulkBox').hidden = !$('bulkBox').hidden; if (!$('bulkBox').hidden) $('bulkText').focus(); };
  $('bulkAdd').onclick = bulkAdd;
  $('clearParts').onclick = () => {
    if (!state.parts.length) return;
    state.parts = []; addPart(); logEvent('clear_parts');
  };
  $('printBtn').onclick = () => { logEvent('print'); window.print(); };
  $('helpBtn').onclick = openModal;
  $('fbCancel').onclick = () => ($('modal').hidden = true);
  $('fbSend').onclick = sendFeedback;
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('modal').hidden = true; });

  bindSettings();
  renderParts();
  run();
  flushQueue();
  logEvent('open', { parts: state.parts.length, w: innerWidth, h: innerHeight });

  window.__ply = { parseLen, fmt }; // for quick console checks
})();

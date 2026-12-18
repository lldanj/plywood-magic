/* Plywood Magic: UI, persistence, logging. */
(function () {
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'plywood.state.v1';
  const QUEUE_KEY = 'plywood.pending.v1';
  const SESSION = Math.random().toString(36).slice(2, 10);
  const startedAt = Date.now();
  const APP_VERSION = '1.2.2';
  const FEEDBACK_REPO = 'lldanj/plywood-magic-feedback';

  /* ---------- logging ---------- */
  function queue(url, rec) {
    try {
      const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
      q.push({ url, rec });
      localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-500)));
    } catch (e) { /* ignore */ }
  }
  const NO_SERVER = location.protocol === 'file:';
  async function send(url, rec) {
    if (NO_SERVER) return false;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec) });
      if (!r.ok) throw new Error(r.status);
      return true;
    } catch (e) { queue(url, rec); return false; }
  }
  async function flushQueue() {
    if (NO_SERVER) return;
    let q;
    try { q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (e) { q = []; }
    if (!q.length) return;
    localStorage.setItem(QUEUE_KEY, '[]');
    for (const { url, rec } of q) await send(url, rec);
  }
  function logEvent(event, data) {
    if (NO_SERVER) return;
    send('/api/log', { ts: new Date().toISOString(), session: SESSION, event, data: data || {} });
  }
  window.addEventListener('error', (e) => logEvent('js_error', { msg: e.message, src: e.filename, line: e.lineno }));
  window.addEventListener('pagehide', () => {
    const rec = { ts: new Date().toISOString(), session: SESSION, event: 'session_end', data: { seconds: Math.round((Date.now() - startedAt) / 1000) } };
    if (NO_SERVER) return;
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
  const uid = () => 's' + Math.random().toString(36).slice(2, 8);
  const newStock = () => ({ id: uid(), name: '', length: '96', width: '48', grain: true, mode: 'unlimited', count: 1 });
  const defaults = {
    stocks: [{ id: 's1', name: '3/4" plywood', length: '96', width: '48', grain: true, mode: 'unlimited', count: 1 }],
    kerf: '1/8', trim: '0', allow: '1/4',
    parts: [
      { name: 'Side', length: '30', width: '15 1/2', qty: 2, rot: false, stock: 's1' },
      { name: 'Shelf', length: '28 1/2', width: '15', qty: 3, rot: false, stock: 's1' },
    ],
    view: { showCuts: true, showCutList: true },
    layout: 'strip',
    breakdown: { on: false, max: '48', custom: '', tsMax: '36' },
  };
  let state;
  try { state = JSON.parse(localStorage.getItem(STORE_KEY)) || defaults; } catch (e) { state = defaults; }
  state = Object.assign({}, defaults, state);
  if (state.sheet && !(state.stocks && state.stocks.length && state.stocks !== defaults.stocks)) {
    // migrate v1 single-sheet state
    const s = state.sheet;
    state.stocks = [{ id: 's1', name: '', length: s.length, width: s.width, grain: s.grain, mode: s.mode, count: s.count }];
  }
  delete state.sheet;
  const stockById = (id) => state.stocks.find((s) => s.id === id) || state.stocks[0];
  const stockLabel = (s) => s.name.trim() || `Sheet type ${state.stocks.indexOf(s) + 1}`;
  state.parts.forEach((p) => { if (!state.stocks.some((s) => s.id === p.stock)) p.stock = state.stocks[0].id; });
  const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(state));
  const multi = () => state.stocks.length > 1;

  /* ---------- sheet types ---------- */
  function renderStocks() {
    const box = $('stocks');
    box.innerHTML = '';
    state.stocks.forEach((s, i) => {
      const d = document.createElement('div');
      d.className = 'stock-card';
      d.innerHTML = `
        <div class="stock-head">
          <input data-k="name" class="stock-name" placeholder="Sheet type ${i + 1} — e.g. 3/4 birch" value="${esc(s.name)}">
          ${multi() ? '<button class="icon" data-del title="Remove this sheet type">×</button>' : ''}
        </div>
        <div class="stock-dims">
          <label>Length (along grain)<input data-k="length" class="len" value="${esc(s.length)}"></label>
          <label>Width<input data-k="width" class="len" value="${esc(s.width)}"></label>
          <label class="check"><input type="checkbox" data-k="grain" ${s.grain ? 'checked' : ''}> Has grain</label>
        </div>
        <div class="sheet-mode">
          <span class="lbl">Sheets:</span>
          <label class="radio"><input type="radio" name="mode-${s.id}" value="unlimited" ${s.mode !== 'limited' ? 'checked' : ''}> As many as needed</label>
          <label class="radio"><input type="radio" name="mode-${s.id}" value="limited" ${s.mode === 'limited' ? 'checked' : ''}> Only <input data-k="count" type="number" min="1" class="num" value="${s.count}"> sheet(s)</label>
        </div>`;
      d.querySelectorAll('[data-k]').forEach((inp) => {
        const k = inp.dataset.k;
        inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
          if (k === 'grain') { s.grain = inp.checked; renderParts(); }
          else if (k === 'count') {
            s.count = Math.max(1, parseInt(inp.value, 10) || 1);
            s.mode = 'limited';
            d.querySelector('input[value=limited]').checked = true;
          } else { s[k] = inp.value; if (k === 'name') refreshStockSelects(); }
          changed();
        });
      });
      d.querySelectorAll('input[type=radio]').forEach((r) => r.addEventListener('change', () => { s.mode = r.value; changed(); }));
      const del = d.querySelector('[data-del]');
      if (del) del.onclick = () => removeStock(s);
      box.appendChild(d);
    });
    refreshStockSelects();
  }
  function stockOptions(sel) {
    return state.stocks.map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(stockLabel(s))}</option>`).join('');
  }
  function refreshStockSelects() {
    document.querySelectorAll('select.stock-sel').forEach((sel) => {
      const v = sel.value;
      sel.innerHTML = stockOptions(v);
    });
    const b = $('bulkStock');
    const v = b.value || state.stocks[0].id;
    b.innerHTML = stockOptions(v);
    $('bulkStockWrap').hidden = !multi();
  }
  function addStock() {
    const s = newStock();
    state.stocks.push(s);
    renderStocks(); renderParts(); changed();
    document.querySelector('#stocks .stock-card:last-child .stock-name').focus();
    logEvent('add_stock', { count: state.stocks.length });
  }
  function removeStock(s) {
    state.stocks = state.stocks.filter((x) => x !== s);
    const moved = state.parts.filter((p) => p.stock === s.id);
    moved.forEach((p) => (p.stock = state.stocks[0].id));
    renderStocks(); renderParts(); changed();
    if (moved.length) $('inputErrors').innerHTML = `<div class="note">${moved.length} part(s) moved to “${esc(stockLabel(state.stocks[0]))}”.</div>`;
  }

  /* ---------- parts table ---------- */
  function renderParts() {
    $('partsHead').innerHTML = `<tr><th>Name</th><th>Length</th><th>Width</th><th>Qty</th>${multi() ? '<th>Sheet</th>' : ''}<th title="Allow the part to be turned 90° (ignores grain)">Rotate</th><th></th></tr>`;
    $('partsTable').classList.toggle('multi', multi());
    const tb = $('partsBody');
    tb.innerHTML = '';
    state.parts.forEach((p, i) => {
      const st = stockById(p.stock);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><input data-k="name" value="${esc(p.name)}" placeholder="Part ${i + 1}"></td>
        <td><input data-k="length" class="len" value="${esc(p.length)}"></td>
        <td><input data-k="width" class="len" value="${esc(p.width)}"></td>
        <td><input data-k="qty" type="number" min="1" class="num" value="${p.qty}"></td>
        ${multi() ? `<td><select data-k="stock" class="stock-sel">${stockOptions(st.id)}</select></td>` : ''}
        <td class="c"><input data-k="rot" type="checkbox" ${p.rot || !st.grain ? 'checked' : ''} ${st.grain ? '' : 'disabled title="This sheet type has no grain"'}></td>
        <td><button class="icon" data-del="${i}" title="Remove">×</button></td>`;
      tr.querySelectorAll('[data-k]').forEach((inp) => {
        const k = inp.dataset.k;
        inp.addEventListener(k === 'rot' || k === 'stock' ? 'change' : 'input', () => {
          if (k === 'rot') p.rot = inp.checked;
          else if (k === 'qty') p.qty = Math.max(1, parseInt(inp.value, 10) || 1);
          else if (k === 'stock') { p.stock = inp.value; renderParts(); }
          else p[k] = inp.value;
          changed();
        });
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && i === state.parts.length - 1) addPart();
        });
      });
      tr.querySelector('[data-del]').addEventListener('click', () => { state.parts.splice(i, 1); renderParts(); changed(); });
      tb.appendChild(tr);
    });
  }
  function addPart() {
    const last = state.parts[state.parts.length - 1];
    state.parts.push({ name: '', length: '', width: '', qty: 1, rot: false, stock: last ? last.stock : state.stocks[0].id });
    renderParts(); changed();
    const rows = $('partsBody').rows;
    rows[rows.length - 1].querySelector('input').focus();
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  /* ---------- settings bindings ---------- */
  function bindSettings() {
    $('jobName').value = state.jobName || '';
    $('jobName').oninput = (e) => { state.jobName = e.target.value; save(); };
    $('kerf').value = state.kerf;
    $('trim').value = state.trim;
    $('allow').value = state.allow == null ? '1/4' : state.allow;
    $('showCuts').checked = state.view.showCuts;
    $('showCutList').checked = state.view.showCutList;
    $('kerf').oninput = (e) => { state.kerf = e.target.value; changed(); };
    $('trim').oninput = (e) => { state.trim = e.target.value; changed(); };
    $('allow').oninput = (e) => { state.allow = e.target.value; changed(); };
    const bd = state.breakdown;
    $('bdOn').checked = bd.on;
    $('bdMax').value = bd.max;
    $('bdCustom').value = bd.custom || '';
    if (bd.tsMax == null) bd.tsMax = '36';
    $('tsMax').value = bd.tsMax;
    $('tsMax').oninput = (e) => { bd.tsMax = e.target.value; changed(); };
    const syncBd = () => { $('bdOpts').classList.toggle('off', !bd.on); $('bdCustom').hidden = bd.max !== 'custom'; };
    syncBd();
    $('bdOn').onchange = (e) => { bd.on = e.target.checked; syncBd(); changed(); };
    $('bdMax').onchange = (e) => { bd.max = e.target.value; syncBd(); if (bd.max === 'custom') $('bdCustom').focus(); changed(); };
    $('bdCustom').oninput = (e) => { bd.custom = e.target.value; changed(); };
    $('showCuts').onchange = (e) => { state.view.showCuts = e.target.checked; save(); renderResult(); };
    $('showCutList').onchange = (e) => { state.view.showCutList = e.target.checked; save(); renderResult(); };
  }

  /* ---------- validation + run ---------- */
  function readInput() {
    const errs = [];
    const kerf = parseLen(state.kerf), trim = parseLen(state.trim);
    if (!(kerf >= 0)) errs.push('Kerf isn\'t a valid measurement.');
    if (!(trim >= 0)) errs.push('Edge trim isn\'t a valid measurement.');
    const allow = String(state.allow == null ? '1/4' : state.allow).trim() === '' ? 0 : parseLen(state.allow == null ? '1/4' : state.allow);
    if (!(allow >= 0)) errs.push('Trim allowance isn\'t a valid measurement.');
    let bdMax = null, tsMax = null;
    if (state.breakdown.on) {
      const b = state.breakdown;
      bdMax = b.max === 'custom' ? parseLen(b.custom) : parseFloat(b.max);
      if (!(bdMax > 0)) { errs.push('Breakdown saw: enter its longest cut.'); bdMax = null; }
      tsMax = String(b.tsMax == null ? '' : b.tsMax).trim() === '' ? 36 : parseLen(b.tsMax);
      if (!(tsMax > 0)) { errs.push('Table saw: enter the widest piece it can take.'); tsMax = null; }
    }
    const notes = [];
    const groups = state.stocks.map((s) => ({
      stock: s, label: stockLabel(s),
      input: { L: parseLen(s.length), W: parseLen(s.width), kerf, trim, allow, maxSheets: s.mode === 'limited' ? s.count : Infinity, parts: [] },
    }));
    state.parts.forEach((p, i) => {
      const blank = !p.name && !String(p.length).trim() && !String(p.width).trim();
      if (blank) return;
      const l = parseLen(p.length), w = parseLen(p.width);
      const label = p.name || `Part ${i + 1}`;
      if (!(l > 0) || !(w > 0)) { errs.push(`${label}: length and width need valid measurements.`); return; }
      const g = groups.find((x) => x.stock.id === p.stock) || groups[0];
      g.input.parts.push({ name: label, l, w, qty: p.qty || 1, rot: !g.stock.grain || !!p.rot });
    });
    const used = groups.filter((g) => g.input.parts.length);
    used.forEach((g) => {
      const { L, W } = g.input;
      if (!(L > 0) || !(W > 0)) errs.push(`${g.label}: sheet length and width need valid measurements.`);
      else if (trim >= 0 && (L - 2 * trim <= 0 || W - 2 * trim <= 0)) errs.push(`${g.label}: edge trim is larger than the sheet.`);
      else if (bdMax) {
        const shortSide = Math.min(L, W) - 2 * trim;
        if (bdMax + 1e-6 < shortSide) notes.push(`${g.label}: your breakdown saw (${fmt(bdMax)}) can't cut across this ${fmtDim(L, W)} sheet, so it's planned for the table saw only.`);
        else { g.input.bdMax = bdMax; g.input.tsMax = tsMax; }
      }
    });
    return { errs, notes, groups: used };
  }

  let results = null, runTimer = null, logTimer = null;
  function changed() {
    save();
    clearTimeout(runTimer);
    runTimer = setTimeout(run, 300);
  }
  function run() {
    const { errs, notes, groups } = readInput();
    $('inputErrors').innerHTML = errs.map((e) => `<div>${esc(e)}</div>`).join('') + (notes || []).map((n) => `<div class="note">${esc(n)}</div>`).join('');
    if (errs.length || !groups.length) {
      results = null;
      renderResult(errs.length ? null : 'Add some parts to see a cutting plan.');
      return;
    }
    const budget = Math.max(100, Math.round(220 / groups.length));
    results = groups.map((g) => {
      const both = {
        strip: PlyOpt.optimize(Object.assign({ budgetMs: budget, mode: 'strip' }, g.input)),
        yield: PlyOpt.optimize(Object.assign({ budgetMs: budget, mode: 'yield' }, g.input)),
      };
      return { label: g.label, stock: g.stock, input: g.input, both, res: both[state.layout] || both.strip };
    });
    renderResult();
    // Snapshot now: by the time the debounced log fires, `results` may have changed or been cleared.
    const snapshot = {
      kerf: groups[0].input.kerf, trim: groups[0].input.trim, allow: groups[0].input.allow, layout: state.layout,
      breakdown: state.breakdown.on ? (groups[0].input.bdMax || 'n/a') : null,
      stocks: groups.map((g, gi) => ({
        label: g.label, L: g.input.L, W: g.input.W, grain: g.stock.grain, mode: g.stock.mode, count: g.stock.count,
        parts: g.input.parts.map((p) => ({ n: p.name, l: p.l, w: p.w, q: p.qty, r: p.rot })),
        result: Object.assign({}, results[gi].res.stats, { unplaced: results[gi].res.unplaced.length }),
        alt: (({ sheetCount, setups, cutCount }) => ({ sheetCount, setups, cutCount }))(results[gi].both[state.layout === 'strip' ? 'yield' : 'strip'].stats),
      })),
    };
    clearTimeout(logTimer);
    logTimer = setTimeout(() => logEvent('optimize', snapshot), 4000);
  }

  /* ---------- rendering ---------- */
  const PALETTE = ['#e9c46a', '#a8d5ba', '#9ecae1', '#f4a6a6', '#c3b1e1', '#f7c59f', '#b5d99c', '#f2d0a9', '#a0c4ff', '#ffd6a5'];

  /* size sheet drawings so the first one fits in the visible part of the results panel */
  const VIEW_OPTS = document.querySelector('.view-opts');
  const wideMQ = window.matchMedia('screen and (min-width: 961px)');
  function fitSheets() {
    const panel = document.querySelector('.panel.results');
    const svg = panel && panel.querySelector('.sheet-svg');
    if (!svg || !wideMQ.matches) { if (panel) panel.style.removeProperty('--sheet-h'); return; }
    const top = svg.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
    panel.style.setProperty('--sheet-h', Math.max(240, panel.clientHeight - top - 16) + 'px');
  }
  window.addEventListener('resize', fitSheets);
  if (window.ResizeObserver) new ResizeObserver(() => fitSheets()).observe(document.querySelector('.panel.results'));

  function renderResult(msg) {
    const sum = $('summary'), out = $('sheets');
    if (!results) { sum.innerHTML = msg ? `<p class="hint">${esc(msg)}</p>` : ''; out.innerHTML = ''; return; }
    const tot = { track: 0, sheets: 0, part: 0, stock: 0, placed: 0, cuts: 0, unplaced: 0, setups: 0 };
    results.forEach(({ res }) => {
      tot.sheets += res.stats.sheetCount; tot.part += res.stats.partArea; tot.stock += res.stats.stockArea;
      tot.cuts += res.stats.cutCount; tot.unplaced += res.unplaced.length; tot.setups += res.stats.setups; tot.track += res.stats.breakdownCuts;
      tot.placed += res.sheets.reduce((a, s) => a + s.parts.length, 0);
    });
    let html = `<div class="stats">
      <div><b>${tot.sheets}</b><span>sheet${tot.sheets === 1 ? '' : 's'}</span></div>
      <div><b>${tot.stock ? ((100 * tot.part) / tot.stock).toFixed(0) : 0}%</b><span>yield</span></div>
      <div><b>${tot.placed}</b><span>parts placed</span></div>
      <div><b>${tot.cuts}</b><span>cuts</span></div>
      <div title="Times you change the rip fence or crosscut stop"><b>${tot.setups}</b><span>setups</span></div>
      ${results.some((r) => r.res.bdMax) ? `<div title="Cuts made with the track / circular saw"><b>${tot.track}</b><span>track cuts</span></div>` : ''}
    </div>`;
    html += layoutChooser();
    if (results.length > 1) {
      html += '<ul class="by-stock">' + results.map(({ label, res }) =>
        `<li><b>${esc(label)}</b>: ${res.stats.sheetCount} sheet${res.stats.sheetCount === 1 ? '' : 's'} of ${fmtDim(res.L, res.W)}, ${res.stats.yieldPct.toFixed(0)}% yield${res.unplaced.length ? `, <span class="bad">${res.unplaced.length} didn't fit</span>` : ''}</li>`).join('') + '</ul>';
    }
    const k = results[0].res.kerf;
    sum.innerHTML = html;
    sum.querySelector('.stats').appendChild(VIEW_OPTS); // the show-cuts boxes sit at the end of the summary row

    out.innerHTML = '';
    results.forEach(({ label, stock, res }) => {
      const sec = document.createElement('section');
      sec.className = 'stock-result';
      let h = results.length > 1 ? `<h2 class="stock-title">${esc(label)} <span class="hint">${fmtDim(res.L, res.W)}</span></h2>` : '';
      if (res.unplaced.length) {
        const counts = {};
        res.unplaced.forEach((u) => (counts[u.name] = (counts[u.name] || 0) + 1));
        const tooBig = res.unplaced.filter((u) => !u.fitsEmpty);
        h += `<div class="warn"><b>Didn't fit on ${esc(label)} (${res.unplaced.length}):</b> ${Object.entries(counts).map(([n, c]) => `${esc(n)} ×${c}`).join(', ')}` +
          (tooBig.length ? `<br>${tooBig.length} of these are bigger than the sheet${stock.grain ? ' (try allowing rotation)' : ''}.` : '') + '</div>';
      }
      sec.innerHTML = h;
      res.sheets.forEach((s) => sec.appendChild(renderSheet(s, res, label, results.length > 1)));
      if (state.view.showCutList) sec.appendChild(renderSequence(res));
      out.appendChild(sec);
    });
    out.querySelectorAll('input[name=layout]').forEach((r) => (r.onchange = () => setLayout(r.value)));
    $('summary').querySelectorAll('input[name=layout]').forEach((r) => (r.onchange = () => setLayout(r.value)));
    if (k > 0) out.insertAdjacentHTML('beforeend', `<p class="hint blade-note">Measurements in the cut steps are to the <b>near side of the blade</b>; the blade (${fmt(k)}) goes into the leftover side.</p>`);
    fitSheets();
  }

  function setLayout(v) {
    state.layout = v;
    save();
    results.forEach((r) => (r.res = r.both[v]));
    renderResult();
    logEvent('layout_choice', { layout: v });
  }

  function layoutChooser() {
    const sum = (mode) => results.reduce((a, r) => {
      const st = r.both[mode].stats;
      a.sheets += st.sheetCount; a.setups += st.setups; a.track += st.breakdownCuts; a.cuts += st.cutCount; a.unplaced += r.both[mode].unplaced.length;
      return a;
    }, { sheets: 0, setups: 0, cuts: 0, unplaced: 0, track: 0 });
    const S = sum('strip'), Y = sum('yield');
    const bdOn = results.some((r) => r.res.bdMax);
    const line = (t) => `${t.sheets} sheet${t.sheets === 1 ? '' : 's'}${bdOn ? ` · ${t.track} track cut${t.track === 1 ? '' : 's'}` : ''} · ${t.setups} setup${t.setups === 1 ? '' : 's'} · ${t.cuts} cuts${t.unplaced ? ` · <span class="bad">${t.unplaced} don't fit</span>` : ''}`;
    // Best: fits more, then fewer sheets, then fewer track-saw cuts, then fewer setups
    const rank = (t) => [t.unplaced, t.sheets, t.track + t.setups, t.track];
    const d = rank(Y).map((v, i) => v - rank(S)[i]).find((v) => v !== 0) || 0;
    const yieldBetter = d < 0;
    const why = (a, b) => (a.unplaced !== b.unplaced || a.sheets !== b.sheets ? 'saves material' : a.track + a.setups !== b.track + b.setups ? 'less work' : a.track !== b.track ? 'fewer track cuts' : 'recommended');
    const tagS = !yieldBetter ? ` <span class="tag rec">${why(S, Y)}</span>` : '';
    const tagY = yieldBetter ? ` <span class="tag rec">${why(Y, S)}</span>` : '';
    return `<div class="layouts">
      <label class="radio ${state.layout === 'strip' ? 'on' : ''}" title="Rip the sheet into strips, then crosscut the parts from them. Fewer saw setups."><input type="radio" name="layout" value="strip" ${state.layout === 'strip' ? 'checked' : ''}>
        <span><b>Strip cutting</b>${tagS}<br><span class="hint">${line(S)}</span></span></label>
      <label class="radio ${state.layout === 'yield' ? 'on' : ''}" title="Tightest packing: uses the least material, but needs more saw setups."><input type="radio" name="layout" value="yield" ${state.layout === 'yield' ? 'checked' : ''}>
        <span><b>Max yield</b>${tagY}<br><span class="hint">${line(Y)}</span></span></label>
    </div>`;
  }

  function cutText(c, multiSheet) {
    const verb = c.o === 'H' ? 'Rip' : 'Crosscut';
    const edge = c.o === 'H' ? 'top' : 'left';
    const what = c.pieceW >= 0 ? `the ${fmtDim(c.pieceW, c.pieceH)} piece` : 'the piece';
    return `${multiSheet ? `<span class="sh">Sheet ${c.sheet}</span> ` : ''}${c.panel ? `<span class="sh">${c.panel}</span> ` : ''}<b>${verb}</b> ${what} at <b>${fmt(c.off)}</b> from its ${edge} edge`;
  }

  function renderSequence(res) {
    const det = document.createElement('details');
    det.open = true;
    det.className = 'sequence';
    const multiSheet = res.sheets.length > 1;
    const st = res.stats;
    det.innerHTML = `<summary>Cut order: ${st.cutCount} cuts, ${st.setups} saw setup${st.setups === 1 ? '' : 's'}${st.breakdownCuts ? `, ${st.breakdownCuts} track-saw cut${st.breakdownCuts === 1 ? '' : 's'}` : ''}</summary>`;
    const body = document.createElement('div');
    let html = res.trim > 0 ? `<p class="pre">First trim ${fmt(res.trim)} off every edge of each sheet.</p>` : '';
    let setupNo = 0, prevKey = null, prevUnit = null;
    const names = {};
    res.sheets.forEach((sh) => sh.parts.forEach((p) => { names[p.pi] = names[p.pi] || { name: p.name, n: 0 }; }));
    res.sheets.forEach((sh) => sh.parts.forEach((p) => names[p.pi].n++));
    const seq = res.sequence;
    seq.forEach((g, gi) => {
      let title;
      if (g.type === 'breakdown') {
        title = `Track / circular saw${res.tsMax && isFinite(res.tsMax) ? `: pieces wider than ${fmt(res.tsMax)}` : ''}`;
        prevUnit = null;
      } else {
        if (g.panels && g.unit !== prevUnit) {
          // one heading per batch of panels: every panel in the batch holds the same kind of parts
          const letters = [];
          for (let j = gi; j < seq.length && seq[j].unit === g.unit; j++) (seq[j].panels || []).forEach((l) => { if (!letters.includes(l)) letters.push(l); });
          const what = (g.parts || []).map((pi) => names[pi] && names[pi].name).filter(Boolean).join(' + ');
          html += `<h4 class="panel-head">Panel${letters.length > 1 ? 's' : ''} ${letters.join(', ')}${what ? ` <span class="hint">${esc(what)}</span>` : ''}</h4>`;
        }
        prevUnit = g.unit;
        const key = g.type + g.value;
        const what = g.type === 'rip' ? `rip fence at ${fmt(g.value)}` : `crosscut stop at ${fmt(g.value)}`;
        title = key === prevKey ? `Same setting: ${what}` : `Setup ${++setupNo}: ${what}`;
        prevKey = key;
      }
      html += `<div class="setup ${g.type}"><h4>${title} <span class="hint">${g.cuts.length} cut${g.cuts.length === 1 ? '' : 's'}</span></h4><ol class="cutlist">` +
        g.cuts.map((c) => `<li value="${c.n}">${cutText(c, multiSheet)}</li>`).join('') + '</ol></div>';
    });
    body.innerHTML = html;
    det.appendChild(body);
    return det;
  }

  function renderSheet(s, res, label, showLabel, opts) {
    opts = opts || { cuts: state.view.showCuts };
    const { L, W, trim } = res;
    const wrap = document.createElement('div');
    wrap.className = 'sheet';
    const pct = (100 * s.partArea) / (L * W);
    wrap.innerHTML = `<h3>${showLabel ? esc(label) + ' — ' : ''}Sheet ${s.index} of ${res.sheets.length} <span class="hint">${fmtDim(L, W)} · ${pct.toFixed(0)}% used</span></h3>`;

    const NS = 'http://www.w3.org/2000/svg';
    const pad = 2.5;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`);
    svg.setAttribute('class', 'sheet-svg');
    const el = (tag, attrs, text) => {
      const e = document.createElementNS(NS, tag);
      for (const a in attrs) e.setAttribute(a, attrs[a]);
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
      const text = `offcut ${fmtDim(o.w, o.h)}`;
      const fs = Math.min(1.6, o.h / 3, (o.w * 0.9) / (text.length * 0.55));
      if (fs >= 0.9) el('text', { x: o.x + o.w / 2, y: o.y + o.h / 2 + fs / 3, 'font-size': fs, class: 'offcut-label' }, text);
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

    if (opts.cuts) {
      const k = res.kerf;
      s.cuts.forEach((c) => {
        let x1, y1, x2, y2;
        if (c.o === 'H') { x1 = c.a; x2 = c.b; y1 = y2 = c.pos + k / 2; } else { y1 = c.a; y2 = c.b; x1 = x2 = c.pos + k / 2; }
        el('line', { x1, y1, x2, y2, class: 'cutline' + (c.bd ? ' bd' : '') });
        const bx = c.o === 'H' ? x1 + 1.4 : x1, by = c.o === 'H' ? y1 : y1 + 1.4;
        el('circle', { cx: bx, cy: by, r: 1.1, class: 'cut-badge' + (c.bd ? ' bd' : '') });
        el('text', { x: bx, y: by + 0.45, 'font-size': 1.25, class: 'cut-num' }, c.n);
      });
    }
    (s.panels || []).forEach((pn) => {
      const r = Math.min(1.5, pn.w / 6, pn.h / 6);
      if (r < 0.6) return;
      el('circle', { cx: pn.x + r + 0.4, cy: pn.y + pn.h - r - 0.4, r, class: 'panel-badge' });
      el('text', { x: pn.x + r + 0.4, y: pn.y + pn.h - r - 0.4 + r * 0.42, 'font-size': r * 1.2, class: 'panel-letter' }, pn.letter);
    });
    wrap.appendChild(svg);

    return wrap;
  }

  /* ---------- full cut list (report view) ---------- */
  function openCutList() {
    if (!results) {
      $('inputErrors').innerHTML = '<div>There is no plan yet — add parts or fix the inputs first.</div>';
      return;
    }
    const title = (state.jobName || '').trim() || 'Cut list';
    const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    const { kerf, trim } = results[0].res;
    const multiStock = results.length > 1;
    let h = `<header class="rep-head"><h1>${esc(title)}</h1>
      <div class="hint">${date} · Blade kerf ${fmt(kerf)} · Edge trim ${trim > 0 ? fmt(trim) + ' each side' : 'none (factory edges kept)'} · Trim allowance ${results[0].res.allow > 0 ? fmt(results[0].res.allow) : 'none (exact fit)'}
        · ${state.layout === 'strip' ? 'Strip cutting' : 'Max yield'}${results[0].res.bdMax ? ` · Track saw cuts up to ${isFinite(results[0].res.bdMax) ? fmt(results[0].res.bdMax) : 'any length'}${results[0].res.tsMax && isFinite(results[0].res.tsMax) ? ` · Table saw takes pieces up to ${fmt(results[0].res.tsMax)} wide` : ''}` : ''}</div></header>`;

    const missing = results.reduce((a, r) => a + r.res.unplaced.length, 0);
    if (missing) h += `<div class="warn"><b>${missing} part${missing === 1 ? '' : 's'} didn't fit</b> — see the Parts table.</div>`;

    h += `<h2>Materials</h2><table class="rep"><thead><tr><th>Sheet type</th><th>Size</th><th>Grain</th><th>Sheets</th><th>Yield</th><th>Saw setups</th></tr></thead><tbody>` +
      results.map(({ label, stock, res }) => `<tr><td>${esc(label)}</td><td>${fmtDim(res.L, res.W)}</td>
        <td>${stock.grain ? 'Along length' : 'None'}</td>
        <td><b>${res.stats.sheetCount}</b>${stock.mode === 'limited' ? ` <span class="hint">(limit ${stock.count})</span>` : ''}</td>
        <td>${res.stats.yieldPct.toFixed(0)}%</td><td>${res.stats.setups}</td></tr>`).join('') + '</tbody></table>';

    h += `<h2>Parts</h2><table class="rep"><thead><tr><th></th><th>Part</th><th class="n">Qty</th><th>Length × Width</th>${multiStock ? '<th>Sheet type</th>' : ''}<th>Rotate OK</th><th>Cut from</th></tr></thead><tbody>`;
    results.forEach(({ label, input, res }) => {
      input.parts.forEach((p, pi) => {
        const on = new Map();
        res.sheets.forEach((s) => s.parts.forEach((q) => { if (q.pi === pi) on.set(s.index, (on.get(s.index) || 0) + 1); }));
        const miss = res.unplaced.filter((u) => u.pi === pi).length;
        const where = [...on.entries()].map(([i, c]) => `sheet ${i}${c > 1 ? ` (×${c})` : ''}`).join(', ');
        h += `<tr><td><span class="swatch" style="background:${PALETTE[pi % PALETTE.length]}"></span></td>
          <td>${esc(p.name)}</td><td class="n">${p.qty}</td><td>${fmtDim(p.l, p.w)}</td>
          ${multiStock ? `<td>${esc(label)}</td>` : ''}<td>${p.rot ? 'Yes' : '—'}</td>
          <td>${where}${miss ? ` <span class="bad">${miss} didn't fit</span>` : ''}</td></tr>`;
      });
    });
    h += '</tbody></table>';

    const body = $('reportBody');
    body.innerHTML = h;
    results.forEach(({ label, res }) => {
      res.sheets.forEach((s) => {
        const block = renderSheet(s, res, label, multiStock, { cuts: true });
        block.classList.add('rep-sheet');
        const counts = {};
        s.parts.forEach((p) => (counts[p.name] = (counts[p.name] || 0) + 1));
        const keep = s.offcuts.filter((o) => Math.min(o.w, o.h) >= 3).sort((a, b) => b.w * b.h - a.w * a.h);
        const extra = document.createElement('div');
        extra.className = 'rep-extra';
        extra.innerHTML = `<div><b>Parts on this sheet:</b> ${Object.entries(counts).map(([n, c]) => `${esc(n)} ×${c}`).join(', ')}</div>` +
          (keep.length ? `<div><b>Offcuts:</b> ${keep.map((o) => fmtDim(o.w, o.h)).join(', ')}</div>` : '');
        block.appendChild(extra);
        body.appendChild(block);
      });
      const seq = renderSequence(res);
      seq.classList.add('rep-seq');
      if (multiStock) seq.querySelector('summary').textContent = `${label}: ` + seq.querySelector('summary').textContent;
      body.appendChild(seq);
    });

    document.body.classList.add('report-mode');
    $('report').hidden = false;
    window.scrollTo(0, 0);
    logEvent('cut_list_open', {
      sheets: results.reduce((a, r) => a + r.res.stats.sheetCount, 0),
      stockTypes: results.length, unplaced: missing, named: !!(state.jobName || '').trim(),
    });
  }
  function closeCutList() {
    document.body.classList.remove('report-mode');
    $('report').hidden = true;
  }

  /* ---------- bulk paste ---------- */
  function bulkAdd() {
    const lines = $('bulkText').value.split('\n').map((l) => l.trim()).filter(Boolean);
    const stock = $('bulkStock').value || state.stocks[0].id;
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
      state.parts.push({ name, length: l, width: w, qty: Math.max(1, parseInt(q, 10) || 1), rot, stock });
      added++;
    });
    state.parts = state.parts.filter((p) => p.name || String(p.length).trim() || String(p.width).trim());
    $('bulkText').value = bad.join('\n');
    renderParts(); changed();
    logEvent('bulk_add', { added, rejected: bad.length });
    if (bad.length) $('inputErrors').innerHTML = `<div>Couldn't read ${bad.length} line(s) — left them in the box.</div>`;
  }

  /* ---------- feedback modal ---------- */
  async function loadHistory() {
    if (NO_SERVER) { $('fbList').innerHTML = '<li class="hint">No local copies when the app is opened as a file. See all notes on GitHub (link above).</li>'; return; }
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
  function contextSummary() {
    const lines = [`- App version: ${APP_VERSION}`];
    lines.push(`- Layout: ${state.layout === 'strip' ? 'strip cutting' : 'max yield'}; breakdown: ${state.breakdown.on ? (state.breakdown.max === 'custom' ? state.breakdown.custom : state.breakdown.max + '"') : 'off'}`);
    lines.push(`- Kerf ${state.kerf}, edge trim ${state.trim}, trim allowance ${state.allow}`);
    state.stocks.forEach((st) => lines.push(`- Sheet type "${stockLabel(st)}": ${st.length} × ${st.width}, ${st.grain ? 'grain' : 'no grain'}, ${st.mode === 'limited' ? 'limit ' + st.count : 'as many as needed'}`));
    const parts = state.parts.filter((p) => p.name || p.length);
    lines.push(`- Parts (${parts.length}): ` + parts.slice(0, 40).map((p) => `${p.name || '?'} ${p.length} × ${p.width} ×${p.qty}${p.rot ? ' r' : ''}${multi() ? ' [' + stockLabel(stockById(p.stock)) + ']' : ''}`).join('; ') + (parts.length > 40 ? '; …' : ''));
    if (results) results.forEach((r) => lines.push(`- Result "${r.label}": ${r.res.stats.sheetCount} sheet(s), ${r.res.stats.yieldPct.toFixed(0)}% yield, ${r.res.stats.setups} setups, ${r.res.stats.cutCount} cuts, ${r.res.unplaced.length} didn't fit`));
    lines.push(`- Browser: ${navigator.userAgent}`);
    return lines.join('\n');
  }

  function githubIssueUrl(type, text, withContext) {
    const title = `[${type}] ${text.replace(/\s+/g, ' ').slice(0, 70)}${text.length > 70 ? '…' : ''}`;
    let body = text;
    if (withContext) body += `\n\n---\n<details><summary>App details</summary>\n\n${contextSummary()}\n\n</details>`;
    if (body.length > 6000) body = body.slice(0, 6000) + '\n…(trimmed)';
    const label = { bug: 'bug', idea: 'idea', question: 'question' }[type];
    return `https://github.com/${FEEDBACK_REPO}/issues/new?` + new URLSearchParams(Object.assign({ title, body }, label ? { labels: label } : {})).toString();
  }

  async function sendFeedback() {
    const text = $('fbText').value.trim();
    if (!text) { $('fbStatus').textContent = 'Write something first.'; return; }
    const rec = {
      ts: new Date().toISOString(), session: SESSION,
      type: document.querySelector('input[name=fbType]:checked').value, text,
      context: $('fbAttach').checked ? { state, results: results && results.map((r) => ({ label: r.label, stats: r.res.stats, unplaced: r.res.unplaced.length })), ua: navigator.userAgent } : null,
    };
    window.open(githubIssueUrl(rec.type, text, $('fbAttach').checked), '_blank', 'noopener');
    logEvent('feedback_github', { type: rec.type });
    let saved = false;
    if (!NO_SERVER) { saved = await send('/api/feedback', rec); loadHistory(); }
    $('fbText').value = '';
    $('fbStatus').innerHTML = `GitHub opened in a new tab: click <b>Create</b> there to send it.${saved ? ' A copy is saved on this computer too.' : ''}`;
  }

  /* ---------- wire up ---------- */
  $('addPart').onclick = () => addPart();
  $('bulkToggle').onclick = () => { $('bulkBox').hidden = !$('bulkBox').hidden; if (!$('bulkBox').hidden) $('bulkText').focus(); };
  $('bulkAdd').onclick = bulkAdd;
  $('clearParts').onclick = () => {
    if (!state.parts.length) return;
    state.parts = []; addPart(); logEvent('clear_parts');
  };
  $('printBtn').onclick = () => { logEvent('print', { view: document.body.classList.contains('report-mode') ? 'cutlist' : 'editor' }); window.print(); };
  $('cutListBtn').onclick = openCutList;
  $('reportBack').onclick = closeCutList;
  $('reportPrint').onclick = () => { logEvent('print', { view: 'cutlist' }); window.print(); };
  $('helpBtn').onclick = openModal;
  $('fbCancel').onclick = () => ($('modal').hidden = true);
  $('fbSend').onclick = sendFeedback;
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('modal').hidden = true; });

  /* ---------- updates ---------- */
  const REPO = 'lldanj/plywood-magic';
  const UPD_KEY = 'plywood.update.v1';
  const DOWNLOAD_URL = `https://github.com/${REPO}/releases/latest/download/plywood-magic.zip`;
  const verNum = (v) => String(v || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  function cmpVer(a, b) {
    const pa = verNum(a), pb = verNum(b);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
  }
  function updState() { try { return JSON.parse(localStorage.getItem(UPD_KEY) || '{}'); } catch (e) { return {}; } }
  function saveUpd(st) { localStorage.setItem(UPD_KEY, JSON.stringify(st)); }

  function showBanner(kind, html, opts) {
    opts = opts || {};
    const b = $('updBanner');
    b.className = 'upd-banner ' + kind;
    $('updText').innerHTML = html;
    $('updNotes').hidden = !opts.notes;
    if (opts.notes) $('updNotes').href = opts.notes;
    $('updBtn').hidden = !opts.update;
    $('updBtn').disabled = false;
    $('updLater').hidden = !opts.later;
    $('updClose').hidden = !!opts.later || kind === 'working';
    b.hidden = false;
  }
  function hideBanner() { $('updBanner').hidden = true; }

  async function fetchLatest() {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('GitHub answered ' + r.status);
    const j = await r.json();
    return { tag: j.tag_name, url: j.html_url, name: j.name || j.tag_name };
  }

  let latest = null;
  async function checkForUpdate(manual) {
    const st = updState();
    try {
      if (!manual && st.checked && Date.now() - st.checked < 3600e3 && st.latest) latest = st.latest;
      else {
        latest = await fetchLatest();
        st.checked = Date.now(); st.latest = latest; saveUpd(st);
      }
    } catch (e) {
      if (manual) showBanner('error', `Couldn't check for updates (${esc(e.message)}). Are you online?`);
      return;
    }
    if (cmpVer(latest.tag, APP_VERSION) > 0) {
      if (!manual && st.snoozeTag === latest.tag && Date.now() < (st.snoozeUntil || 0)) return;
      showBanner('avail', `<b>A new version of Plywood Magic is available:</b> ${esc(latest.tag.replace(/^v/, ''))} (you have ${APP_VERSION}).`,
        { notes: latest.url, update: true, later: true });
      if (!manual) logEvent('update_available', { from: APP_VERSION, to: latest.tag });
    } else if (manual) {
      showBanner('ok', `You have the latest version (${APP_VERSION}).`);
    }
  }

  /* release files, straight from GitHub (both endpoints allow cross-origin reads) */
  async function releaseTree(tag) {
    const r = await fetch(`https://api.github.com/repos/${REPO}/git/trees/${encodeURIComponent(tag)}?recursive=1`);
    if (!r.ok) throw new Error(`couldn't list files for ${tag} (${r.status})`);
    const j = await r.json();
    return j.tree.filter((e) => e.type === 'blob' && !/^(logs|docs)\//.test(e.path) && !e.path.split('/').includes('..')).map((e) => e.path);
  }
  async function fetchRelease(tag) {
    const paths = await releaseTree(tag);
    return Promise.all(paths.map(async (p) => {
      const r = await fetch(`https://raw.githubusercontent.com/${REPO}/${encodeURIComponent(tag)}/${p.split('/').map(encodeURIComponent).join('/')}`);
      if (!r.ok) throw new Error(`couldn't download ${p} (${r.status})`);
      return { path: p, bytes: new Uint8Array(await r.arrayBuffer()) };
    }));
  }

  /* remember the chosen folder between updates */
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('plywood-magic', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idbGet(k) { try { const db = await idb(); return await new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch (e) { return null; } }
  async function idbSet(k, v) { try { const db = await idb(); await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); } catch (e) { /* ignore */ } }
  async function hasEntry(dir, name) {
    try { await dir.getDirectoryHandle(name); return true; } catch (e) { /* not a folder */ }
    try { await dir.getFileHandle(name); return true; } catch (e) { return false; }
  }
  async function dirFor(root, path, create) {
    const segs = path.split('/'); const name = segs.pop();
    let d = root;
    for (const s of segs) d = await d.getDirectoryHandle(s, { create });
    return { d, name };
  }
  const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  async function updateFolder(tag) {
    let dir = await idbGet('dir');
    if (dir && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') dir = null;
    if (!dir) {
      showBanner('working', 'Choose your <b>Plywood Magic folder</b>: the one that contains the <code>public</code> folder. Then click <b>Select</b> and allow editing.');
      dir = await window.showDirectoryPicker({ id: 'plywood-magic', mode: 'readwrite' });
    }
    if (!(await hasEntry(dir, 'public')) || !(await hasEntry(dir, 'server.py'))) {
      await idbSet('dir', null);
      throw new Error(`"${dir.name}" isn't the Plywood Magic folder. Pick the folder that contains the "public" folder and server.py.`);
    }
    if (await hasEntry(dir, '.git')) throw new Error('This is a development copy (it has a .git folder). Update it with git pull instead.');
    await idbSet('dir', dir);
    showBanner('working', `Downloading ${esc(tag)}…`);
    const files = await fetchRelease(tag);
    let changed = 0;
    for (const f of files) {
      const { d, name } = await dirFor(dir, f.path, true);
      const fh = await d.getFileHandle(name, { create: true });
      const cur = new Uint8Array(await (await fh.getFile()).arrayBuffer());
      if (sameBytes(cur, f.bytes)) continue; // unchanged files keep their permissions (e.g. start.command)
      const w = await fh.createWritable(); await w.write(f.bytes); await w.close();
      changed++;
    }
    let oldPaths = [];
    try { oldPaths = await releaseTree('v' + APP_VERSION); } catch (e) { /* old tag unknown: keep old files */ }
    const keep = new Set(files.map((f) => f.path));
    for (const p of oldPaths) {
      if (keep.has(p)) continue;
      try { const { d, name } = await dirFor(dir, p, false); await d.removeEntry(name); } catch (e) { /* already gone */ }
    }
    return changed;
  }

  async function updateViaServer(tag) {
    showBanner('working', `Downloading ${esc(tag)}…`);
    const r = await fetch('/api/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag, from: APP_VERSION }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || 'the server could not update (' + r.status + ')');
    showBanner('working', 'Updated. Restarting the app…');
    await new Promise((res) => setTimeout(res, 1200));
    for (let i = 0; i < 20; i++) {
      try { if ((await fetch('/api/health', { cache: 'no-store' })).ok) break; } catch (e) { /* restarting */ }
      await new Promise((res) => setTimeout(res, 500));
    }
  }

  async function doUpdate() {
    if (!latest) return;
    const tag = latest.tag;
    $('updBtn').disabled = true;
    logEvent('update_start', { from: APP_VERSION, to: tag, mode: NO_SERVER ? 'file' : 'server' });
    try {
      if (!NO_SERVER) await updateViaServer(tag);
      else if (window.showDirectoryPicker) await updateFolder(tag);
      else {
        window.open(DOWNLOAD_URL, '_blank', 'noopener');
        showBanner('manual', `Your browser can't update the files itself, so the new version is downloading as a zip. Unzip it and use it in place of your old Plywood Magic folder (copy your <code>logs</code> folder across if you have one). Your saved parts stay in the browser.`);
        return;
      }
      const st = updState(); st.justUpdated = tag; saveUpd(st);
      showBanner('working', 'Updated. Reloading…');
      location.reload();
    } catch (e) {
      if (e && e.name === 'AbortError') { showBanner('avail', 'Update cancelled.', { notes: latest.url, update: true, later: true }); return; }
      logEvent('update_failed', { to: tag, msg: String(e && e.message || e) });
      showBanner('error', `Update failed: ${esc(e.message || String(e))}<br>You can also <a href="${DOWNLOAD_URL}" target="_blank" rel="noopener">download it</a> and replace the folder yourself.`);
    }
  }

  function initUpdates() {
    $('verBtn').textContent = 'v' + APP_VERSION;
    $('verBtn').onclick = () => checkForUpdate(true);
    $('updBtn').onclick = doUpdate;
    $('updClose').onclick = hideBanner;
    $('updLater').onclick = () => {
      const st = updState(); st.snoozeTag = latest && latest.tag; st.snoozeUntil = Date.now() + 3 * 86400e3; saveUpd(st);
      hideBanner();
    };
    const st = updState();
    if (st.justUpdated) {
      const ok = cmpVer(APP_VERSION, st.justUpdated) >= 0;
      delete st.justUpdated; saveUpd(st);
      if (ok) { showBanner('ok', `Plywood Magic is updated to ${APP_VERSION}.`); logEvent('update_done', { to: APP_VERSION }); return; }
    }
    checkForUpdate(false);
  }

  /* ---------- saved jobs ---------- */
  const JOBS_KEY = 'plywood.jobs.v1';
  const JOB_FIELDS = ['jobName', 'stocks', 'kerf', 'trim', 'allow', 'parts', 'breakdown', 'layout'];
  const loadJobs = () => { try { return JSON.parse(localStorage.getItem(JOBS_KEY) || '{}'); } catch (e) { return {}; } };
  const storeJobs = (jobs) => localStorage.setItem(JOBS_KEY, JSON.stringify(jobs));
  const snapshot = () => JSON.parse(JSON.stringify(Object.fromEntries(JOB_FIELDS.map((k) => [k, state[k]]))));
  const hasParts = () => state.parts.some((p) => p.name || String(p.length).trim() || String(p.width).trim());
  let jobStatusTimer = null;
  function jobStatus(msg) {
    $('jobStatus').textContent = msg ? msg + ' ' : '';
    clearTimeout(jobStatusTimer);
    if (msg) jobStatusTimer = setTimeout(() => ($('jobStatus').textContent = ''), 6000);
  }
  function refreshJobList() {
    const jobs = loadJobs();
    const cur = (state.jobName || '').trim();
    const names = Object.keys(jobs).sort((a, b) => (jobs[b].savedAt || '').localeCompare(jobs[a].savedAt || ''));
    $('jobSelect').innerHTML = '<option value="">Saved jobs…</option>' + names.map((n) =>
      `<option value="${esc(n)}" ${n === cur ? 'selected' : ''}>${esc(n)} · ${new Date(jobs[n].savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</option>`).join('');
  }
  function saveJob(quiet) {
    let name = (state.jobName || '').trim();
    if (!name) {
      if (quiet && (!hasParts() || JSON.stringify(state.parts) === JSON.stringify(defaults.parts))) return null; // nothing worth keeping
      if (!quiet) { jobStatus('Give the job a name first.'); $('jobName').focus(); return null; }
      name = 'Untitled ' + new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      state.jobName = name; $('jobName').value = name;
    }
    const jobs = loadJobs();
    jobs[name] = { savedAt: new Date().toISOString(), job: snapshot() };
    storeJobs(jobs);
    save();
    refreshJobList();
    if (!quiet) { jobStatus(`Saved "${name}".`); logEvent('job_save', { parts: state.parts.length, folder: !!jobsDir }); }
    writeJobFile(name, jobs[name], !quiet);
    return name;
  }
  function applyJob(job) {
    JOB_FIELDS.forEach((k) => { if (job[k] !== undefined) state[k] = JSON.parse(JSON.stringify(job[k])); });
    if (!state.stocks || !state.stocks.length) state.stocks = JSON.parse(JSON.stringify(defaults.stocks));
    if (!Array.isArray(state.parts)) state.parts = [];
    state.parts.forEach((p) => { if (!state.stocks.some((s) => s.id === p.stock)) p.stock = state.stocks[0].id; });
    state.breakdown = Object.assign({}, defaults.breakdown, state.breakdown || {});
    bindSettings();
    renderStocks();
    renderParts();
    changed();
    refreshJobList();
  }
  async function openJob(name) {
    await syncJobsFolder(true);
    const jobs = loadJobs();
    if (!jobs[name]) return;
    if ((state.jobName || '').trim() !== name) saveJob(true); // keep what was on screen
    applyJob(jobs[name].job);
    jobStatus(`Opened "${name}".`);
    logEvent('job_open', { parts: state.parts.length });
  }
  function newJob() {
    const kept = saveJob(true);
    state.jobName = '';
    state.parts = [{ name: '', length: '', width: '', qty: 1, rot: false, stock: state.stocks[0].id }];
    applyJob({});
    jobStatus(kept ? `Saved "${kept}". New job started.` : 'New job started.');
    logEvent('job_new', {});
  }
  let deleteArmed = null;
  function deleteJob() {
    const name = (state.jobName || '').trim();
    const jobs = loadJobs();
    if (!name || !jobs[name]) { jobStatus('This job isn\'t in the saved list.'); return; }
    if (deleteArmed !== name) { deleteArmed = name; jobStatus(`Click Delete again to remove "${name}" from the saved list.`); setTimeout(() => (deleteArmed = null), 6000); return; }
    delete jobs[name];
    storeJobs(jobs);
    deleteArmed = null;
    removeJobFile(name);
    refreshJobList();
    jobStatus(`Removed "${name}" from the saved list. It's still on screen until you start a new job.`);
    logEvent('job_delete', {});
  }
  function exportJob() {
    const name = (state.jobName || '').trim() || 'plywood-job';
    const blob = new Blob([JSON.stringify({ app: 'plywood-magic', version: APP_VERSION, job: snapshot() }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') + '.plywood.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    logEvent('job_export', {});
  }
  function importJob(file) {
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        const job = data.job || data;
        if (!Array.isArray(job.parts)) throw new Error('no parts');
        saveJob(true);
        applyJob(job);
        saveJob(true);
        jobStatus(`Imported "${state.jobName || file.name}".`);
        logEvent('job_import', { parts: state.parts.length });
      } catch (e) { console.warn('Job import failed:', e); jobStatus("That file isn't a Plywood Magic job."); }
    };
    r.readAsText(file);
  }
  $('jobSave').onclick = () => saveJob(false);
  $('jobNew').onclick = newJob;
  $('jobSelect').onchange = (e) => { if (e.target.value) openJob(e.target.value); };
  $('jobDelete').onclick = (e) => { e.preventDefault(); deleteJob(); };
  $('jobExport').onclick = (e) => { e.preventDefault(); exportJob(); };
  $('jobImport').onclick = (e) => { e.preventDefault(); $('jobFile').value = ''; $('jobFile').click(); };
  $('jobFile').onchange = (e) => { if (e.target.files[0]) importJob(e.target.files[0]); };
  $('jobSelect').onfocus = () => syncJobsFolder(false);

  /* jobs folder: each saved job is also a file, <name>.plywood.json, in a folder you choose.
     The browser copy stays as a cache, so the list still works if the folder isn't reachable. */
  let jobsDir = null;
  const jobFileName = (name) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() + '.plywood.json';
  function showFolder() {
    const a = $('jobFolder');
    if (!window.showDirectoryPicker) { a.hidden = true; a.previousSibling.textContent = ' '; return; }
    a.textContent = jobsDir ? `Folder: ${jobsDir.name}` : (jobsDirSaved ? 'Reconnect jobs folder' : 'Jobs folder…');
    a.title = jobsDir ? 'Jobs are saved as files in this folder. Click to choose a different one.' : 'Choose a folder to save jobs in as files';
  }
  let jobsDirSaved = null;
  async function jobsFolderReady(ask) {
    if (!window.showDirectoryPicker) return null;
    if (jobsDir) return jobsDir;
    if (!jobsDirSaved) return null;
    let p = await jobsDirSaved.queryPermission({ mode: 'readwrite' });
    if (p !== 'granted' && ask) { try { p = await jobsDirSaved.requestPermission({ mode: 'readwrite' }); } catch (e) { /* needs a click */ } }
    if (p === 'granted') { jobsDir = jobsDirSaved; showFolder(); }
    return jobsDir;
  }
  async function writeJobFile(name, rec, ask) {
    const dir = await jobsFolderReady(ask);
    if (!dir) return;
    try {
      const fh = await dir.getFileHandle(jobFileName(name), { create: true });
      const w = await fh.createWritable();
      await w.write(JSON.stringify({ app: 'plywood-magic', version: APP_VERSION, savedAt: rec.savedAt, job: rec.job }, null, 2));
      await w.close();
    } catch (e) { jobStatus(`Couldn't write to the jobs folder (${e.name}). The job is still saved in the browser.`); }
  }
  async function removeJobFile(name) {
    const dir = await jobsFolderReady(true);
    if (dir) { try { await dir.removeEntry(jobFileName(name)); } catch (e) { /* already gone */ } }
  }
  // Two-way sync: newer copy wins. Files added in the folder (e.g. from the other version of the app) show up here.
  async function syncJobsFolder(ask) {
    const dir = await jobsFolderReady(ask);
    if (!dir) return;
    const jobs = loadJobs(); const seen = new Set(); let changedLocal = false;
    try {
      for await (const [fname, h] of dir.entries()) {
        if (h.kind !== 'file' || !fname.endsWith('.plywood.json')) continue;
        try {
          const data = JSON.parse(await (await h.getFile()).text());
          const job = data.job || data;
          const name = (job.jobName || fname.replace(/\.plywood\.json$/, '')).trim();
          const savedAt = data.savedAt || new Date((await h.getFile()).lastModified).toISOString();
          seen.add(name);
          if (!jobs[name] || (jobs[name].savedAt || '') < savedAt) { jobs[name] = { savedAt, job }; changedLocal = true; }
        } catch (e) { /* not a job file */ }
      }
    } catch (e) { return; }
    if (changedLocal) storeJobs(jobs);
    for (const name of Object.keys(jobs)) if (!seen.has(name)) await writeJobFile(name, jobs[name], false);
    refreshJobList();
  }
  async function chooseJobsFolder() {
    try {
      const dir = await window.showDirectoryPicker({ id: 'plywood-jobs', mode: 'readwrite', startIn: jobsDirSaved || 'documents' });
      jobsDirSaved = dir; jobsDir = dir;
      await idbSet('jobsDir', dir);
      showFolder();
      await syncJobsFolder(false);
      jobStatus(`Jobs are now saved in "${dir.name}".`);
      logEvent('jobs_folder', {});
    } catch (e) { if (e.name !== 'AbortError') jobStatus(`Couldn't use that folder (${e.name}).`); }
  }
  // Clicking the link when the folder needs re-approval reconnects instead of asking for a new folder.
  $('jobFolder').onclick = async (e) => {
    e.preventDefault();
    if (!jobsDir && jobsDirSaved && (await jobsFolderReady(true))) { await syncJobsFolder(false); jobStatus(`Reconnected to "${jobsDir.name}".`); return; }
    chooseJobsFolder();
  };
  (async () => {
    if (window.showDirectoryPicker) jobsDirSaved = await idbGet('jobsDir');
    showFolder();
    await syncJobsFolder(false);
  })();
  refreshJobList();

  $('addStock').onclick = addStock;
  bindSettings();
  renderStocks();
  renderParts();
  run();
  flushQueue();
  logEvent('open', { parts: state.parts.length, w: innerWidth, h: innerHeight });
  initUpdates();

  $('fbIssuesLink').href = `https://github.com/${FEEDBACK_REPO}/issues`;
  window.__ply = { parseLen, fmt }; // for quick console checks
})();

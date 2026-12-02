/* Guillotine cut optimizer for sheet goods.
 * Coordinates are inches. x runs along sheet length (grain), y along width.
 * Every cut goes fully across the piece it is made on (table/track saw friendly).
 */
(function (global) {
  const EPS = 1e-6;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const mk = (x, y, w, h) => ({ x, y, w, h, children: null, cut: null, part: null });

  const SORTS = {
    area: (a, b) => b.l * b.w - a.l * a.w,
    longest: (a, b) => Math.max(b.l, b.w) - Math.max(a.l, a.w) || b.l * b.w - a.l * a.w,
    perimeter: (a, b) => b.l + b.w - (a.l + a.w),
    length: (a, b) => b.l - a.l || b.w - a.w,
    width: (a, b) => b.w - a.w || b.l - a.l,
    shortest: (a, b) => Math.min(b.l, b.w) - Math.min(a.l, a.w) || b.l * b.w - a.l * a.w,
  };
  const FITS = ['bssf', 'baf', 'blsf'];
  const SPLITS = ['sla', 'lla', 'maxas', 'minas', 'H', 'V'];

  function fitScore(fit, fr, pw, ph) {
    const dw = fr.w - pw, dh = fr.h - ph;
    const s = Math.min(dw, dh), l = Math.max(dw, dh);
    if (fit === 'bssf') return s * 1000 + l;
    if (fit === 'blsf') return l * 1000 + s;
    return (fr.w * fr.h - pw * ph) * 1000 + s;
  }

  function chooseSplit(split, fr, pw, ph, rng) {
    const wl = fr.w - pw, hl = fr.h - ph;
    switch (split) {
      case 'sla': return wl <= hl ? 'H' : 'V';
      case 'lla': return wl > hl ? 'H' : 'V';
      case 'maxas': return Math.max(fr.w * hl, wl * ph) >= Math.max(wl * fr.h, pw * hl) ? 'H' : 'V';
      case 'minas': return Math.max(fr.w * hl, wl * ph) < Math.max(wl * fr.h, pw * hl) ? 'H' : 'V';
      case 'H': case 'V': return split;
      default: return rng() < 0.5 ? 'H' : 'V';
    }
  }

  function place(sheet, fr, item, pw, ph, rotated, dir, k) {
    sheet.free.splice(sheet.free.indexOf(fr), 1);
    const { x, y, w, h } = fr;
    const part = { name: item.name, pi: item.pi, l: item.l, w: item.w, x, y, pw, ph, rotated };
    const addFree = (n) => { if (n.w > EPS && n.h > EPS) sheet.free.push(n); };
    if (dir === 'H') {
      let top = fr;
      if (h - ph > EPS) {
        fr.cut = { o: 'H', pos: y + ph, a: x, b: x + w, pieceW: w, pieceH: h, off: ph };
        top = mk(x, y, w, ph);
        fr.children = [top];
        const bh = h - ph - k;
        if (bh > EPS) { const b = mk(x, y + ph + k, w, bh); fr.children.push(b); addFree(b); }
      }
      if (w - pw > EPS) {
        top.cut = { o: 'V', pos: x + pw, a: y, b: y + ph, pieceW: w, pieceH: ph, off: pw };
        const pn = mk(x, y, pw, ph); pn.part = part;
        top.children = [pn];
        const rw = w - pw - k;
        if (rw > EPS) { const r = mk(x + pw + k, y, rw, ph); top.children.push(r); addFree(r); }
      } else top.part = part;
    } else {
      let left = fr;
      if (w - pw > EPS) {
        fr.cut = { o: 'V', pos: x + pw, a: y, b: y + h, pieceW: w, pieceH: h, off: pw };
        left = mk(x, y, pw, h);
        fr.children = [left];
        const rw = w - pw - k;
        if (rw > EPS) { const r = mk(x + pw + k, y, rw, h); fr.children.push(r); addFree(r); }
      }
      if (h - ph > EPS) {
        left.cut = { o: 'H', pos: y + ph, a: x, b: x + pw, pieceW: pw, pieceH: h, off: ph };
        const pn = mk(x, y, pw, ph); pn.part = part;
        left.children = [pn];
        const bh = h - ph - k;
        if (bh > EPS) { const b = mk(x, y + ph + k, pw, bh); left.children.push(b); addFree(b); }
      } else left.part = part;
    }
    sheet.placed++;
  }

  function packOnce(items, ctx, fit, split, rng) {
    const sheets = [];
    const unplaced = [];
    const newSheet = () => {
      const root = mk(ctx.trim, ctx.trim, ctx.uw, ctx.uh);
      const s = { root, free: [root], placed: 0 };
      sheets.push(s);
      return s;
    };
    for (const it of items) {
      let best = null;
      const consider = (si, sh, fr) => {
        const tryO = (pw, ph, rotated) => {
          if (pw <= fr.w + EPS && ph <= fr.h + EPS) {
            const s = si * 1e9 + fitScore(fit, fr, pw, ph);
            if (!best || s < best.s) best = { s, sh, fr, pw, ph, rotated };
          }
        };
        tryO(it.l, it.w, false);
        if (it.rot && Math.abs(it.l - it.w) > EPS) tryO(it.w, it.l, true);
      };
      sheets.forEach((sh, si) => sh.free.forEach((fr) => consider(si, sh, fr)));
      if (!best && it.fitsEmpty && sheets.length < ctx.maxSheets) {
        const sh = newSheet();
        consider(sheets.length - 1, sh, sh.root);
      }
      if (!best) { unplaced.push(it); continue; }
      place(best.sh, best.fr, it, best.pw, best.ph, best.rotated,
        chooseSplit(split, best.fr, best.pw, best.ph, rng), ctx.kerf);
    }
    let unplacedArea = 0, sumSq = 0, cuts = 0;
    unplaced.forEach((u) => (unplacedArea += u.l * u.w));
    const countCuts = (n) => { if (n.cut) cuts++; (n.children || []).forEach(countCuts); };
    sheets.forEach((s) => { s.free.forEach((f) => (sumSq += (f.w * f.h) ** 2)); countCuts(s.root); });
    return { sheets, unplaced, score: [unplacedArea, sheets.length, -sumSq, cuts], fit, split };
  }

  function better(a, b) {
    if (!b) return true;
    for (let i = 0; i < a.score.length; i++) {
      const d = a.score[i] - b.score[i];
      if (Math.abs(d) > 1e-6 * Math.max(1, Math.abs(b.score[i]))) return d < 0;
    }
    return false;
  }

  /* input: {L, W, kerf, trim, maxSheets, parts:[{name,l,w,qty,rot}], budgetMs} */
  function optimize(input) {
    const t0 = performance.now();
    const ctx = {
      kerf: input.kerf, trim: input.trim,
      uw: input.L - 2 * input.trim, uh: input.W - 2 * input.trim,
      maxSheets: input.maxSheets || Infinity,
    };
    const items = [];
    input.parts.forEach((p, pi) => {
      const fitsN = p.l <= ctx.uw + EPS && p.w <= ctx.uh + EPS;
      const fitsR = p.rot && p.w <= ctx.uw + EPS && p.l <= ctx.uh + EPS;
      for (let i = 0; i < p.qty; i++) items.push({ pi, name: p.name, l: p.l, w: p.w, rot: p.rot, fitsEmpty: fitsN || fitsR });
    });
    let best = null, tries = 0;
    const run = (order, fit, split, rng) => {
      const r = packOnce(order, ctx, fit, split, rng);
      tries++;
      if (better(r, best)) best = r;
    };
    const rng = mulberry32(1234567);
    for (const sk of Object.keys(SORTS)) {
      const order = items.slice().sort(SORTS[sk]);
      for (const f of FITS) for (const s of SPLITS) run(order, f, s, rng);
    }
    const budget = input.budgetMs || 350;
    const sortKeys = Object.keys(SORTS);
    while (performance.now() - t0 < budget && items.length > 1) {
      const sk = sortKeys[Math.floor(rng() * sortKeys.length)];
      const noise = 0.05 + rng() * 0.4;
      const order = items.slice().sort(SORTS[sk]);
      // perturb by swapping neighbours with some probability
      for (let i = 0; i < order.length - 1; i++) {
        if (rng() < noise) { const t = order[i]; order[i] = order[i + 1]; order[i + 1] = t; }
      }
      const f = FITS[Math.floor(rng() * FITS.length)];
      const s = rng() < 0.5 ? SPLITS[Math.floor(rng() * SPLITS.length)] : 'rand';
      run(order, f, s, rng);
    }
    return finish(best, ctx, input, performance.now() - t0, tries);
  }

  function finish(res, ctx, input, ms, tries) {
    const sheets = res.sheets.map((s, idx) => {
      const parts = [], cuts = [], offcuts = s.free.slice();
      const walk = (n) => {
        if (n.part) parts.push(n.part);
        if (n.cut) cuts.push(Object.assign({ n: cuts.length + 1 }, n.cut));
        (n.children || []).forEach(walk);
      };
      walk(s.root);
      const partArea = parts.reduce((a, p) => a + p.pw * p.ph, 0);
      return { index: idx + 1, parts, cuts, offcuts, partArea };
    });
    const sheetArea = input.L * input.W;
    const totalPart = sheets.reduce((a, s) => a + s.partArea, 0);
    return {
      sheets,
      unplaced: res.unplaced,
      L: input.L, W: input.W, kerf: ctx.kerf, trim: ctx.trim,
      stats: {
        sheetCount: sheets.length,
        partArea: totalPart,
        stockArea: sheets.length * sheetArea,
        yieldPct: sheets.length ? (100 * totalPart) / (sheets.length * sheetArea) : 0,
        cutCount: sheets.reduce((a, s) => a + s.cuts.length, 0),
        ms: Math.round(ms), tries, heuristic: res.fit + '/' + res.split,
      },
    };
  }

  global.PlyOpt = { optimize };
})(window);

/* Guillotine cut optimizer for sheet goods.
 * Coordinates are inches. x runs along sheet length (grain), y along width.
 * Every cut goes fully across the piece it is made on (table/track saw friendly).
 *
 * Modes:
 *   'strip' - rip strips first, put same-width parts on shared strips, then crosscut (fewer saw setups)
 *   'yield' - any guillotine layout that packs tightest
 * Breakdown (optional): the first cuts on a full sheet are made with a track/circular saw whose
 * longest cut is bdMax. Those cuts never exceed bdMax. Once a piece is no longer than half the sheet's
 * long side, it goes to the table saw.
 * After packing, cuts are sequenced to minimise saw setup changes (fence / stop-block settings).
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

  const mk = (x, y, w, h, kind) => ({ x, y, w, h, kind: kind || '', children: null, cut: null, part: null });

  const SORTS = {
    area: (a, b) => b.l * b.w - a.l * a.w,
    longest: (a, b) => Math.max(b.l, b.w) - Math.max(a.l, a.w) || b.l * b.w - a.l * a.w,
    perimeter: (a, b) => b.l + b.w - (a.l + a.w),
    length: (a, b) => b.l - a.l || b.w - a.w,
    width: (a, b) => b.w - a.w || b.l - a.l,
    shortest: (a, b) => Math.min(b.l, b.w) - Math.min(a.l, a.w) || b.l * b.w - a.l * a.w,
  };
  const MODES = {
    yield: { fits: ['bssf', 'baf', 'blsf'], splits: ['sla', 'lla', 'maxas', 'minas', 'H', 'V'] },
    strip: { fits: ['strip', 'stripw'], splits: ['strip'] },
  };

  function fitScore(fit, fr, pw, ph) {
    const dw = fr.w - pw, dh = fr.h - ph;
    const s = Math.min(dw, dh), l = Math.max(dw, dh);
    if (fit === 'strip') return (Math.abs(dh) < EPS ? 0 : 1e6) + dh * 1000 + dw;
    if (fit === 'stripw') return (Math.abs(dh) < EPS ? 0 : 1e6) + dw * 1000 + dh;
    if (fit === 'bssf') return s * 1000 + l;
    if (fit === 'blsf') return l * 1000 + s;
    return (fr.w * fr.h - pw * ph) * 1000 + s;
  }

  function chooseSplit(split, fr, pw, ph, rng) {
    const wl = fr.w - pw, hl = fr.h - ph;
    switch (split) {
      case 'strip': return Math.abs(hl) < EPS ? 'V' : 'H';
      case 'sla': return wl <= hl ? 'H' : 'V';
      case 'lla': return wl > hl ? 'H' : 'V';
      case 'maxas': return Math.max(fr.w * hl, wl * ph) >= Math.max(wl * fr.h, pw * hl) ? 'H' : 'V';
      case 'minas': return Math.max(fr.w * hl, wl * ph) < Math.max(wl * fr.h, pw * hl) ? 'H' : 'V';
      case 'H': case 'V': return split;
      default: return rng() < 0.5 ? 'H' : 'V';
    }
  }

  /* With breakdown on, a full-width sheet piece may only be cut with cuts no longer than bdMax.
   * Returns null (no constraint) or the list of allowed first-cut directions. */
  function allowedDirs(fr, pw, ph, ctx) {
    if (!ctx.bd || fr.kind !== 'sheet') return null;
    const M = ctx.bdMax + EPS;
    const needV = fr.w - pw > EPS, needH = fr.h - ph > EPS;
    const dirs = [];
    if (needV ? fr.h <= M : (!needH || fr.w <= M)) dirs.push('V');
    if (needH ? fr.w <= M : (!needV || fr.h <= M)) dirs.push('H');
    return dirs;
  }

  function place(sheet, fr, item, pw, ph, rotated, dir, ctx) {
    const k = ctx.kerf;
    sheet.free.splice(sheet.free.indexOf(fr), 1);
    const { x, y, w, h } = fr;
    const part = { name: item.name, pi: item.pi, l: item.l, w: item.w, x, y, pw, ph, rotated };
    const addFree = (n) => { if (n.w > EPS && n.h > EPS) sheet.free.push(n); };
    /* A leftover stays on the breakdown saw only while it is too big to handle on the table saw:
     * once neither side is longer than half the sheet's long side (48" on a 4x8), it goes to the table saw. */
    const restKind = (parentKind, rw, rh) => (parentKind === 'sheet' && Math.max(rw, rh) > ctx.tsReady + EPS ? 'sheet' : '');
    const mark = (node) => {
      const len = node.cut.o === 'H' ? node.cut.b - node.cut.a : node.cut.b - node.cut.a;
      node.cut.len = len;
      node.cut.bd = !!(ctx.bd && node.kind === 'sheet' && len <= ctx.bdMax + EPS);
    };
    if (dir === 'H') {
      let top = fr;
      if (h - ph > EPS) {
        fr.cut = { o: 'H', pos: y + ph, a: x, b: x + w, pieceW: w, pieceH: h, off: ph };
        mark(fr);
        top = mk(x, y, w, ph);
        fr.children = [top];
        const bh = h - ph - k;
        if (bh > EPS) { const b = mk(x, y + ph + k, w, bh); fr.children.push(b); addFree(b); }
      }
      if (w - pw > EPS) {
        top.cut = { o: 'V', pos: x + pw, a: y, b: y + ph, pieceW: w, pieceH: ph, off: pw };
        mark(top);
        const pn = mk(x, y, pw, ph); pn.part = part;
        top.children = [pn];
        const rw = w - pw - k;
        if (rw > EPS) { const r = mk(x + pw + k, y, rw, ph, restKind(top.kind, rw, ph)); top.children.push(r); addFree(r); }
      } else top.part = part;
    } else {
      let left = fr;
      if (w - pw > EPS) {
        fr.cut = { o: 'V', pos: x + pw, a: y, b: y + h, pieceW: w, pieceH: h, off: pw };
        mark(fr);
        left = mk(x, y, pw, h);
        fr.children = [left];
        const rw = w - pw - k;
        if (rw > EPS) { const r = mk(x + pw + k, y, rw, h, restKind(fr.kind, rw, h)); fr.children.push(r); addFree(r); }
      }
      if (h - ph > EPS) {
        left.cut = { o: 'H', pos: y + ph, a: x, b: x + pw, pieceW: pw, pieceH: h, off: ph };
        mark(left);
        const pn = mk(x, y, pw, ph); pn.part = part;
        left.children = [pn];
        const bh = h - ph - k;
        if (bh > EPS) { const b = mk(x, y + ph + k, pw, bh); left.children.push(b); addFree(b); }
      } else left.part = part;
    }
  }

  const keyOf = (c) => (c.bd ? 'B' : (c.o === 'H' ? 'R' : 'X') + '|' + Math.round(c.off * 1024));

  function packOnce(items, ctx, fit, split, rng) {
    const sheets = [];
    const unplaced = [];
    const newSheet = () => {
      const root = mk(ctx.trim, ctx.trim, ctx.uw, ctx.uh, 'sheet');
      const s = { root, free: [root] };
      sheets.push(s);
      return s;
    };
    for (const it of items) {
      let best = null;
      const consider = (si, sh, fr) => {
        const tryO = (pw, ph, rotated) => {
          if (pw <= fr.w + EPS && ph <= fr.h + EPS) {
            const dirs = allowedDirs(fr, pw, ph, ctx);
            if (dirs && !dirs.length) return;
            const s = si * 1e9 + fitScore(fit, fr, pw, ph);
            if (!best || s < best.s) best = { s, sh, fr, pw, ph, rotated, dirs };
          }
        };
        tryO(it.l, it.w, false);
        if (it.rot && Math.abs(it.l - it.w) > EPS) tryO(it.w, it.l, true);
      };
      sheets.forEach((sh, si) => sh.free.forEach((fr) => consider(si, sh, fr)));
      if (!best && it.fitsEmpty && sheets.length < ctx.maxSheets) {
        const sh = newSheet();
        consider(sheets.length - 1, sh, sh.root);
        if (!best) sheets.pop(); // breakdown limits can make a part unplaceable
      }
      if (!best) { unplaced.push(it); continue; }
      let dir = chooseSplit(split, best.fr, best.pw, best.ph, rng);
      if (best.dirs && !best.dirs.includes(dir)) dir = best.dirs[0];
      place(best.sh, best.fr, it, best.pw, best.ph, best.rotated, dir, ctx);
    }
    let unplacedArea = 0, sumSq = 0, cuts = 0;
    const keys = new Set();
    unplaced.forEach((u) => (unplacedArea += u.l * u.w));
    const walk = (n) => {
      if (n.cut) { cuts++; if (!n.cut.bd) keys.add(keyOf(n.cut)); }
      (n.children || []).forEach(walk);
    };
    sheets.forEach((s) => { s.free.forEach((f) => (sumSq += (f.w * f.h) ** 2)); walk(s.root); });
    const setups = keys.size;
    const score = ctx.mode === 'strip'
      ? [unplacedArea, sheets.length, setups, cuts, -sumSq]
      : [unplacedArea, sheets.length, -sumSq, setups, cuts];
    return { sheets, unplaced, score, fit, split };
  }

  function cmpArr(a, b) {
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6) return a[i] - b[i];
    return 0;
  }

  function better(a, b) {
    if (!b) return true;
    for (let i = 0; i < a.score.length; i++) {
      const d = a.score[i] - b.score[i];
      if (Math.abs(d) > 1e-6 * Math.max(1, Math.abs(b.score[i]))) return d < 0;
    }
    return false;
  }


  /* ---------- stack reordering ----------
   * A run of parallel cuts that peels pieces off one piece (e.g. 4", 4", 3 1/4" strips off a column)
   * can be made in any order: you just take the pieces off in a different order. Reordering the
   * pieces the same way in every stack lets one fence setting finish more cuts, so fewer setups. */
  function cloneRes(res) {
    const map = new Map();
    const cl = (n) => {
      const c = Object.assign({}, n, { part: n.part ? Object.assign({}, n.part) : null, cut: n.cut ? Object.assign({}, n.cut) : null });
      c.children = n.children ? n.children.map(cl) : null;
      map.set(n, c);
      return c;
    };
    const sheets = res.sheets.map((s) => { const root = cl(s.root); return { root, free: s.free.map((f) => map.get(f) || f) }; });
    return Object.assign({}, res, { sheets });
  }
  function shift(n, dx, dy) {
    if (!dx && !dy) return;
    n.x += dx; n.y += dy;
    if (n.part) { n.part.x += dx; n.part.y += dy; }
    if (n.cut) {
      if (n.cut.o === 'H') { n.cut.pos += dy; n.cut.a += dx; n.cut.b += dx; }
      else { n.cut.pos += dx; n.cut.a += dy; n.cut.b += dy; }
    }
    (n.children || []).forEach((c) => shift(c, dx, dy));
  }
  // order: { H: 'asc'|'desc'|null, V: same } — how to sort the pieces in rip (H) and crosscut (V) stacks
  function reorderStacks(res, ctx, order) {
    const k = ctx.kerf;
    const visit = (n) => {
      if (!n || !n.cut) { (n && n.children || []).forEach(visit); return; }
      const o = n.cut.o;
      const chain = [];
      let cur = n;
      while (cur && cur.cut && cur.cut.o === o && !cur.cut.bd && cur.children && cur.children.length) {
        chain.push(cur);
        cur = cur.children.length > 1 ? cur.children[1] : null;
      }
      const tail = chain.length ? (chain[chain.length - 1].children[1] || null) : null;
      if (chain.length >= 2 && order[o]) {
        const pieces = chain.map((c) => ({ node: c.children[0], off: c.cut.off }));
        const dirn = order[o] === 'asc' ? 1 : -1;
        pieces.sort((a, b) => dirn * (a.off - b.off));
        const H = o === 'H';
        let p = H ? n.y : n.x;
        let rest = H ? n.h : n.w;
        chain.forEach((c, i) => {
          const pc = pieces[i];
          if (H) { c.y = p; c.h = rest; } else { c.x = p; c.w = rest; }
          shift(pc.node, H ? 0 : p - pc.node.x, H ? p - pc.node.y : 0);
          Object.assign(c.cut, H
            ? { pos: p + pc.off, pieceH: rest, off: pc.off }
            : { pos: p + pc.off, pieceW: rest, off: pc.off });
          c.children[0] = pc.node;
          p += pc.off + k; rest -= pc.off + k;
        });
        if (tail) shift(tail, H ? 0 : p - tail.x, H ? p - tail.y : 0);
      }
      chain.forEach((c) => visit(c.children[0]));
      if (chain.length) visit(tail); else (n.children || []).forEach(visit);
    };
    res.sheets.forEach((s) => visit(s.root));
    return res;
  }
  function finishBest(res, ctx, input, ms, tries) {
    let best = finish(res, ctx, input, ms, tries);
    for (const H of ['desc', 'asc', null]) for (const V of ['desc', 'asc', null]) {
      if (!H && !V) continue;
      const f = finish(reorderStacks(cloneRes(res), ctx, { H, V }), ctx, input, ms, tries);
      if (f.stats.setups < best.stats.setups || (f.stats.setups === best.stats.setups && f.sequence.length < best.sequence.length)) best = f;
    }
    return best;
  }

  /* input: {L, W, kerf, trim, maxSheets, parts:[{name,l,w,qty,rot}], mode, bdMax (number|Infinity|null), budgetMs} */
  function optimize(input) {
    const t0 = performance.now();
    const mode = input.mode === 'yield' ? 'yield' : 'strip';
    const ctx = {
      mode, kerf: input.kerf, trim: input.trim,
      uw: input.L - 2 * input.trim, uh: input.W - 2 * input.trim,
      maxSheets: input.maxSheets || Infinity,
      bd: input.bdMax != null && input.bdMax > 0,
      bdMax: input.bdMax != null ? input.bdMax : Infinity,
      tsReady: Math.max(input.L, input.W) / 2,
    };
    const items = [];
    input.parts.forEach((p, pi) => {
      const fitsN = p.l <= ctx.uw + EPS && p.w <= ctx.uh + EPS;
      const fitsR = p.rot && p.w <= ctx.uw + EPS && p.l <= ctx.uh + EPS;
      for (let i = 0; i < p.qty; i++) items.push({ pi, name: p.name, l: p.l, w: p.w, rot: p.rot, fitsEmpty: fitsN || fitsR });
    });
    const { fits, splits } = MODES[mode];
    // Keep the best few layouts, then re-rank them by real setup changes after sequencing.
    // (Max yield: among layouts that use the same material, fewest setups wins.)
    const POOL = 24;
    let pool = [], tries = 0;
    const seen = new Set();
    const run = (order, fit, split, rng) => {
      const r = packOnce(order, ctx, fit, split, rng);
      tries++;
      const sig = r.score.map((v) => v.toFixed(4)).join('|');
      if (seen.has(sig)) return;
      if (pool.length < POOL || better(r, pool[pool.length - 1])) {
        seen.add(sig);
        pool.push(r);
        pool.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
        if (pool.length > POOL) pool.pop();
      }
    };
    const rng = mulberry32(1234567);
    const sortKeys = Object.keys(SORTS);
    for (const sk of sortKeys) {
      const order = items.slice().sort(SORTS[sk]);
      for (const f of fits) for (const s of splits) run(order, f, s, rng);
    }
    const budget = input.budgetMs || 350;
    while (performance.now() - t0 < budget && items.length > 1) {
      const sk = sortKeys[Math.floor(rng() * sortKeys.length)];
      const noise = 0.05 + rng() * 0.4;
      const order = items.slice().sort(SORTS[sk]);
      for (let i = 0; i < order.length - 1; i++) {
        if (rng() < noise) { const t = order[i]; order[i] = order[i + 1]; order[i + 1] = t; }
      }
      const f = fits[Math.floor(rng() * fits.length)];
      const s = mode === 'strip' ? 'strip' : rng() < 0.5 ? splits[Math.floor(rng() * splits.length)] : 'rand';
      run(order, f, s, rng);
    }
    const ms = performance.now() - t0;
    let best = null;
    for (const cand of pool) {
      const f = finishBest(cand, ctx, input, ms, tries);
      const sc = [cand.score[0], f.stats.sheetCount, f.stats.setups, f.stats.cutCount];
      if (!best || cmpArr(sc, best.sc) < 0) best = { f, sc };
    }
    return best.f;
  }

  /* Order all cuts of a job to minimise setup changes. A cut can only be made once the piece it is
   * made on exists (its parent cut is done). Breakdown cuts always come first. */
  function sequence(all) {
    const children = all.map(() => []);
    all.forEach((c) => { if (c.dep >= 0) children[c.dep].push(c.id); });
    const keys = all.map(keyOf);
    const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

    function run(strategy) {
      const avail = new Set(all.filter((c) => c.dep < 0).map((c) => c.id));
      const remaining = {};
      keys.forEach((k) => (remaining[k] = (remaining[k] || 0) + 1));
      const groups = [];
      let cur = null, changes = 0, doneCount = 0;
      const closure = (key) => {
        const st = [...avail].filter((id) => keys[id] === key);
        let n = 0;
        while (st.length) { const id = st.pop(); n++; children[id].forEach((ch) => { if (keys[ch] === key) st.push(ch); }); }
        return n;
      };
      while (doneCount < all.length) {
        let cands = [...avail].filter((id) => keys[id] === cur);
        if (!cands.length) {
          const ks = [...new Set([...avail].map((id) => keys[id]))];
          if (ks.includes('B')) cur = 'B';
          else {
            let bestK = null;
            for (const k of ks) {
              const cl = closure(k), full = cl === remaining[k] ? 1 : 0, rip = k[0] === 'R' ? 1 : 0;
              const sc = strategy === 'closure' ? [cl] : strategy === 'norevisit' ? [full, cl] : [rip, full, cl];
              if (!bestK || cmp(sc, bestK.sc) > 0) bestK = { k, sc };
            }
            cur = bestK.k;
            changes++;
          }
          groups.push({ key: cur, ids: [] });
          cands = [...avail].filter((id) => keys[id] === cur);
        }
        const id = Math.min(...cands);
        avail.delete(id);
        children[id].forEach((ch) => avail.add(ch));
        remaining[keys[id]]--;
        groups[groups.length - 1].ids.push(id);
        doneCount++;
      }
      return { groups, changes };
    }
    let best = null;
    for (const s of ['norevisit', 'closure', 'ripfirst']) {
      const r = run(s);
      if (!best || r.changes < best.changes || (r.changes === best.changes && r.groups.length < best.groups.length)) best = r;
    }
    let n = 0;
    const out = best.groups.map((g) => {
      const cuts = g.ids.map((id) => { all[id].n = ++n; return all[id]; });
      const c0 = cuts[0];
      return { type: g.key === 'B' ? 'breakdown' : c0.o === 'H' ? 'rip' : 'xcut', value: g.key === 'B' ? null : c0.off, cuts };
    });
    return { groups: out, setups: best.changes };
  }

  function finish(res, ctx, input, ms, tries) {
    const all = [];
    const sheets = res.sheets.map((s, idx) => {
      const parts = [], cuts = [];
      const walk = (n, dep) => {
        if (n.part) parts.push(n.part);
        let me = dep;
        if (n.cut) {
          const c = Object.assign({ sheet: idx + 1, id: all.length, dep }, n.cut);
          all.push(c); cuts.push(c); me = c.id;
        }
        (n.children || []).forEach((ch) => walk(ch, me));
      };
      walk(s.root, -1);
      const partArea = parts.reduce((a, p) => a + p.pw * p.ph, 0);
      return { index: idx + 1, parts, cuts, offcuts: s.free.slice(), partArea };
    });
    const seq = sequence(all);
    const sheetArea = input.L * input.W;
    const totalPart = sheets.reduce((a, s) => a + s.partArea, 0);
    return {
      sheets,
      unplaced: res.unplaced,
      sequence: seq.groups,
      mode: ctx.mode,
      L: input.L, W: input.W, kerf: ctx.kerf, trim: ctx.trim, bdMax: ctx.bd ? ctx.bdMax : null,
      stats: {
        sheetCount: sheets.length,
        partArea: totalPart,
        stockArea: sheets.length * sheetArea,
        yieldPct: sheets.length ? (100 * totalPart) / (sheets.length * sheetArea) : 0,
        cutCount: all.length,
        setups: seq.setups,
        breakdownCuts: all.filter((c) => c.bd).length,
        ms: Math.round(ms), tries, heuristic: res.fit + '/' + res.split,
      },
    };
  }

  global.PlyOpt = { optimize };
})(window);

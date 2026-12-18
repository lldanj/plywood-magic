/* Guillotine cut optimizer for sheet goods.
 * Coordinates are inches. x runs along sheet length (grain), y along width.
 * Every cut goes fully across the piece it is made on (table/track saw friendly).
 *
 * Modes:
 *   'strip' - rip strips first, put same-width parts on shared strips, then crosscut (fewer saw setups)
 *   'yield' - any guillotine layout that packs tightest
 * Breakdown (optional): cuts are made on the table saw when the piece is no wider than tsMax across
 * the table (its size at right angles to the cut). Wider pieces are cut with a track/circular saw,
 * whose cuts can be no longer than bdMax. Layouts with fewer track-saw cuts win.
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

  const mkNode = (x, y, w, h, kind) => ({ x, y, w, h, kind: kind || '', children: null, cut: null, part: null });
  /* Trim allowance. A piece's sw/sh is the drop it must keep in that direction: a piece whose size
   * comes from a leftover (after other strips and their kerfs) or from a track-saw cut isn't an exact
   * size, so no part may fill it edge to edge. Parts are always cut to size against the fence or stop,
   * and any error in the kerf or the track cut ends up in the drop. */
  const slack = (n, sw, sh) => { n.sw = sw || 0; n.sh = sh || 0; return n; };
  const usableW = (n) => n.w - (n.sw || 0), usableH = (n) => n.h - (n.sh || 0);
  // A part dimension too big for the table saw (with the allowance) can only be cut with the track
  // saw anyway: no allowance for it, and it may fill a piece edge to edge.
  const trackOnly = (d, ctx) => ctx.bd && ctx.allow > 0 && d + ctx.allow > ctx.tsMax + EPS;
  const fitsW = (n, d, ctx) => d <= (trackOnly(d, ctx) ? n.w : usableW(n)) + EPS;
  const fitsH = (n, d, ctx) => d <= (trackOnly(d, ctx) ? n.h : usableH(n)) + EPS;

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

  /* Which saw makes a cut on a w x h piece: 'ts' (table saw), 'bd' (track saw) or null (neither can).
   * H cuts run along x (length = w, piece width across the table = h); V cuts the other way. */
  function sawFor(o, w, h, ctx) {
    if (!ctx.bd) return 'ts';
    const len = o === 'H' ? w : h, across = o === 'H' ? h : w;
    if (across <= ctx.tsMax + EPS) return 'ts';
    if (len <= ctx.bdMax + EPS) return 'bd';
    return null;
  }
  /* Directions in which a part can be cut out of free rectangle fr, with how many track cuts each. */
  function allowedDirs(fr, pw, ph, ctx) {
    if (!ctx.bd) return null;
    const out = [], A = ctx.allow, k = ctx.kerf;
    // [orientation, piece w, piece h, room left beside the part]
    const tryDir = (d, cuts) => {
      let bd = 0;
      for (const c of cuts) {
        const sw = sawFor(c[0], c[1], c[2], ctx);
        if (!sw) return;
        // a track cut that sets the part's size needs room to be cut oversize instead, unless the part
        // is too big for the table saw that way anyway (then only the track saw can cut it)
        if (sw === 'bd') { bd++; if (A > 0 && c[3] <= A + k + EPS && c[4] + A <= ctx.tsMax + EPS) return; }
      }
      out.push({ d, bd });
    };
    tryDir('H', [fr.h - ph > EPS && ['H', fr.w, fr.h, fr.h - ph, ph], fr.w - pw > EPS && ['V', fr.w, ph, fr.w - pw, pw]].filter(Boolean));
    tryDir('V', [fr.w - pw > EPS && ['V', fr.w, fr.h, fr.w - pw, pw], fr.h - ph > EPS && ['H', pw, fr.h, fr.h - ph, ph]].filter(Boolean));
    return out;
  }

  function place(sheet, fr, item, pw, ph, rotated, dir, ctx) {
    const k = ctx.kerf, A = ctx.allow;
    sheet.free.splice(sheet.free.indexOf(fr), 1);
    const { x, y, w, h } = fr;
    const mk = (...a) => { const n = mkNode(...a); n.panel = fr.panel; return n; };
    const addFree = (n) => { if (n.w > EPS && n.h > EPS) sheet.free.push(n); };
    const mark = (node) => markCut(node, ctx);
    const exact = (node) => (node.cut.bd ? A : 0); // a track cut never gives an exact size
    // A track cut that would set the part's size is made oversize instead (by the allowance);
    // the table saw then cuts the part to size out of that piece.
    if (A > 0 && ctx.bd) {
      const cuts = dir === 'H'
        ? [['H', w, h, h - ph], ['V', w, h - ph > EPS ? ph : h, w - pw]]
        : [['V', w, h, w - pw], ['H', w - pw > EPS ? pw : w, h, h - ph]];
      for (let ci = 0; ci < cuts.length; ci++) {
        const [o, cw, ch, room] = cuts[ci];
        if (room <= A + k + EPS || sawFor(o, cw, ch, ctx) !== 'bd') continue;
        if ((o === 'H' ? ph : pw) + A > ctx.tsMax + EPS) continue; // too big for the table saw: track cut it is
        if (ci === 1 && sawFor(o, w, h, ctx) !== 'bd') {
          // The oversize cut only works on the piece left after the first cut: make that cut, then go on.
          let piece, rest;
          if (dir === 'H') {
            fr.cut = { o: 'H', pos: y + ph, a: x, b: x + w, pieceW: w, pieceH: h, off: ph };
            mark(fr);
            piece = slack(mk(x, y, w, ph), fr.sw, exact(fr));
            rest = slack(mk(x, y + ph + k, w, h - ph - k), fr.sw, A);
          } else {
            fr.cut = { o: 'V', pos: x + pw, a: y, b: y + h, pieceW: w, pieceH: h, off: pw };
            mark(fr);
            piece = slack(mk(x, y, pw, h), exact(fr), fr.sh);
            rest = slack(mk(x + pw + k, y, w - pw - k, h, fr.kind), A, fr.sh);
          }
          fr.children = [piece].concat(rest.w > EPS && rest.h > EPS ? [rest] : []);
          addFree(rest);
          sheet.free.push(piece);
          return place(sheet, piece, item, pw, ph, rotated, dir, ctx);
        }
        let piece, rest;
        if (o === 'H') {
          fr.cut = { o: 'H', pos: y + ph + A, a: x, b: x + w, pieceW: w, pieceH: h, off: ph + A };
          piece = slack(mk(x, y, w, ph + A), fr.sw, A);
          rest = slack(mk(x, y + ph + A + k, w, h - ph - A - k), fr.sw, A);
        } else {
          fr.cut = { o: 'V', pos: x + pw + A, a: y, b: y + h, pieceW: w, pieceH: h, off: pw + A };
          piece = slack(mk(x, y, pw + A, h), A, fr.sh);
          rest = slack(mk(x + pw + A + k, y, w - pw - A - k, h, fr.kind), A, fr.sh);
        }
        mark(fr);
        fr.children = [piece, rest];
        addFree(rest);
        sheet.free.push(piece);
        return place(sheet, piece, item, pw, ph, rotated, dir, ctx);
      }
    }
    const part = { name: item.name, pi: item.pi, l: item.l, w: item.w, x, y, pw, ph, rotated };
    if (fr.panel != null) { sheet.ptypes = sheet.ptypes || {}; (sheet.ptypes[fr.panel] = sheet.ptypes[fr.panel] || new Set()).add(item.pi); }
    if (dir === 'H') {
      let top = fr;
      if (h - ph > EPS) {
        fr.cut = { o: 'H', pos: y + ph, a: x, b: x + w, pieceW: w, pieceH: h, off: ph };
        mark(fr);
        top = slack(mk(x, y, w, ph), fr.sw, exact(fr));
        fr.children = [top];
        const bh = h - ph - k;
        if (bh > EPS) { const b = slack(mk(x, y + ph + k, w, bh), fr.sw, A); fr.children.push(b); addFree(b); }
      }
      if (w - pw > EPS) {
        top.cut = { o: 'V', pos: x + pw, a: y, b: y + ph, pieceW: w, pieceH: ph, off: pw };
        mark(top);
        const pn = mk(x, y, pw, ph); pn.part = part;
        top.children = [pn];
        const rw = w - pw - k;
        if (rw > EPS) { const r = slack(mk(x + pw + k, y, rw, ph, top.kind), A, top.sh); top.children.push(r); addFree(r); }
      } else top.part = part;
    } else {
      let left = fr;
      if (w - pw > EPS) {
        fr.cut = { o: 'V', pos: x + pw, a: y, b: y + h, pieceW: w, pieceH: h, off: pw };
        mark(fr);
        left = slack(mk(x, y, pw, h), exact(fr), fr.sh);
        fr.children = [left];
        const rw = w - pw - k;
        if (rw > EPS) { const r = slack(mk(x + pw + k, y, rw, h, fr.kind), A, fr.sh); fr.children.push(r); addFree(r); }
      }
      if (h - ph > EPS) {
        left.cut = { o: 'H', pos: y + ph, a: x, b: x + pw, pieceW: pw, pieceH: h, off: ph };
        mark(left);
        const pn = mk(x, y, pw, ph); pn.part = part;
        left.children = [pn];
        const bh = h - ph - k;
        if (bh > EPS) { const b = slack(mk(x, y + ph + k, pw, bh), left.sw, A); left.children.push(b); addFree(b); }
      } else left.part = part;
    }
  }

  const keyOf = (c) => (c.bd ? 'B' : (c.o === 'H' ? 'R' : 'X') + '|' + Math.round(c.off * 1024));

  const mk = mkNode;
  function markCut(node, ctx) {
    node.cut.len = node.cut.o === 'H' ? node.w : node.h;
    node.cut.bd = sawFor(node.cut.o, node.w, node.h, ctx) === 'bd';
  }
  /* Breakdown plan for a new sheet: track-saw it into columns `cw` wide, then cut each column into
   * panels no taller than the table saw takes (first panel `ph` tall). Parts then go into the panels. */
  function buildPattern(s, ctx) {
    const { cw, ph } = ctx.pattern, k = ctx.kerf;
    const cols = [], chain = [], panels = [];
    let node = s.root;
    while (node.w > cw + k + EPS) {
      node.cut = { o: 'V', pos: node.x + cw, a: node.y, b: node.y + node.h, pieceW: node.w, pieceH: node.h, off: cw };
      markCut(node, ctx);
      const A = node.cut.bd ? ctx.allow : 0;
      const col = slack(mk(node.x, node.y, cw, node.h), A, node.sh);
      const right = slack(mk(node.x + cw + k, node.y, node.w - cw - k, node.h), ctx.allow, node.sh);
      node.children = [col, right];
      chain.push(node); cols.push(col);
      node = right;
    }
    cols.push(node);
    for (const col of cols) {
      let n = col;
      while (n.h > ctx.tsMax + EPS && n.h - ph - k > EPS) {
        n.cut = { o: 'H', pos: n.y + ph, a: n.x, b: n.x + n.w, pieceW: n.w, pieceH: n.h, off: ph };
        markCut(n, ctx);
        const top = slack(mk(n.x, n.y, n.w, ph), n.sw, n.cut.bd ? ctx.allow : 0), bot = slack(mk(n.x, n.y + ph + k, n.w, n.h - ph - k), n.sw, ctx.allow);
        n.children = [top, bot];
        panels.push(top);
        n = bot;
      }
      panels.push(n);
    }
    panels.forEach((p, i) => (p.panel = i + 1));
    s.free = panels; s.cols = cols; s.chain = chain;
  }
  /* Column-per-part-type plan: columns are opened as needed, each sized for the part that opens it
   * (as many across as the table saw takes), and cut into panels holding whole rows of that part. */
  function openColumn(s, ctx, pw, ph) {
    const raw = s.raw, k = ctx.kerf, T = ctx.tsMax, A = ctx.allow;
    if (!raw || !fitsW(raw, pw, ctx) || !fitsH(raw, ph, ctx)) return null;
    const Aw = trackOnly(pw, ctx) ? 0 : A;
    const across = Math.max(1, Math.floor((Math.min(T, ctx.bdMax) - Aw + k + EPS) / (pw + k)));
    const cw = Math.min(across * (pw + k) - k + Aw, raw.w);
    let col;
    if (raw.w > T + EPS && raw.w - cw - k > EPS) {
      raw.cut = { o: 'V', pos: raw.x + cw, a: raw.y, b: raw.y + raw.h, pieceW: raw.w, pieceH: raw.h, off: cw };
      markCut(raw, ctx);
      if (!raw.cut.bd && raw.cut.len > ctx.bdMax + EPS) { raw.cut = null; return null; }
      col = slack(mk(raw.x, raw.y, cw, raw.h), raw.cut.bd ? A : 0, raw.sh);
      if (!fitsW(col, pw, ctx)) { raw.cut = null; return null; }
      const rest = slack(mk(raw.x + cw + k, raw.y, raw.w - cw - k, raw.h), A, raw.sh);
      raw.children = [col, rest];
      s.chain.push(raw); s.cols.push(col);
      s.raw = rest;
    } else { col = raw; s.cols.push(col); s.raw = null; }
    const rows = Math.max(1, Math.floor((T - A + k + EPS) / (ph + k)));
    const p1 = Math.min(rows * (ph + k) - k + A, col.h);
    const made = [];
    let n = col;
    while (n.h > T + EPS && n.h - p1 - k > EPS) {
      n.cut = { o: 'H', pos: n.y + p1, a: n.x, b: n.x + n.w, pieceW: n.w, pieceH: n.h, off: p1 };
      markCut(n, ctx);
      const top = slack(mk(n.x, n.y, n.w, p1), n.sw, n.cut.bd ? A : 0), bot = slack(mk(n.x, n.y + p1 + k, n.w, n.h - p1 - k), n.sw, A);
      n.children = [top, bot];
      made.push(top); n = bot;
    }
    made.push(n);
    made.forEach((p) => { p.panel = ++s.panelNo; s.free.push(p); });
    return made;
  }
  const hasPart = (n) => !!(n.part || (n.children || []).some(hasPart));
  // Columns past the last one used are left as one leftover piece: no need to cut them up.
  function prunePattern(s) {
    if (!s.cols) return;
    let last = -1;
    s.cols.forEach((c, i) => { if (hasPart(c)) last = i; });
    if (last < 0 || last >= s.cols.length - 1) return;
    const parent = s.chain[last];
    const old = parent.children[1];
    const left = mk(old.x, old.y, old.w, old.h);
    parent.children[1] = left;
    s.free = s.free.filter((f) => f.x < old.x - EPS).concat([left]);
  }

  function packOnce(items, ctx, fit, split, rng) {
    const sheets = [];
    const unplaced = [];
    const newSheet = () => {
      const root = mk(ctx.trim, ctx.trim, ctx.uw, ctx.uh, 'sheet');
      const s = { root, free: [root] };
      if (ctx.pattern && ctx.pattern.lazy) Object.assign(s, { free: [], raw: root, cols: [], chain: [], panelNo: 0 });
      else if (ctx.pattern) buildPattern(s, ctx);
      sheets.push(s);
      return s;
    };
    for (const it of items) {
      let best = null;
      const consider = (si, sh, fr) => {
        const tryO = (pw, ph, rotated) => {
          if (fitsW(fr, pw, ctx) && fitsH(fr, ph, ctx)) {
            const dirs = allowedDirs(fr, pw, ph, ctx);
            if (dirs && !dirs.length) return;
            let aff = 0;
            if (ctx.affinity && fr.panel != null) {
              const set = sh.ptypes && sh.ptypes[fr.panel];
              aff = !set || !set.size ? 1 : set.has(it.pi) ? (set.size === 1 ? 0 : 1) : 3;
            }
            const s = si * 1e10 + (dirs ? Math.min(...dirs.map((d) => d.bd)) * 1e8 : 0) + aff * 1e7 + fitScore(fit, fr, pw, ph);
            if (!best || s < best.s) best = { s, sh, fr, pw, ph, rotated, dirs, aff };
          }
        };
        tryO(it.l, it.w, false);
        if (it.rot && Math.abs(it.l - it.w) > EPS) tryO(it.w, it.l, true);
      };
      sheets.forEach((sh, si) => sh.free.forEach((fr) => consider(si, sh, fr)));
      if (ctx.pattern && ctx.pattern.lazy && (!best || best.aff >= 2)) {
        // no panel for this part type yet: open a new column for it (on a sheet that has room)
        const orients = [[it.l, it.w]].concat(it.rot && Math.abs(it.l - it.w) > EPS ? [[it.w, it.l]] : []);
        let opened = null;
        for (let si = 0; si < sheets.length && !opened; si++) {
          for (const [pw, ph] of orients) { const m = openColumn(sheets[si], ctx, pw, ph); if (m) { opened = { si, m }; break; } }
        }
        if (!opened && !best && it.fitsEmpty && sheets.length < ctx.maxSheets) {
          const sh = newSheet();
          for (const [pw, ph] of orients) { const m = openColumn(sh, ctx, pw, ph); if (m) { opened = { si: sheets.length - 1, m }; break; } }
          if (!opened) sheets.pop();
        }
        if (opened) { const before = best; best = null; opened.m.forEach((fr) => consider(opened.si, sheets[opened.si], fr)); if (!best) best = before; }
      } else if (!best && it.fitsEmpty && sheets.length < ctx.maxSheets) {
        const sh = newSheet();
        sh.free.forEach((fr) => consider(sheets.length - 1, sh, fr));
        if (!best) sheets.pop(); // breakdown limits can make a part unplaceable
      }
      if (!best) { unplaced.push(it); continue; }
      let dir = chooseSplit(split, best.fr, best.pw, best.ph, rng);
      if (best.dirs) {
        const minBd = Math.min(...best.dirs.map((d) => d.bd));
        const ok = best.dirs.filter((d) => d.bd === minBd).map((d) => d.d);
        if (!ok.includes(dir)) dir = ok[0];
      }
      // A leftover too narrow for any part (e.g. the trim allowance) is cut off the whole piece
      // first, once, rather than off every strip cut from it.
      if (ctx.allow > 0 && (ctx.trimFirst === 'all' || (ctx.trimFirst instanceof Set && ctx.trimFirst.has(it.pi)))) {
        const fr = best.fr, lw = fr.w - best.pw, lh = fr.h - best.ph;
        const can = (d) => !best.dirs || best.dirs.some((x) => x.d === d && x.bd === Math.min(...best.dirs.map((y) => y.bd)));
        if (dir === 'H' && lw > EPS && lw < ctx.minX + ctx.kerf - EPS && lh > EPS && can('V')) dir = 'V';
        else if (dir === 'V' && lh > EPS && lh < ctx.minY + ctx.kerf - EPS && lw > EPS && can('H')) dir = 'H';
      }
      place(best.sh, best.fr, it, best.pw, best.ph, best.rotated, dir, ctx);
    }
    sheets.forEach((sh) => { if (sh.raw) { sh.free.push(sh.raw); sh.raw = null; } else prunePattern(sh); });
    let unplacedArea = 0, sumSq = 0, cuts = 0, bdCuts = 0, mix = 0;
    // mix: extra part types sharing a panel (more types per panel = more sorting and handling)
    sheets.forEach((sh) => Object.values(sh.ptypes || {}).forEach((set) => (mix += Math.max(0, set.size - 1))));
    const keys = new Set();
    unplaced.forEach((u) => (unplacedArea += u.l * u.w));
    // Estimated settings when cutting panel batch by panel batch: settings needed per group of panels
    // holding the same part types (without panels: per job).
    const walk = (n, sh) => {
      if (n.cut) {
        cuts++;
        if (n.cut.bd) bdCuts++;
        else {
          const set = n.panel != null && sh.ptypes && sh.ptypes[n.panel];
          keys.add((set ? [...set].sort((a, b) => a - b).join(',') : '*') + '#' + keyOf(n.cut));
        }
      }
      (n.children || []).forEach((c) => walk(c, sh));
    };
    sheets.forEach((s) => { s.free.forEach((f) => (sumSq += (f.w * f.h) ** 2)); walk(s.root, s); });
    const setups = keys.size;
    const score = ctx.mode === 'strip'
      ? [unplacedArea, sheets.length, bdCuts + setups, bdCuts, mix, cuts, -sumSq]
      : [unplacedArea, sheets.length, bdCuts + setups, bdCuts, mix, -sumSq, cuts];
    return { sheets, unplaced, score, fit, split, pattern: ctx.pattern, mix };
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
  /* Lay pieces out as a stack along o inside the w x h rectangle at (x, y), with `tail` (leftover or
   * other subtree) after them. When the stack is too wide for the table saw but the track saw can cut
   * across it, cut it in two first (one track cut) so both halves fit the table saw. */
  function buildStack(o, x, y, w, h, pieces, tail, ctx) {
    const k = ctx.kerf, H = o === 'H';
    const along = H ? h : w;
    const place = (node, p) => { shift(node, H ? x - node.x : p - node.x, H ? p - node.y : y - node.y); return node; };
    const start = H ? y : x;
    if (!pieces.length) return tail ? place(tail, start) : null;
    if (pieces.length === 1 && !tail && along - pieces[0].off <= EPS) return place(pieces[0].node, start);
    const n = mk(x, y, w, h);
    const cutAt = (off) => {
      n.cut = { o, pos: start + off, a: H ? x : y, b: H ? x + w : y + h, pieceW: w, pieceH: h, off };
      n.cut.len = H ? w : h;
      n.cut.bd = sawFor(o, w, h, ctx) === 'bd';
    };
    const sub = (p0, size, ps, t) => buildStack(o, H ? x : p0, H ? p0 : y, H ? w : size, H ? size : h, ps, t, ctx);
    if (sawFor(o, w, h, ctx) === 'bd' && pieces.length + (tail ? 1 : 0) >= 3) {
      // biggest front group that the table saw can handle
      let m = 0, S = 0;
      for (let i = 0; i < pieces.length; i++) {
        const nS = S + (i ? k : 0) + pieces[i].off;
        if (nS > ctx.tsMax + EPS) break;
        m = i + 1; S = nS;
      }
      if (m >= 2 && (m < pieces.length || tail)) {
        cutAt(S);
        const top = sub(start, S, pieces.slice(0, m), null);
        const rest = along - S - k;
        const bot = rest > EPS ? sub(start + S + k, rest, pieces.slice(m), tail) : null;
        n.children = [top].concat(bot ? [bot] : []);
        return n;
      }
    }
    const p0 = pieces[0];
    cutAt(p0.off);
    const rest = along - p0.off - k;
    const bot = rest > EPS ? sub(start + p0.off + k, rest, pieces.slice(1), tail) : null;
    n.children = [place(p0.node, start)].concat(bot ? [bot] : []);
    return n;
  }
  // order: { H: 'asc'|'desc'|null, V: same }: how to sort pieces in rip (H) and crosscut (V) stacks
  function reorderStacks(res, ctx, order) {
    const rebuild = (n) => {
      if (!n || !n.cut) { (n && n.children || []).forEach((c, i) => (n.children[i] = rebuild(c))); return n; }
      const o = n.cut.o;
      const chain = [];
      let cur = n;
      while (cur && cur.cut && cur.cut.o === o && cur.children && cur.children.length) {
        chain.push(cur);
        cur = cur.children.length > 1 ? cur.children[1] : null;
      }
      const tail = chain[chain.length - 1].children[1] || null;
      if (chain.length < 2 || (ctx.allow > 0 && chain.some((c) => c.cut.bd))) { n.children = n.children.map(rebuild); return n; }
      const pieces = chain.map((c) => ({ node: rebuild(c.children[0]), off: c.cut.off }));
      const t = tail ? rebuild(tail) : null;
      if (order[o]) { const dirn = order[o] === 'asc' ? 1 : -1; pieces.sort((a, b) => dirn * (a.off - b.off)); }
      return buildStack(o, n.x, n.y, n.w, n.h, pieces, t, ctx);
    };
    res.sheets.forEach((s) => (s.root = rebuild(s.root)));
    return res;
  }
  function finishBest(res, ctx, input, ms, tries) {
    let best = finish(res, ctx, input, ms, tries), bestRes = res;
    for (const H of ['desc', 'asc', null]) for (const V of ['desc', 'asc', null]) {
      const v = reorderStacks(cloneRes(res), ctx, { H, V });
      const f = finish(v, ctx, input, ms, tries);
      const a = [f.stats.breakdownCuts + f.stats.setups, f.stats.breakdownCuts, f.stats.cutCount], b = [best.stats.breakdownCuts + best.stats.setups, best.stats.breakdownCuts, best.stats.cutCount];
      if (cmpArr(a, b) < 0) { best = f; bestRes = v; }
    }
    Object.defineProperty(best, 'variant', { value: bestRes });
    return best;
  }

  /* Column widths and panel heights worth trying for the breakdown plan: widths that hold 1-3 parts
   * side by side, heights that hold a whole number of strips, all within the table saw's limit. */
  function breakdownPatterns(parts, ctx) {
    if (!ctx.bd || ctx.uh <= ctx.tsMax + EPS || ctx.uh > ctx.bdMax + EPS) return [];
    const k = ctx.kerf, lim = Math.min(ctx.tsMax, ctx.bdMax);
    const xs = new Set(), ys = new Set();
    parts.forEach((p) => { xs.add(p.l); ys.add(p.w); if (p.rot) { xs.add(p.w); ys.add(p.l); } });
    const r = (v) => Math.round(v * 64) / 64;
    const widths = new Set();
    const X = [...xs];
    X.forEach((a) => { widths.add(r(a)); X.forEach((b) => { widths.add(r(a + b + k)); X.forEach((c) => widths.add(r(a + b + c + 2 * k))); }); });
    const A = ctx.allow;
    const W = [...widths].map((v) => (v + A <= lim + EPS ? v + A : v)).filter((v) => v <= lim + EPS).sort((a, b) => b - a).slice(0, 8);
    const H = new Set([r(ctx.tsMax)]);
    ys.forEach((d) => { const n = Math.floor((ctx.tsMax - A + k) / (d + k)); if (n >= 1) H.add(r(n * (d + k) - k + A)); });
    const Hs = [...H].filter((v) => v <= ctx.tsMax + EPS && v < ctx.uh).sort((a, b) => b - a).slice(0, 3);
    const out = [{ lazy: true }];
    W.forEach((cw) => Hs.forEach((ph) => out.push({ cw, ph })));
    return out;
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
      tsMax: input.tsMax > 0 ? input.tsMax : Infinity,
      allow: input.allow > 0 ? input.allow : 0,
    };
    const items = [];
    input.parts.forEach((p, pi) => {
      const fitsN = p.l <= ctx.uw + EPS && p.w <= ctx.uh + EPS;
      const fitsR = p.rot && p.w <= ctx.uw + EPS && p.l <= ctx.uh + EPS;
      for (let i = 0; i < p.qty; i++) items.push({ pi, name: p.name, l: p.l, w: p.w, rot: p.rot, fitsEmpty: fitsN || fitsR });
    });
    // smallest part size along the sheet's length (x) and width (y), turning parts where allowed
    ctx.minX = Math.min(...input.parts.map((p) => (p.rot ? Math.min(p.l, p.w) : p.l)));
    ctx.minY = Math.min(...input.parts.map((p) => (p.rot ? Math.min(p.l, p.w) : p.w)));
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
    const patterns = breakdownPatterns(input.parts, ctx);
    const runP = (order, f, s, pat, aff) => { ctx.pattern = pat; ctx.affinity = aff; run(order, f, s, rng); ctx.pattern = null; ctx.affinity = false; };
    // With a trim allowance, try both: trimming whole pieces first, and trimming strip by strip.
    const trimModes = ctx.allow > 0 ? [null, 'all'] : [null];
    const budget = input.budgetMs || 350;
    for (const tf of trimModes) {
      ctx.trimFirst = tf;
      for (const sk of sortKeys) {
        if (tf && performance.now() - t0 > budget) break; // big jobs: the second pass only while time allows
        const order = items.slice().sort(SORTS[sk]);
        for (const f of fits) for (const s of splits) run(order, f, s, rng);
        for (const pat of patterns) for (const f of fits.slice(0, 2)) for (const s of splits.slice(0, 2)) { runP(order, f, s, pat, true); runP(order, f, s, pat, false); }
      }
    }
    while (performance.now() - t0 < budget && items.length > 1) {
      const sk = sortKeys[Math.floor(rng() * sortKeys.length)];
      const noise = 0.05 + rng() * 0.4;
      const order = items.slice().sort(SORTS[sk]);
      for (let i = 0; i < order.length - 1; i++) {
        if (rng() < noise) { const t = order[i]; order[i] = order[i + 1]; order[i + 1] = t; }
      }
      const f = fits[Math.floor(rng() * fits.length)];
      const s = mode === 'strip' ? 'strip' : rng() < 0.5 ? splits[Math.floor(rng() * splits.length)] : 'rand';
      // trim style chosen per part type: whole piece first for some, strip by strip for others
      ctx.trimFirst = ctx.allow > 0 ? new Set(input.parts.map((p, pi) => (rng() < 0.5 ? pi : -1))) : null;
      if (patterns.length && rng() < 0.6) runP(order, f, s, patterns[Math.floor(rng() * patterns.length)], rng() < 0.7);
      else run(order, f, s, rng);
    }
    const ms = performance.now() - t0;
    // fewest parts left over, fewest sheets, then least work (track cuts + fence/stop settings)
    const scoreOf = (cand, f) => [cand.score[0], f.stats.sheetCount, f.stats.breakdownCuts + f.stats.setups, f.stats.breakdownCuts, cand.mix || 0, f.stats.cutCount];
    const ranked = pool.map((cand) => { const f = finishBest(cand, ctx, input, ms, tries); return { cand, f, sc: scoreOf(cand, f) }; })
      .sort((a, b) => cmpArr(a.sc, b.sc));
    // The best few get a more thorough search for the cut order (which panel batch to start with).
    ctx.thorough = true;
    let best = null;
    for (const r of ranked.slice(0, 4)) {
      const f2 = finish(r.f.variant, ctx, input, ms, tries);
      const f = f2.stats.setups <= r.f.stats.setups ? f2 : r.f, sc = scoreOf(r.cand, f);
      if (!best || cmpArr(sc, best.sc) < 0) best = { f, sc };
    }
    ctx.thorough = false;
    return best.f;
  }

  /* Order the cuts of a job. Track-saw cuts come first, longest first. Then the job is cut one panel
   * at a time (a panel = a piece the track saw made), so each panel's parts are finished, stacked and
   * labelled before the next is picked up. Inside a panel, cuts are batched by fence / stop setting,
   * and the next panel is one that can start at the current setting where possible. A cut can only
   * be made once the piece it is made on exists. Without a track saw the whole job is one panel. */
  function sequence(all, thorough) {
    const children = all.map(() => []);
    all.forEach((c) => { if (c.dep >= 0) children[c.dep].push(c.id); });
    const keys = all.map(keyOf);
    const unitOf = (id) => all[id].unit;
    const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

    function run(strategy, firstUnit) {
      const avail = new Set(all.filter((c) => c.dep < 0).map((c) => c.id));
      const remaining = {};
      all.forEach((c, i) => { const rk = c.unit + '|' + keys[i]; remaining[rk] = (remaining[rk] || 0) + 1; });
      const groups = [];
      let curKey = null, curUnit = null, changes = 0, doneCount = 0;
      const closure = (ids, key) => {
        const st = ids.filter((id) => keys[id] === key);
        let n = 0;
        while (st.length) { const id = st.pop(); n++; children[id].forEach((ch) => { if (keys[ch] === key) st.push(ch); }); }
        return n;
      };
      while (doneCount < all.length) {
        const av = [...avail];
        let id, key, unit;
        const bs = av.filter((i) => keys[i] === 'B');
        if (bs.length) {
          id = bs.reduce((b, c) => (all[c].len > all[b].len + EPS || (Math.abs(all[c].len - all[b].len) <= EPS && c < b) ? c : b));
          key = 'B'; unit = -1;
        } else {
          let inU = curUnit != null ? av.filter((i) => unitOf(i) === curUnit) : [];
          if (!inU.length) {
            const units = [...new Set(av.map(unitOf))];
            const startsHere = (u) => (av.some((i) => unitOf(i) === u && keys[i] === curKey) ? 1 : 0);
            units.sort((a, b) => (curUnit == null && firstUnit != null ? (b === firstUnit) - (a === firstUnit) : 0) || startsHere(b) - startsHere(a) || a - b);
            curUnit = units[0];
            inU = av.filter((i) => unitOf(i) === curUnit);
          }
          let cands = inU.filter((i) => keys[i] === curKey);
          if (!cands.length) {
            let bestK = null;
            for (const k of new Set(inU.map((i) => keys[i]))) {
              const cl = closure(inU, k), full = cl === remaining[curUnit + '|' + k] ? 1 : 0, rip = k[0] === 'R' ? 1 : 0;
              const sc = strategy === 'closure' ? [cl] : strategy === 'norevisit' ? [full, cl] : [rip, full, cl];
              if (!bestK || cmp(sc, bestK.sc) > 0) bestK = { k, sc };
            }
            curKey = bestK.k;
            changes++;
            cands = inU.filter((i) => keys[i] === curKey);
          }
          id = Math.min(...cands); key = curKey; unit = curUnit;
        }
        const last = groups[groups.length - 1];
        if (!last || last.key !== key || last.unit !== unit) groups.push({ key, unit, ids: [] });
        avail.delete(id);
        children[id].forEach((ch) => avail.add(ch));
        remaining[all[id].unit + '|' + keys[id]]--;
        groups[groups.length - 1].ids.push(id);
        doneCount++;
      }
      return { groups, changes };
    }
    let best = null;
    const starts = !thorough ? [null] : [null].concat([...new Set(all.filter((c) => c.unit >= 0).map((c) => c.unit))].slice(0, 12));
    for (const s of ['norevisit', 'closure', 'ripfirst']) for (const u of starts) {
      const r = run(s, u);
      if (!best || r.changes < best.changes || (r.changes === best.changes && r.groups.length < best.groups.length)) best = r;
    }
    let n = 0;
    const out = best.groups.map((g) => {
      const cuts = g.ids.map((id) => { all[id].n = ++n; return all[id]; });
      const c0 = cuts[0];
      return { type: g.key === 'B' ? 'breakdown' : c0.o === 'H' ? 'rip' : 'xcut', value: g.key === 'B' ? null : c0.off, unit: g.unit, cuts };
    });
    return { groups: out, setups: best.changes };
  }

  const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

  function finish(res, ctx, input, ms, tries) {
    const all = [];
    const unitInfo = [];
    const newUnit = (n, idx) => { unitInfo.push({ sheet: idx + 1, x: n.x, y: n.y, w: n.w, h: n.h, types: new Set() }); return unitInfo.length - 1; };
    const sheets = res.sheets.map((s, idx) => {
      const parts = [], cuts = [];
      // panels: the pieces the track saw makes. Without a track saw the whole job is one unit.
      const walk = (n, dep, unit) => {
        if (n.part) { parts.push(n.part); if (unit >= 0) unitInfo[unit].types.add(n.part.pi); }
        let me = dep;
        if (n.cut) {
          const c = Object.assign({ sheet: idx + 1, id: all.length, dep, unit: n.cut.bd ? -1 : unit }, n.cut);
          all.push(c); cuts.push(c); me = c.id;
        }
        (n.children || []).forEach((ch) => walk(ch, me, n.cut && n.cut.bd ? newUnit(ch, idx) : unit));
      };
      walk(s.root, -1, ctx.bd ? newUnit(s.root, idx) : -2);

      const partArea = parts.reduce((a, p) => a + p.pw * p.ph, 0);
      const out = { index: idx + 1, parts, cuts, offcuts: s.free.slice(), partArea, panels: [] };
      Object.defineProperty(out, 'tree', { value: s.root }); // for tests
      return out;
    });
    // Panels holding the same part types are worked as one batch (e.g. rip every "Side" panel into
    // strips, then crosscut all the Side strips): one kind of part in hand, nothing to sort.
    const batchOf = {};
    unitInfo.forEach((u, i) => { const sig = [...u.types].sort((a, b) => a - b).join(',') || 'e' + i; if (!(sig in batchOf)) batchOf[sig] = i; u.batch = batchOf[sig]; });
    all.forEach((c) => { c.panelUnit = c.unit; if (c.unit >= 0) c.unit = unitInfo[c.unit].batch; });
    const seq = sequence(all, ctx.thorough);
    // Letter the panels in the order they are cut, so the drawing and the cut steps match.
    if (ctx.bd) {
      let next = 0;
      const lettered = {};
      seq.groups.forEach((g) => {
        if (g.unit < 0) return;
        const ls = [];
        g.cuts.forEach((c) => {
          const pu = c.panelUnit;
          if (!(pu in lettered)) {
            lettered[pu] = letter(next++);
            const u = unitInfo[pu];
            sheets[u.sheet - 1].panels.push({ letter: lettered[pu], x: u.x, y: u.y, w: u.w, h: u.h });
          }
          if (!ls.includes(lettered[pu])) ls.push(lettered[pu]);
          c.panel = lettered[pu];
        });
        g.panels = ls;
        g.parts = [...unitInfo[g.cuts[0].panelUnit].types];
      });
    }
    const sheetArea = input.L * input.W;
    const totalPart = sheets.reduce((a, s) => a + s.partArea, 0);
    return {
      sheets,
      unplaced: res.unplaced,
      sequence: seq.groups,
      mode: ctx.mode,
      L: input.L, W: input.W, kerf: ctx.kerf, trim: ctx.trim, bdMax: ctx.bd ? ctx.bdMax : null, tsMax: ctx.bd ? ctx.tsMax : null, allow: ctx.allow,
      stats: {
        sheetCount: sheets.length,
        partArea: totalPart,
        stockArea: sheets.length * sheetArea,
        yieldPct: sheets.length ? (100 * totalPart) / (sheets.length * sheetArea) : 0,
        cutCount: all.length,
        setups: seq.setups,
        breakdownCuts: all.filter((c) => c.bd).length,
        ms: Math.round(ms), tries, heuristic: res.fit + '/' + res.split + (res.pattern ? (res.pattern.lazy ? ' cols per part' : ` cols ${res.pattern.cw}/${res.pattern.ph}`) : ''),
      },
    };
  }

  global.PlyOpt = { optimize };
})(window);

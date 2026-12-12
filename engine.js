/* Motore di analisi allenamenti: decoder FIT, estrazione struttura, classificatore. UMD (browser + node). */
(function (root) {
  'use strict';
  const FIT_EPOCH = 631065600;

  /* ---------------- FIT decoder ---------------- */
  const BT = { 0: [1, 0xFF], 1: [1, 0x7F], 2: [1, 0xFF], 3: [2, 0x7FFF], 4: [2, 0xFFFF], 5: [4, 0x7FFFFFFF], 6: [4, 0xFFFFFFFF], 10: [1, 0], 11: [2, 0], 12: [4, 0] };
  function readNum(dv, pos, type, le) {
    switch (type) {
      case 0: case 2: case 10: { const v = dv.getUint8(pos); return v; }
      case 1: return dv.getInt8(pos);
      case 3: return dv.getInt16(pos, le);
      case 4: case 11: return dv.getUint16(pos, le);
      case 5: return dv.getInt32(pos, le);
      case 6: case 12: return dv.getUint32(pos, le);
      case 8: return dv.getFloat32(pos, le);
      default: return null;
    }
  }
  function valid(v, type) {
    if (v === null || v === undefined) return false;
    const b = BT[type]; if (!b) return type === 8 ? !isNaN(v) : false;
    if (type === 10 || type === 11 || type === 12) return v !== 0;
    return v !== b[1];
  }
  function parseFit(buf) {
    const dv = new DataView(buf);
    const hs = dv.getUint8(0);
    if (hs < 12 || String.fromCharCode(dv.getUint8(8), dv.getUint8(9), dv.getUint8(10), dv.getUint8(11)) !== '.FIT') throw new Error('Non è un file FIT');
    const dataSize = dv.getUint32(4, true);
    const end = Math.min(hs + dataSize, buf.byteLength);
    let pos = hs; const defs = {}; let lastTs = 0;
    const out = { records: [], laps: [], session: {} };
    while (pos < end) {
      const h = dv.getUint8(pos++);
      let local, isDef = false, hasDev = false, comp = false;
      if (h & 0x80) { comp = true; local = (h >> 5) & 3; }
      else { local = h & 0x0F; isDef = !!(h & 0x40); hasDev = !!(h & 0x20); }
      if (isDef) {
        pos++; const le = dv.getUint8(pos++) === 0;
        const gmn = dv.getUint16(pos, le); pos += 2;
        const nf = dv.getUint8(pos++); const fields = []; let size = 0;
        for (let i = 0; i < nf; i++) { const num = dv.getUint8(pos), sz = dv.getUint8(pos + 1), ty = dv.getUint8(pos + 2) & 0x1F; pos += 3; fields.push([num, sz, ty, size]); size += sz; }
        if (hasDev) { const nd = dv.getUint8(pos++); for (let i = 0; i < nd; i++) { size += dv.getUint8(pos + 1); pos += 3; } }
        defs[local] = { gmn, le, fields, size };
        continue;
      }
      const d = defs[local]; if (!d) throw new Error('FIT: definizione mancante');
      const base = pos; pos += d.size;
      const vals = {};
      for (const [num, sz, ty, off] of d.fields) {
        if (!(num === 253 || d.gmn === 20 || d.gmn === 19 || d.gmn === 18)) continue;
        const tsz = BT[ty] ? BT[ty][0] : (ty === 8 ? 4 : 0);
        if (!tsz || sz < tsz) continue;
        const v = readNum(dv, base + off, ty, d.le);
        if (valid(v, ty)) vals[num] = v;
      }
      if (comp) {
        const o = h & 0x1F; let ts = (lastTs & ~0x1F) + o; if (o < (lastTs & 0x1F)) ts += 32; lastTs = ts; vals[253] = ts;
      } else if (vals[253] !== undefined) lastTs = vals[253];
      if (d.gmn === 20 && vals[253] !== undefined) {
        const sp = vals[73] !== undefined ? vals[73] / 1000 : (vals[6] !== undefined ? vals[6] / 1000 : null);
        const al = vals[78] !== undefined ? vals[78] / 5 - 500 : (vals[2] !== undefined ? vals[2] / 5 - 500 : null);
        out.records.push([vals[253] + FIT_EPOCH, vals[5] !== undefined ? vals[5] / 100 : null, sp, vals[3] !== undefined ? vals[3] : null, al, vals[0] !== undefined ? vals[0] * 180 / 2147483648 : null, vals[1] !== undefined ? vals[1] * 180 / 2147483648 : null]);
      } else if (d.gmn === 19) {
        out.laps.push({ t0: (vals[2] !== undefined ? vals[2] : vals[253]) + FIT_EPOCH, time: vals[8] !== undefined ? vals[8] / 1000 : 0, dist: vals[9] !== undefined ? vals[9] / 100 : 0, hr: vals[15] || null, hrmax: vals[16] || null });
      } else if (d.gmn === 18) {
        out.session = { sport: vals[5], sub: vals[6], t0: vals[2] !== undefined ? vals[2] + FIT_EPOCH : null, dist: vals[9] !== undefined ? vals[9] / 100 : null, time: vals[8] !== undefined ? vals[8] / 1000 : null, hr: vals[16] || null, hrmax: vals[17] || null, cal: vals[11] || null };
      }
    }
    return out;
  }

  /* ---------------- utilità numeriche ---------------- */
  function smooth(x, w) {
    const n = x.length, p = w >> 1, out = new Float64Array(n);
    const pre = new Float64Array(n + w); // x padded: p front, w-1-p back
    const acc = new Float64Array(n + w + 1);
    for (let i = 0; i < n + w - 1; i++) { const j = i - p; const v = x[j < 0 ? 0 : (j >= n ? n - 1 : j)]; acc[i + 1] = acc[i] + v; }
    for (let i = 0; i < n; i++) out[i] = (acc[i + w] - acc[i]) / w;
    return out;
  }
  function percentile(arr, p) {
    const a = Array.from(arr).filter(v => !isNaN(v)).sort((x, y) => x - y); if (!a.length) return NaN;
    const k = (a.length - 1) * p / 100, f = Math.floor(k), c = Math.min(f + 1, a.length - 1);
    return a[f] + (a[c] - a[f]) * (k - f);
  }
  const mean = a => { let s = 0, n = 0; for (const v of a) if (!isNaN(v)) { s += v; n++; } return n ? s / n : NaN; };
  const median = a => percentile(a, 50);
  const std = a => { const m = mean(a); let s = 0, n = 0; for (const v of a) if (!isNaN(v)) { s += (v - m) ** 2; n++; } return n ? Math.sqrt(s / n) : NaN; };
  function otsu(x, bins) {
    bins = bins || 40;
    const lo = percentile(x, 3), hi = percentile(x, 97);
    const xs = []; for (const v of x) if (v >= lo && v <= hi) xs.push(v);
    if (xs.length < 50 || hi - lo < 0.05) return null;
    let mn = Infinity, mx = -Infinity; for (const v of xs) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const h = new Array(bins).fill(0), bw = (mx - mn) / bins || 1;
    for (const v of xs) { let b = Math.floor((v - mn) / bw); if (b >= bins) b = bins - 1; h[b]++; }
    const tot = xs.length, c = h.map((_, i) => mn + bw * (i + 0.5));
    let best = -1, thr = null;
    for (let i = 1; i < bins; i++) {
      let w0 = 0, s0 = 0; for (let k = 0; k < i; k++) { w0 += h[k]; s0 += h[k] * c[k]; }
      let w1 = 0, s1 = 0; for (let k = i; k < bins; k++) { w1 += h[k]; s1 += h[k] * c[k]; }
      const p0 = w0 / tot, p1 = w1 / tot; if (p0 < 0.05 || p1 < 0.05) continue;
      const m0 = s0 / w0, m1 = s1 / w1, s = p0 * p1 * (m1 - m0) ** 2;
      if (s > best) { best = s; thr = (c[i - 1] + c[i]) / 2; }
    }
    return thr;
  }
  function boolRuns(m) { const out = []; let i = 0; const n = m.length; while (i < n) { if (m[i]) { let j = i; while (j < n && m[j]) j++; out.push([i, j]); i = j; } else i++; } return out; }
  function bestWindow(x, w) { if (x.length < w) return NaN; let s = 0; for (let i = 0; i < w; i++) s += x[i]; let b = s; for (let i = w; i < x.length; i++) { s += x[i] - x[i - w]; if (s > b) b = s; } return b / w; }
  function polyfit1(xs, ys) { const n = xs.length; const mx = mean(xs), my = mean(ys); let sxx = 0, sxy = 0; for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); } const b = sxx ? sxy / sxx : 0; return [b, my - b * mx]; }

  /* ---------------- stream a 1 Hz ---------------- */
  function buildStream(rec) {
    if (rec.length < 30) return null;
    const t0 = rec[0][0], T = rec.map(r => r[0] - t0);
    const n = Math.floor(T[T.length - 1]) + 1; if (n < 60) return null;
    const hrI = [], alI = [];
    for (let i = 0; i < rec.length; i++) { if (rec[i][3] !== null) hrI.push(i); if (rec[i][4] !== null) alI.push(i); }
    const S = new Float64Array(n), H = new Float64Array(n).fill(NaN), A = new Float64Array(n).fill(NaN), P = new Uint8Array(n);
    function interp(idxs, col, g) { // linear on subset idxs
      return null;
    }
    // interpolazione generica
    function lin(Tarr, Varr, g) {
      let lo = 0, hi = Tarr.length - 1;
      if (g <= Tarr[0]) return Varr[0]; if (g >= Tarr[hi]) return Varr[hi];
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Tarr[m] <= g) lo = m; else hi = m; }
      const f = (g - Tarr[lo]) / ((Tarr[hi] - Tarr[lo]) || 1); return Varr[lo] + (Varr[hi] - Varr[lo]) * f;
    }
    const sv = rec.map(r => r[2] === null ? 0 : r[2]);
    const hT = hrI.map(i => T[i]), hV = hrI.map(i => rec[i][3]);
    const aT = alI.map(i => T[i]), aV = alI.map(i => rec[i][4]);
    for (let g = 0; g < n; g++) {
      S[g] = lin(T, sv, g);
      if (hrI.length > 10) H[g] = lin(hT, hV, g);
      if (alI.length > 10) A[g] = lin(aT, aV, g);
    }
    // pause: campione più vicino oltre 8 s
    let j = 0;
    for (let g = 0; g < n; g++) {
      while (j < T.length - 1 && T[j + 1] < g) j++;
      const d1 = Math.abs(T[j] - g), d2 = j + 1 < T.length ? Math.abs(T[j + 1] - g) : 1e9;
      if (Math.min(d1, d2) > 8) { P[g] = 1; S[g] = 0; }
    }
    const dI = []; for (let i = 0; i < rec.length; i++) if (rec[i][1] !== null) dI.push(i);
    const D = new Float64Array(n);
    if (dI.length > 10) { const dT = dI.map(i => T[i]), dV = dI.map(i => rec[i][1]); let mx = 0; for (let g = 0; g < n; g++) { let v = lin(dT, dV, g); if (v < mx) v = mx; mx = v; D[g] = v; } }
    else { let c = 0; for (let g = 0; g < n; g++) { D[g] = c; c += S[g]; } }
    return { S, H, A, P, D, hasHR: hrI.length > 10 };
  }

  function segmentsOf(S, win, minseg) {
    win = win || 9; minseg = minseg || 20;
    const v = smooth(S, win), n = v.length, mv = new Uint8Array(n); let cnt = 0;
    for (let i = 0; i < n; i++) if (v[i] > 0.9) { mv[i] = 1; cnt++; }
    if (cnt < 300) return { segs: [], thr: null };
    const xs = []; for (let i = 0; i < n; i++) if (mv[i]) xs.push(v[i]);
    const thr = otsu(xs); if (thr === null) return { segs: [], thr: null };
    const hi = new Uint8Array(n); for (let i = 0; i < n; i++) hi[i] = (v[i] > thr && mv[i]) ? 1 : 0;
    for (let it = 0; it < 3; it++) {
      for (const [a, b] of boolRuns(hi)) if (b - a < minseg) for (let k = a; k < b; k++) hi[k] = 0;
      const inv = new Uint8Array(n); for (let i = 0; i < n; i++) inv[i] = hi[i] ? 0 : 1;
      for (const [a, b] of boolRuns(inv)) if (b - a < minseg && a > 0 && b < n) for (let k = a; k < b; k++) hi[k] = 1;
    }
    const segs = []; let i = 0;
    while (i < n) { let j = i; while (j < n && hi[j] === hi[i]) j++; segs.push([i, j, hi[i] === 1]); i = j; }
    return { segs, thr };
  }

  const STD_D = [400, 500, 600, 750, 800, 1000, 1200, 1500, 2000, 3000, 4000, 5000];
  function nearStd(d) { let b = null, e = 9; for (const s of STD_D) { const r = Math.abs(d - s) / s; if (r < e) { e = r; b = s; } } return [b, e]; }
  const cv = a => { const m = mean(a); return m ? std(a) / m : NaN; };

  /* ---------------- migliori sforzi su distanze standard ---------------- */
  const PB_D = [400, 500, 800, 1000, 1609, 2000, 3000, 5000, 10000, 15000, 21098];
  function bestEfforts(D, S, H, n, hasHR) {
    const out = {}, still = new Int32Array(n + 1); for (let i = 0; i < n; i++) still[i + 1] = still[i] + (S[i] < 0.5 ? 1 : 0);
    const s5 = smooth(S, 5), total = D[n - 1] - D[0];
    for (const T of PB_D) {
      const Tm = T === 1609 ? 1609.34 : T === 21098 ? 21097.5 : T;
      if (total < Tm) continue;
      let best = Infinity, bi = -1, j = 1;
      for (let i = 0; i < n - 1; i++) {
        if (j < i + 1) j = i + 1;
        while (j < n && D[j] - D[i] < Tm) j++;
        if (j >= n) break;
        const dj = D[j] - D[j - 1], te = (j - 1) + (dj > 0 ? (D[i] + Tm - D[j - 1]) / dj : 1), el = te - i;
        if (el >= best) continue;
        if (Tm / el > 7.2) continue;
        if (still[Math.min(n, Math.ceil(te))] - still[i] > 0.04 * el + 3) continue;
        let mx = 0; for (let k = i; k < Math.min(n, Math.ceil(te)); k++) if (s5[k] > mx) mx = s5[k];
        if (mx > 8.5) continue;
        best = el; bi = i;
      }
      if (bi >= 0) {
        let hr = null; if (hasHR) { let sum = 0, c = 0; for (let k = bi; k < Math.min(n, Math.ceil(bi + best)); k++) if (!isNaN(H[k])) { sum += H[k]; c++; } if (c) hr = Math.round(sum / c); }
        out[T] = [+best.toFixed(1), bi, hr];
      }
    }
    return out;
  }

  /* ---------------- estrazione caratteristiche ---------------- */
  function extract(fit) {
    const st = buildStream(fit.records); if (!st) return null;
    const { S, H, A, D } = st, n = S.length;
    let movN = 0; for (let i = 0; i < n; i++) if (S[i] > 0.9) movN++;
    if (movN < 240) return null;
    const hasHR = st.hasHR && (fit.session.hr || 0) > 60;
    const dist = fit.session.dist || S.reduce((a, b) => a + b, 0);
    const mvIdx = []; for (let i = 0; i < n; i++) if (S[i] > 0.9) mvIdx.push(i);
    const f = { dist, dur: movN, el: n, v: dist / movN, hasHR };
    const Hm = hasHR ? mvIdx.map(i => H[i]) : [];
    f.hr = hasHR ? mean(Hm) : null; f.hrmax = hasHR ? percentile(Hm, 99) : null;
    const v9 = smooth(S, 9);
    const { segs, thr } = segmentsOf(S);
    const cum = new Float64Array(n + 1); for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + S[i];
    const sd = (a, b) => cum[b] - cum[a];
    const hrAvg = (a, b) => { if (!hasHR) return null; let s = 0, c = 0; for (let i = a; i < b; i++) if (!isNaN(H[i])) { s += H[i]; c++; } return c ? s / c : null; };
    const workS = segs.filter(s => s[2] && s[1] - s[0] >= 20), restS = segs.filter(s => !s[2] && s[1] - s[0] >= 20);
    const sw = workS.map(([a, b]) => ({ t0: a, dur: b - a, dist: sd(a, b), v: sd(a, b) / (b - a), hr: hrAvg(a, b) }));
    f.sAmp = 0;
    if (sw.length && restS.length) f.sAmp = mean(sw.map(w => w.v)) - median(restS.map(([a, b]) => sd(a, b) / (b - a)));
    f.sAlt = 0;
    for (let i = 1; i < segs.length - 1; i++) if (segs[i][2] && !segs[i - 1][2] && !segs[i + 1][2] && segs[i][1] - segs[i][0] >= 20) f.sAlt++;
    f.sWf = sw.reduce((a, w) => a + w.dur, 0) / movN;
    let reg = []; for (let i = 1; i < sw.length; i++) reg.push(Math.abs(sw[i].dur - sw[i - 1].dur) / Math.max(sw[i].dur, sw[i - 1].dur));
    f.sReg = reg.length ? median(reg) : 1;
    f.sN = sw.length;
    // terzi, regressione
    const th = [0, 1, 2].map(k => mvIdx.slice(Math.floor(mvIdx.length * k / 3), Math.floor(mvIdx.length * (k + 1) / 3)));
    f.thirds = th.map(t => mean(t.map(i => S[i])));
    const v45 = smooth(S, 45), startI = movN > 2400 ? 300 : 120;
    let idx = mvIdx.filter(i => i >= startI); if (idx.length <= 600) idx = mvIdx;
    if (idx.length > 600) {
      const xs = idx.map(i => (i - idx[0]) / 60), ys = idx.map(i => v45[i]);
      const [b, a] = polyfit1(xs, ys), my = mean(ys); let ssr = 0, sst = 0;
      for (let i = 0; i < xs.length; i++) { ssr += (ys[i] - (a + b * xs[i])) ** 2; sst += (ys[i] - my) ** 2; }
      f.slope = b; f.r2 = sst ? 1 - ssr / sst : 0; f.gain = b * (xs[xs.length - 1] - xs[0]);
    } else { f.slope = 0; f.r2 = 0; f.gain = 0; }
    const Sm = mvIdx.map(i => S[i]);
    f.b20v = null; f.r20v = null;
    if (hasHR && movN > 1500) {
      const w = 1200; let sw = 0; for (let i = 0; i < w; i++) sw += Hm[i]; let bs = sw, bi = 0;
      for (let i = w; i < Hm.length; i++) { sw += Hm[i] - Hm[i - w]; if (sw > bs) { bs = sw; bi = i - w + 1; } }
      let inS = 0, allS = 0; for (let i = 0; i < Sm.length; i++) { allS += Sm[i]; if (i >= bi && i < bi + w) inS += Sm[i]; }
      f.b20v = inS / w; f.r20v = (allS - inS) / (Sm.length - w);
    }
    f.b10v = movN > 600 ? bestWindow(Sm, 600) : null; f.b15v = movN > 900 ? bestWindow(Sm, 900) : null;
    f.b15hr = hasHR && movN > 900 ? bestWindow(Hm, 900) : null; f.b20hr = hasHR && movN > 1200 ? bestWindow(Hm, 1200) : null;
    const vm = mvIdx.map(i => v9[i]);
    const s30 = smooth(S, 30);
    f.p10v = percentile(vm, 10); f.p90v = percentile(vm, 90); f.sdv = std(mvIdx.map(i => s30[i]));
    if (hasHR) { const h = Math.floor(mvIdx.length / 2); f.drift = mean(mvIdx.slice(h).map(i => H[i])) - mean(mvIdx.slice(0, h).map(i => H[i])); } else f.drift = null;
    let asc = 0; if (!isNaN(A[0])) { const a = smooth(A, 15); for (let i = 1; i < n; i++) { const d = a[i] - a[i - 1]; if (d > 0) asc += d; } }
    f.asc = asc;
    // lap
    const L = fit.laps.filter(l => l.time >= 10 && l.dist >= 30);
    f.lapn = L.length; f.designed = false; f.zz = 0; f.lapAmp = 0; f.auto = 0;
    let work = null, wsrc = 'stream';
    if (L.length >= 1) {
      const mid = L.length >= 4 ? L.slice(1, -1) : L;
      f.auto = mid.length ? mid.filter(l => Math.abs(l.dist - 1000) < 12).length / mid.length : 0;
      f.designed = L.length >= 5 && f.auto < 0.8;
    }
    if (f.designed && L.length >= 6) {
      const sp = L.map(l => l.dist / l.time);
      const sq = L.length >= 8 ? sp.slice(1, -1) : sp;
      const dd = []; for (let i = 1; i < sq.length; i++) dd.push(sq[i] - sq[i - 1]);
      const sg = dd.map(Math.sign); let zc = 0; for (let i = 1; i < sg.length; i++) if (sg[i] * sg[i - 1] < 0) zc++;
      f.zz = sg.length > 2 ? zc / (sg.length - 1) : 0; f.lapAmp = mean(dd.map(Math.abs));
      // lap di lavoro: split a mediana sui lap interni
      const inner = L.length >= 4 ? L.slice(1, -1) : L, isp = inner.map(l => l.dist / l.time).sort((a, b) => a - b);
      const lo = mean(isp.slice(0, Math.floor(isp.length / 2))), hi = mean(isp.slice(Math.floor(isp.length / 2)));
      const th2 = (lo + hi) / 2;
      work = inner.filter(l => l.dist / l.time > th2).map(l => ({ t0: l.t0 - fit.records[0][0], dur: l.time, dist: l.dist, v: l.dist / l.time, hr: l.hr }));
      wsrc = 'lap';
    }
    const ws = work && work.length >= 3 ? work : sw; if (!(work && work.length >= 3)) wsrc = 'stream';
    f.wsrc = wsrc; f.wn = ws.length;
    f.wdcv = ws.length > 1 ? cv(ws.map(w => w.dist)) : 1; f.wtcv = ws.length > 1 ? cv(ws.map(w => w.dur)) : 1;
    f.wrd = ws.length ? ws.filter(w => nearStd(w.dist)[1] < (wsrc === 'lap' ? 0.035 : 0.07)).length / ws.length : 0;
    f.wrt = ws.length ? ws.filter(w => w.dur <= 700 && Math.abs(w.dur - Math.round(w.dur / 15) * 15) <= (wsrc === 'lap' ? 1.8 : 5)).length / ws.length : 0;
    f.pyr = ws.length > 1 ? Math.max(...ws.map(w => w.dur)) / Math.min(...ws.map(w => w.dur)) : 1;
    /* riscaldamento / defaticamento: distanza prima e dopo i tratti di lavoro (solo sedute strutturate) */
    f.warm = null; f.cool = null;
    if (ws.length >= 3 && (f.designed || f.sAlt >= 3)) {
      const a0 = Math.max(0, Math.min(n - 1, Math.floor(ws[0].t0))), l = ws[ws.length - 1], a1 = Math.max(0, Math.min(n - 1, Math.floor(l.t0 + l.dur)));
      f.warm = Math.round(D[a0] - D[0]); f.cool = Math.round(D[n - 1] - D[a1]);
    }
    const out = {
      pb: bestEfforts(D, S, H, n, hasHR),
      f, work: ws.map(w => [Math.round(w.t0), Math.round(w.dist), Math.round(w.dur), +w.v.toFixed(3), w.hr === null ? null : Math.round(w.hr)]),
      laps: L.map(l => [Math.round(l.dist), Math.round(l.time), l.hr, l.hrmax]),
      win: [], prof: null
    };
    // finestre stabili per indice di forma (v a FC)
    if (hasHR) {
      const v10 = smooth(S, 10), w = 120;
      for (let a = 360; a < n - w; a += 60) {
        let mv = 0, sum = 0, sm = 0; for (let i = a; i < a + w; i++) { if (S[i] > 0.9) mv++; sum += v10[i]; }
        if (mv / w < 0.97) continue;
        const mu = sum / w; let ss = 0; for (let i = a; i < a + w; i++) ss += (v10[i] - mu) ** 2;
        if (Math.sqrt(ss / w) / mu > 0.045) continue;
        let h1 = 0, h2 = 0, hs = 0; for (let i = 0; i < 20; i++) { h1 += H[a + i]; h2 += H[a + w - 20 + i]; } for (let i = a; i < a + w; i++) hs += H[i];
        if (Math.abs(h2 / 20 - h1 / 20) > 5) continue;
        const hm = hs / w; if (hm < 125 || hm > 168) continue;
        let sv = 0; for (let i = a; i < a + w; i++) sv += S[i];
        out.win.push([Math.round(hm * 10) / 10, +(sv / w).toFixed(3)]);
      }
    }
    // profilo a bin di 15 s
    const B = 15, nb = Math.ceil(n / B), pv = [], ph = [];
    for (let b = 0; b < nb; b++) {
      let s = 0, hs = 0, hc = 0, c = 0; for (let i = b * B; i < Math.min(n, (b + 1) * B); i++) { s += S[i]; c++; if (hasHR && !isNaN(H[i])) { hs += H[i]; hc++; } }
      pv.push(Math.round(s / c * 100)); ph.push(hc ? Math.round(hs / hc) : 0);
    }
    out.prof = { b: B, v: pv, h: hasHR ? ph : null };
    if (A.length && A.some(x => !isNaN(x))) {
      const As = smooth(A.map((x, i) => isNaN(x) ? NaN : x), 15), pa = []; let a0 = null, last = 0;
      for (let b = 0; b < nb; b++) {
        let s = 0, c = 0; for (let i = b * B; i < Math.min(n, (b + 1) * B); i++) { if (!isNaN(As[i])) { s += As[i]; c++; } }
        if (c) { const m = s / c; if (a0 === null) a0 = m; last = Math.round((m - a0) * 10); }
        pa.push(last);
      }
      if (a0 !== null) { out.prof.a0 = Math.round(a0 * 10) / 10; out.prof.a = pa; }
    }
    out.geo = encodeGeo(fit.records);
    return out;
  }

  /* traccia GPS compressa: [lat0,lon0,dlat,dlon,...] in unità di 1e-4° (≈10 m), punti ogni ≥35 m */
  function encodeGeo(rec) {
    const q = [], K = 1e4; let last = null;
    for (const r of rec) {
      const la = r[5], lo = r[6]; if (la == null || lo == null || Math.abs(la) > 90 || (la === 0 && lo === 0)) continue;
      if (last) {
        const dy = (la - last[0]) * 111320, dx = (lo - last[1]) * 111320 * Math.cos(la * Math.PI / 180);
        if (dx * dx + dy * dy < 35 * 35) continue;
      }
      q.push([Math.round(la * K), Math.round(lo * K)]); last = [la, lo];
    }
    if (q.length < 8) return null;
    const out = [q[0][0], q[0][1]];
    for (let i = 1; i < q.length; i++) out.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
    return out;
  }

  /* ---------------- nomi ---------------- */
  function nameHint(title) {
    const t = (title || '').toLowerCase().replace(/[’′‘`]/g, "'").replace(/[″”“]/g, '"');
    if (/\b(gara|race|test|maratona|mezza|parkrun)\b/.test(t)) return ['Gara / Test', 1, null];
    if (/tempo run|soglia/.test(t)) return ['Tempo Run', 1, null];
    if (/lungo/.test(t)) return ['Lungo', 1, /medio/.test(t) ? 'Medio' : /lento/.test(t) ? 'Lento' : /progress/.test(t) ? 'Progressivo' : null];
    if (/ripetut|500 ?m (fast|veloci)|1 ?km fast|\d+ ?x ?\d+ ?(km|m)\b|\d+ ?km ?x ?\d+|\d+ ?kmx\d+/.test(t)) return ['Ripetute', 1, null];
    if (/fart|veloci - \d+|veloci 90|\d+'+ veloci|\d+"+ veloci|gradual/.test(t)) return ['Fartlek', 1, null];
    if (/\d+ ?km veloci/.test(t)) return ['Ripetute', 0.5, null];
    if (/progress/.test(t)) return ['Progressivo', 1, null];
    if (/^lento|recover|rigenera/.test(t)) return ['Lento', 1, null];
    if (/^medio/.test(t)) return ['Medio', 1, null];
    return [null, 0, null];
  }

  /* ---------------- classificatore (livello decisionale) ---------------- */
  const CATS = ['Lento', 'Medio', 'Tempo Run', 'Ripetute', 'Fartlek', 'Progressivo', 'Lungo', 'Gara / Test', 'Da verificare'];
  const ORDER = ['Gara / Test', 'Ripetute', 'Fartlek', 'Progressivo', 'Lungo', 'Tempo Run', 'Medio', 'Lento'];
  const DEFAULT_CFG = { hrmax: 186, lthr: 170, lungoKm: 13.5, lungoMin: 85 };
  const fmtPace = v => { if (!v || v <= 0) return '–'; const s = 1000 / v; return Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0'); };

  function classify(run, cfg, ctx) {
    cfg = Object.assign({}, DEFAULT_CFG, cfg || {}); ctx = ctx || {};
    const x = run.f, why = [], flags = [];
    const sc = {}; ORDER.forEach(c => sc[c] = 0);
    const gh = run.gname ? nameHint(run.gname) : [null, 0, null];
    const nameSrc = gh[0] ? run.gname : run.title;
    const [nameCat, nameW, nameSec] = gh[0] ? gh : nameHint(run.title);
    if (x.dist < 3000 || x.dur < 900) {
      return { cat: 'Da verificare', sec: null, conf: 'bassa', scores: sc, why: ['Attività troppo breve (' + (x.dist / 1000).toFixed(1) + ' km) per una classificazione affidabile'], flags: ['breve'], alt: null, name: nameCat };
    }
    const rel = x.hasHR ? x.hr / cfg.lthr : null;
    const vref = ctx.vref || x.v, z = x.v / vref;
    /* evidenza di intervalli */
    let I = 0, isrc = '';
    if (x.designed && x.lapn >= 6 && x.zz >= 0.7 && x.lapAmp >= 0.15) { I = Math.min(1, 0.6 + (x.lapAmp - 0.15) * 1.5); isrc = 'lap'; }
    else if (x.sAlt >= 4 && x.sAmp >= 0.40 && x.sAmp <= 0.95 && x.sWf <= 0.7 && x.sReg < 0.5) { I = 0.62; isrc = 'stream'; }
    if (I > 0) {
      const timeB = x.wrt >= 0.7 && (x.wtcv < x.wdcv * 0.7 || x.pyr >= 3 || x.wrd < 0.5);
      const distB = x.wrd >= 0.7 && x.wdcv < 0.15 && x.pyr < 3;
      let rip = 0.5, fart = 0.5;
      if (distB && !timeB) { rip = 0.9; fart = 0.3; }
      else if (timeB && !distB) { rip = 0.15; fart = 0.9; }
      else if (distB && timeB) { rip = 0.55; fart = 0.55; }
      if (x.pyr >= 3 && !distB) { fart = Math.max(fart, 0.9); rip = Math.min(rip, 0.15); }
      sc['Ripetute'] = I * rip; sc['Fartlek'] = I * fart;
      const reps = x.wn;
      why.push((isrc === 'lap' ? 'Struttura a intervalli dai lap' : 'Struttura a intervalli rilevata dal ritmo (nessun lap dedicato)') + ': ' + reps + ' tratti di lavoro, ampiezza ' + (isrc === 'lap' ? x.lapAmp : x.sAmp).toFixed(2) + ' m/s');
      if (distB && !timeB) why.push('Tratti di lavoro a distanza regolare (CV ' + (x.wdcv * 100).toFixed(0) + '%) → ripetute');
      else if (timeB) why.push(x.pyr >= 3 ? 'Durate crescenti e decrescenti (piramide) → fartlek' : 'Tratti a tempo regolare → fartlek');
    }
    /* continuo */
    const cw = 1 - I * 0.9;
    // progressivo
    const mono = x.thirds[0] < x.thirds[1] && x.thirds[1] < x.thirds[2] && (x.thirds[2] - x.thirds[0]) >= 0.3;
    let pr = 0; if (mono && x.gain >= 0.4 && x.r2 >= 0.4) pr = 0.85; else if (mono && x.gain >= 0.3 && x.r2 >= 0.3) pr = 0.55;
    sc['Progressivo'] = pr * cw;
    if (pr > 0) why.push('Ritmo in crescita: da ' + fmtPace(x.thirds[0]) + ' a ' + fmtPace(x.thirds[2]) + ' /km (terzo iniziale → finale)');
    // lungo
    let lg = 0;
    const kmL = cfg.lungoKm * 1000;
    if (x.dist >= kmL || x.dur >= cfg.lungoMin * 60) lg = 0.85;
    else if (x.dist >= 0.87 * kmL) lg = 0.4;
    if (ctx.dref && x.dist >= 1.5 * ctx.dref && x.dist >= 12000) lg = Math.max(lg, 0.6);
    sc['Lungo'] = lg * cw;
    if (lg >= 0.6) why.push('Durata/distanza elevata: ' + (x.dist / 1000).toFixed(1) + ' km in ' + Math.round(x.dur / 60) + ' min');
    // intensità
    let te = 0, me = 0, le = 0;
    const rho = ctx.v150 ? x.v / ctx.v150 : null; /* ritmo rispetto a quello che tieni a FC 150 in quel periodo */
    if (rho !== null) {
      if (rho < 0.95) le = 0.9; else if (rho < 0.985) le = 0.8; else if (rho < 1.0) { le = 0.5; me = 0.5; } else if (rho < 1.09) me = 0.85; else te = 0.7;
      why.push('Ritmo ' + fmtPace(x.v) + ' /km = ' + Math.round(rho * 100) + '% del ritmo che tieni a FC 150 in questo periodo (' + fmtPace(ctx.v150) + ')');
      if (x.hasHR) {
        why.push('FC media ' + Math.round(x.hr) + ' bpm = ' + Math.round(rel * 100) + '% della soglia (' + cfg.lthr + ')' + (x.b20hr ? ', miglior blocco 20′ a ' + Math.round(x.b20hr) + ' bpm' : ''));
        if (le >= 0.8 && rel >= 0.93) { le = 0.55; me = Math.max(me, 0.45); flags.push('FC alta per il ritmo'); why.push('FC elevata per un ritmo così lento (caldo, fatica o dislivello?)'); }
        else if (me >= 0.85 && rel < 0.84) { me = 0.6; le = Math.max(le, 0.5); flags.push('FC bassa per il ritmo'); }
      }
    } else if (x.hasHR) {
      if (rel >= 0.88 && rel < 0.965) me = 0.8;
      if (rel < 0.88) le = rel < 0.84 ? 0.9 : 0.8;
      if (rel >= 0.855 && rel < 0.88) me = Math.max(me, 0.45);
      flags.push('senza riferimento di forma');
      why.push('FC media ' + Math.round(x.hr) + ' bpm = ' + Math.round(rel * 100) + '% della soglia (' + cfg.lthr + ')');
    } else {
      flags.push('senza FC');
      if (z >= 1.18) te = 0.5; else if (z >= 1.06) me = 0.6; else le = 0.6;
      why.push('Senza FC: ritmo ' + fmtPace(x.v) + ' /km = ' + Math.round(z * 100) + '% del ritmo abituale del periodo');
    }
    if (x.hasHR) {
      /* blocco sostenuto: FC alta per almeno 20′ E ritmo nettamente più veloce del resto (altrimenti è solo deriva cardiaca) */
      if (x.b20v && x.b20v - x.r20v >= 0.25 && x.b20hr >= 0.955 * cfg.lthr) {
        te = Math.max(te, 0.8); me = Math.min(me, 0.45);
        why.push('Blocco sostenuto di almeno 20′ a ' + fmtPace(x.b20v) + ' /km e ' + Math.round(x.b20hr) + ' bpm contro ' + fmtPace(x.r20v) + ' nel resto');
      }
      if (rel >= 0.965) te = Math.max(te, 0.7);
    }
    sc['Tempo Run'] = te * cw; sc['Medio'] = me * cw; sc['Lento'] = le * cw;
    if (lg >= 0.85) { sc['Lento'] *= 0.5; sc['Medio'] *= 0.5; sc['Tempo Run'] *= 0.6; sc['Progressivo'] *= 0.75; }
    // Gara / Test solo da nome
    if (nameCat === 'Gara / Test') sc['Gara / Test'] = 0.9;
    /* scelta */
    const rank = ORDER.map(c => [c, sc[c]]).sort((a, b) => b[1] - a[1] || ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
    let cat = rank[0][0], top = rank[0][1], second = rank[1][1], alt = null;
    let nameNote = null;
    if (nameCat && nameCat !== 'Tempo Run' || nameCat === 'Tempo Run') {
      if (nameCat) {
        const sn = sc[nameCat] || 0;
        const strongName = nameW >= 1;
        if (sn >= 0.5 * top && sn >= 0.3) {
          cat = nameCat; nameNote = 'ok'; why.unshift('Nome «' + nameSrc + '» coerente con i dati');
          top = Math.max(top, sn + 0.15);
          second = rank.filter(r => r[0] !== cat)[0][1];
        } else if (strongName && x.dist >= 3000) {
          alt = cat; cat = 'Da verificare'; nameNote = 'conflict';
          why.unshift('Il nome «' + nameSrc + '» dice ' + nameCat + ', ma i dati indicano ' + alt);
          flags.push('conflitto nome');
        }
      }
    }
    /* secondaria */
    let sec = null;
    if (cat === 'Lungo') {
      if (sc['Progressivo'] >= 0.5) sec = 'Progressivo';
      else if (x.hasHR && rel >= 0.965) sec = 'Tempo Run'; else if (x.hasHR && rel >= 0.88) sec = 'Medio';
    }
    if (cat === 'Lungo' && nameSec && !sec) sec = nameSec;
    /* affidabilità */
    let conf; const gap = top - second;
    if (cat === 'Da verificare') conf = 'bassa';
    else if (top >= 0.8 && gap >= 0.3 && (x.hasHR || I > 0)) conf = 'alta';
    else if (top >= 0.55 && gap >= 0.12) conf = 'media';
    else conf = 'bassa';
    if (!x.hasHR && I === 0 && conf === 'alta') conf = 'media';
    if (cat !== 'Da verificare' && top < 0.45) { alt = cat; cat = 'Da verificare'; conf = 'bassa'; why.push('Indizi insufficienti per una classificazione affidabile'); }
    if (cat !== 'Da verificare' && conf === 'bassa' && gap < 0.1 && rank[1][1] > 0) flags.push('ambigua con ' + rank[1][0]);
    return { cat, sec, conf, scores: sc, why, flags, alt, name: nameCat, nameNote };
  }

  /* ---------------- contesto locale (ritmo/distanza abituali) ---------------- */
  function buildContext(runs) {
    const day = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
    const arr = runs.map(r => ({ id: r.id, t: r.t0 / 86400, v: r.f.v, d: r.f.dist })).sort((a, b) => a.t - b.t);
    const W = []; for (const r of runs) { const d = day(r.d); for (const w of (r.win || [])) W.push([d, w[0], w[1]]); }
    W.sort((a, b) => a[0] - b[0]);
    const v150At = dn => {
      const s = []; for (const w of W) { if (w[0] < dn - 21) continue; if (w[0] > dn + 21) break; s.push(w); }
      if (s.length < 10) return null;
      let mx = 0, my = 0; for (const w of s) { mx += w[1]; my += w[2]; } mx /= s.length; my /= s.length;
      let a = 0, b = 0; for (const w of s) { a += (w[1] - mx) ** 2; b += (w[1] - mx) * (w[2] - my); }
      return my + (a ? b / a : 0) * (150 - mx);
    };
    const byId = {}; runs.forEach(r => byId[r.id] = r);
    const out = {};
    for (let i = 0; i < arr.length; i++) {
      const w1 = arr.filter(o => Math.abs(o.t - arr[i].t) <= 21), w2 = arr.filter(o => Math.abs(o.t - arr[i].t) <= 28);
      out[arr[i].id] = { vref: median(w1.map(o => o.v)), dref: median(w2.map(o => o.d)), v150: v150At(day(byId[arr[i].id].d)) };
    }
    return out;
  }

  const api = { parseFit, extract, classify, nameHint, buildContext, fmtPace, CATS, ORDER, DEFAULT_CFG, median, mean };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);

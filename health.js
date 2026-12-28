/* Salute: aggrega i dati di Apple Salute (export.xml) e Garmin Connect in giorni {a:{...}, g:{...}}.
   Funziona sia in Node sia nel browser (UMD). Nessun dato di allenamento: le corse arrivano da Strava/Garmin. */
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.HEALTH = f(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /* chiavi dei campi giornalieri
     rhr FC a riposo · hrv HRV ms · steps passi · kcal kcal attive · ex minuti di esercizio · vo2 VO2max · w peso kg · bf grasso %
     rr respiri/min · spo2 % · hrmin FC minima · hravg FC media · whr FC media camminando
     sl sonno totale min · sd profondo · sr REM · sc leggero/core · sa sveglio · sb addormentamento (min da mezzanotte, dopo mezzanotte = +1440) · sw risveglio (min da mezzanotte) · sn n. risvegli
     hrmin/hravg/hrmax FC minima/media/massima del giorno
     (solo Garmin) bbh/bbl body battery max/min · st stress medio · rd training readiness · ss punteggio sonno */
  const QTY = {
    HKQuantityTypeIdentifierRestingHeartRate: 'rhr', HKQuantityTypeIdentifierHeartRateVariabilitySDNN: 'hrv',
    HKQuantityTypeIdentifierStepCount: 'steps', HKQuantityTypeIdentifierActiveEnergyBurned: 'kcal',
    HKQuantityTypeIdentifierAppleExerciseTime: 'ex', HKQuantityTypeIdentifierVO2Max: 'vo2',
    HKQuantityTypeIdentifierBodyMass: 'w', HKQuantityTypeIdentifierBodyFatPercentage: 'bf',
    HKQuantityTypeIdentifierRespiratoryRate: 'rr', HKQuantityTypeIdentifierOxygenSaturation: 'spo2',
    HKQuantityTypeIdentifierHeartRate: 'hr', HKQuantityTypeIdentifierWalkingHeartRateAverage: 'whr'
  };
  const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis';
  const SUM_SRC = { steps: 1, kcal: 1, ex: 1 };   /* si sommano per sorgente e si tiene la sorgente più completa (iPhone e Watch contano gli stessi passi) */
  const MEAN = { rhr: 1, hrv: 1, rr: 1, spo2: 1, whr: 1 };
  const LAST = { vo2: 1, w: 1, bf: 1 };

  function attr(l, n) { const k = ' ' + n + '="', i = l.indexOf(k); if (i < 0) return null; const j = l.indexOf('"', i + k.length); return j < 0 ? null : l.slice(i + k.length, j); }
  function wall(s) { /* "2024-03-05 07:12:00 +0100" -> {w: ms "locali" come UTC, e: epoch reale} */
    const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)(?:\s*([+-])(\d\d):?(\d\d))?/.exec(s || ''); if (!m) return null;
    const w = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]); const off = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]) * 60000 : 0;
    return { w, e: w - off };
  }
  const r1 = x => Math.round(x * 10) / 10;

  function Agg() { this.d = {}; this.sl = []; this.buf = ''; this.n = 0; this.used = 0; }
  Agg.prototype.day = function (k) { return this.d[k] || (this.d[k] = {}); };
  Agg.prototype.push = function (chunk) {
    this.buf += chunk; let i, p = 0;
    while ((i = this.buf.indexOf('\n', p)) >= 0) { this.line(this.buf.slice(p, i)); p = i + 1; }
    this.buf = this.buf.slice(p);
  };
  Agg.prototype.end = function () { if (this.buf) this.line(this.buf); this.buf = ''; return this.finish(); };
  Agg.prototype.line = function (l) {
    const a = l.indexOf('<Record ');
    if (a < 0) return;
    this.n++;
    const type = attr(l, 'type'); if (!type) return;
    if (type === SLEEP) {
      const s = wall(attr(l, 'startDate')), e = wall(attr(l, 'endDate')), v = attr(l, 'value') || '';
      if (!s || !e || e.e <= s.e) return;
      const st = /Core$/.test(v) ? 'c' : /Deep$/.test(v) ? 'd' : /REM$/.test(v) ? 'r' : /Awake$/.test(v) ? 'a' : /InBed$/.test(v) ? 'b' : /Asleep(Unspecified)?$/.test(v) ? 'u' : null;
      if (!st || st === 'b') return;
      this.sl.push([new Date(s.w + 9 * 3600e3).toISOString().slice(0, 10), attr(l, 'sourceName') || '', st, s.e, e.e, s.w, e.w]); this.used++; return;
    }
    const key = QTY[type]; if (!key) return;
    const sd = attr(l, 'startDate'); if (!sd) return;
    let v = parseFloat(attr(l, 'value')); if (!isFinite(v)) return;
    const unit = attr(l, 'unit') || '';
    if ((key === 'spo2' || key === 'bf') && v <= 1.0) v *= 100;
    if (key === 'w') { if (unit === 'lb') v *= 0.45359237; else if (unit === 'g') v /= 1000; }
    if (key === 'hrv' && unit === 's') v *= 1000;
    const k = sd.slice(0, 10), D = this.day(k); this.used++;
    if (SUM_SRC[key]) { const m = D['_' + key] || (D['_' + key] = {}), src = attr(l, 'sourceName') || ''; m[src] = (m[src] || 0) + v; }
    else if (key === 'hr') { const h = D._hr || (D._hr = { s: 0, n: 0, m: 1e9, x: 0 }); h.s += v; h.n++; if (v < h.m) h.m = v; if (v > h.x) h.x = v; }
    else if (MEAN[key]) { const m = D['_' + key] || (D['_' + key] = [0, 0]); m[0] += v; m[1]++; }
    else if (LAST[key]) D[key] = v;
  };
  Agg.prototype.finish = function () {
    const out = {};
    for (const k of Object.keys(this.d)) {
      const D = this.d[k], o = {};
      for (const key of Object.keys(SUM_SRC)) { const m = D['_' + key]; if (m) { const mx = Math.max.apply(null, Object.keys(m).map(s => m[s])); if (mx > 0) o[key] = key === 'steps' ? Math.round(mx) : Math.round(mx); } }
      for (const key of Object.keys(MEAN)) { const m = D['_' + key]; if (m && m[1]) o[key] = key === 'spo2' || key === 'rr' ? r1(m[0] / m[1]) : Math.round(m[0] / m[1] * (key === 'hrv' ? 10 : 1)) / (key === 'hrv' ? 10 : 1); }
      if (D._hr && D._hr.n) { o.hrmin = Math.round(D._hr.m); o.hravg = Math.round(D._hr.s / D._hr.n); o.hrmax = Math.round(D._hr.x); }
      for (const key of Object.keys(LAST)) if (D[key] != null) o[key] = r1(D[key]);
      if (Object.keys(o).length) out[k] = o;
    }
    /* sonno: per notte scelgo la sorgente con più sonno, unisco gli intervalli sovrapposti */
    const nights = {};
    for (const q of this.sl) { const n = nights[q[0]] || (nights[q[0]] = {}); (n[q[1]] || (n[q[1]] = [])).push(q); }
    for (const k of Object.keys(nights)) {
      let best = null, bt = -1;
      for (const src of Object.keys(nights[k])) {
        const iv = nights[k][src].filter(q => q[2] !== 'a').map(q => [q[3], q[4]]).sort((x, y) => x[0] - y[0]);
        let tot = 0, cs = null, ce = null;
        for (const t of iv) { if (cs === null) { cs = t[0]; ce = t[1]; } else if (t[0] <= ce) { if (t[1] > ce) ce = t[1]; } else { tot += ce - cs; cs = t[0]; ce = t[1]; } }
        if (cs !== null) tot += ce - cs;
        if (tot > bt) { bt = tot; best = src; }
      }
      if (best === null || bt < 20 * 60000) continue;
      const m = { c: 0, d: 0, r: 0, u: 0, a: 0 };
      for (const q of nights[k][best]) m[q[2]] += (q[4] - q[3]);
      const o = out[k] || (out[k] = {});
      o.sl = Math.round(bt / 60000);
      if (m.c + m.d + m.r > 0) { o.sd = Math.round(m.d / 60000); o.sr = Math.round(m.r / 60000); o.sc = Math.round((m.c + m.u) / 60000); } 
      if (m.a > 0) o.sa = Math.round(m.a / 60000);
      /* orari: primo inizio e ultima fine dei segmenti di sonno (non veglia) della sorgente scelta, in ora locale */
      const sg = nights[k][best].filter(q => q[2] !== 'a');
      if (sg.length) {
        const w0 = Math.min.apply(null, sg.map(q => q[5])), w1 = Math.max.apply(null, sg.map(q => q[6]));
        let b = Math.floor(w0 / 60000) % 1440; if (b < 720) b += 1440;
        o.sb = b; o.sw = Math.floor(w1 / 60000) % 1440;
      }
    }
    return out;
  };

  /* ---- zip (senza librerie): trova export.xml dentro export.zip. rd = {size, read(start,len)->Promise<Uint8Array>} ---- */
  const u16 = (b, o) => b[o] | b[o + 1] << 8, u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
  async function zipFind(rd, re) {
    re = re || /(^|\/)export\.xml$/i;
    const n = Math.min(rd.size, 65558), tail = await rd.read(rd.size - n, n);
    let e = -1; for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('non è un file zip valido');
    const cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
    if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) throw new Error('zip troppo grande (zip64): estrai export.xml e usa quello');
    const cd = await rd.read(cdOff, cdSize); let p = 0;
    const td = new TextDecoder();
    while (p + 46 <= cd.length && u32(cd, p) === 0x02014b50) {
      const meth = u16(cd, p + 10), cs = u32(cd, p + 20), us = u32(cd, p + 24), nl = u16(cd, p + 28), el = u16(cd, p + 30), cl = u16(cd, p + 32), lo = u32(cd, p + 42);
      const name = td.decode(cd.subarray(p + 46, p + 46 + nl));
      if (re.test(name) && !/cda/i.test(name)) {
        if (cs === 0xFFFFFFFF || lo === 0xFFFFFFFF) throw new Error('zip troppo grande (zip64): estrai export.xml e usa quello');
        const lh = await rd.read(lo, 30), ds = lo + 30 + u16(lh, 26) + u16(lh, 28);
        return { name, meth, cs, us, ds };
      }
      p += 46 + nl + el + cl;
    }
    throw new Error('export.xml non trovato nello zip');
  }
  async function* zipChunks(rd, ent, step) {
    step = step || 4 * 1024 * 1024; for (let o = 0; o < ent.cs; o += step) yield await rd.read(ent.ds + o, Math.min(step, ent.cs - o));
  }

  /* ---- Garmin Connect: JSON grezzo di un giorno -> campi normalizzati (tutto opzionale) ---- */
  const num = x => (typeof x === 'number' && isFinite(x)) ? x : null;
  const first = (...a) => { for (const x of a) { const n = num(x); if (n !== null) return n; } return null; };
  function normGarmin(raw) {
    const o = {}, S = raw.summary || {}, SL = raw.sleep || {}, SD = SL.dailySleepDTO || SL, H = raw.hrv || {}, HS = H.hrvSummary || {};
    const set = (k, v, f) => { if (v !== null && v !== undefined) o[k] = f ? f(v) : v; };
    set('rhr', first(S.restingHeartRate, SD.restingHeartRate, SL.restingHeartRate), Math.round);
    set('hrmin', first(S.minHeartRate), Math.round);
    set('hrmax', first(S.maxHeartRate), Math.round);
    set('hravg', first(S.averageHeartRate, S.avgHeartRate), Math.round);
    set('steps', first(S.totalSteps), Math.round);
    set('kcal', first(S.activeKilocalories), Math.round);
    const ex = (num(S.moderateIntensityMinutes) || 0) + 2 * (num(S.vigorousIntensityMinutes) || 0); if (ex > 0) o.ex = ex;
    set('bbh', first(S.bodyBatteryHighestValue), Math.round); set('bbl', first(S.bodyBatteryLowestValue), Math.round);
    set('st', first(S.averageStressLevel), Math.round);
    set('spo2', first(S.averageSpo2, SD.averageSpO2Value), r1);
    set('rr', first(S.avgWakingRespirationValue, SD.averageRespirationValue), r1);
    set('hrv', first(HS.lastNightAvg, SL.avgOvernightHrv, SD.avgOvernightHrv), Math.round);
    const sec = x => x === null ? null : Math.round(x / 60);
    set('sl', sec(first(SD.sleepTimeSeconds)));
    set('sd', sec(first(SD.deepSleepSeconds))); set('sr', sec(first(SD.remSleepSeconds))); set('sc', sec(first(SD.lightSleepSeconds))); set('sa', sec(first(SD.awakeSleepSeconds)));
    /* orari di sonno: i timestamp "Local" sono ora locale scritta come UTC (ms); ripiego sul GMT con il fuso del sistema */
    const wallMin = (loc, gmt) => { let t = num(loc); if (t !== null) return Math.floor(t / 60000) % 1440; t = num(gmt); if (t === null) return null; const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
    const bm = wallMin(SD.sleepStartTimestampLocal, SD.sleepStartTimestampGMT), wm = wallMin(SD.sleepEndTimestampLocal, SD.sleepEndTimestampGMT);
    if (bm !== null) o.sb = bm < 720 ? bm + 1440 : bm;
    if (wm !== null) o.sw = wm;
    set('sn', first(SD.awakeCount), Math.round);
    const sc = SD.sleepScores && SD.sleepScores.overall; set('ss', first(sc && sc.value, SD.sleepScore), Math.round);
    const R = Array.isArray(raw.readiness) ? raw.readiness[0] : raw.readiness; set('rd', first(R && R.score), Math.round);
    const M = Array.isArray(raw.maxmet) ? raw.maxmet[0] : raw.maxmet; const g = M && (M.generic || M); set('vo2', first(g && g.vo2MaxPreciseValue, g && g.vo2MaxValue), r1);
    const W = raw.weight || {}, wl = Array.isArray(W.dateWeightList) ? W.dateWeightList[0] : null, wv = first(wl && wl.weight, W.weight);
    if (wv !== null) o.w = r1(wv > 400 ? wv / 1000 : wv); /* Garmin dà i grammi */
    const bf = first(wl && wl.bodyFat, W.bodyFat); if (bf !== null) o.bf = r1(bf);
    for (const k of Object.keys(o)) if (o[k] === 0 && k !== 'steps') delete o[k];
    return o;
  }

  /* ---- unione: base.days[d].a / .g ---- */
  function mergeInto(health, src, days) {
    health = health || { days: {} }; health.days = health.days || {};
    for (const d of Object.keys(days)) { const e = health.days[d] || (health.days[d] = {}); e[src] = Object.assign(e[src] || {}, days[d]); }
    return health;
  }
  /* valore del giorno: sorgente preferita (g, a, o la scelta) con ripiego sull'altra */
  function pick(e, key, pref) { if (!e) return null; const o = pref === 'a' ? ['a', 'g'] : pref === 'g' ? ['g', 'a'] : ['g', 'a']; for (const s of o) { const v = e[s] && e[s][key]; if (v != null) return v; } return null; }
  return { Agg, attr, wall, zipFind, zipChunks, normGarmin, mergeInto, pick };
});

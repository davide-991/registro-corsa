#!/usr/bin/env node
/* Importa lo storico di Apple Salute in health_apple.json.
   Uso:  node apple_health.js "C:\percorso\export.zip"     (oppure export.xml, oppure la cartella "apple_health_export")
   Poi:  node update.js --force   (rigenera la pagina con i dati di salute) */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const H = require('./health.js');
const HERE = __dirname;
let inp = process.argv[2];
if (!inp) { console.error('Uso: node apple_health.js <export.zip | export.xml | cartella apple_health_export>'); process.exit(1); }
if (fs.existsSync(inp) && fs.statSync(inp).isDirectory()) {
  const c = fs.readdirSync(inp).filter(f => /\.xml$/i.test(f) && !/cda/i.test(f)).map(f => path.join(inp, f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  if (!c.length) { console.error('Nessun export.xml in', inp); process.exit(1); }
  inp = c[0];
}
if (!fs.existsSync(inp)) { console.error('File non trovato:', inp); process.exit(1); }
const agg = new H.Agg();
const feed = s => new Promise((res, rej) => { s.setEncoding('utf8'); s.on('data', c => agg.push(c)); s.on('end', res); s.on('error', rej); });
(async () => {
  const t = Date.now();
  if (/\.zip$/i.test(inp)) {
    const fd = fs.openSync(inp, 'r'), size = fs.statSync(inp).size;
    const rd = { size, read: async (s, l) => { const b = Buffer.alloc(l); fs.readSync(fd, b, 0, l, s); return new Uint8Array(b.buffer, b.byteOffset, l); } };
    const ent = await H.zipFind(rd);
    console.log('Leggo', ent.name, '(' + Math.round(ent.us / 1e6) + ' MB non compressi)…');
    const { Readable } = require('stream');
    let src = Readable.from((async function* () { for await (const c of H.zipChunks(rd, ent)) yield Buffer.from(c); })());
    if (ent.meth === 8) src = src.pipe(zlib.createInflateRaw()); else if (ent.meth !== 0) throw new Error('compressione zip non supportata');
    await feed(src);
  } else { console.log('Leggo', inp, '…'); await feed(fs.createReadStream(inp)); }
  const days = agg.end();
  const ks = Object.keys(days).sort();
  if (!ks.length) { console.error('Nessun dato di salute riconosciuto: è davvero export.xml di Apple Salute?'); process.exit(1); }
  fs.writeFileSync(path.join(HERE, 'health_apple.json'), JSON.stringify({ v: 1, creato: new Date().toISOString().slice(0, 10), days }));
  const cnt = k => ks.filter(d => days[d][k] != null).length;
  console.log('Fatto in ' + Math.round((Date.now() - t) / 1000) + ' s: ' + ks.length + ' giorni (' + ks[0] + ' → ' + ks[ks.length - 1] + ')');
  console.log('  FC a riposo:', cnt('rhr'), '· HRV:', cnt('hrv'), '· sonno:', cnt('sl'), '· passi:', cnt('steps'), '· VO2max:', cnt('vo2'), '· peso:', cnt('w'));
  console.log('Salvato health_apple.json. Ora esegui:  node update.js --force');
})().catch(e => { console.error('ERRORE:', e.message); process.exit(1); });

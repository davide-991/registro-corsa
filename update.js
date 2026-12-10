#!/usr/bin/env node
/* Aggiorna lo storico con i nuovi file FIT in fit_garmin/ e rigenera la pagina cifrata (index.html + data.enc).
   Uso:  node update.js            (rigenera solo se ci sono corse nuove)
         node update.js --force    (rigenera sempre, es. dopo aver sostituito template.html)
   La password per cifrare i dati: file passphrase.txt oppure variabile REGISTRO_PASSPHRASE. */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const E = require('./engine.js');
const HERE = __dirname, FITD = path.join(HERE, 'fit_garmin');
const P = n => path.join(HERE, n);
const force = process.argv.includes('--force');
const pad = n => String(n).padStart(2, '0');
const localDate = t0 => { const d = new Date(t0 * 1000); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

function readPass() {
  let p = (process.env.REGISTRO_PASSPHRASE || '').trim();
  if (!p && fs.existsSync(P('passphrase.txt'))) p = fs.readFileSync(P('passphrase.txt'), 'utf8').trim();
  if (p.length < 12) { console.error('ERRORE: serve una password lunga (almeno 12 caratteri) in passphrase.txt.'); process.exit(1); }
  return p;
}

const data = JSON.parse(fs.readFileSync(P('data.json'), 'utf8'));
const state = fs.existsSync(P('update_state.json')) ? JSON.parse(fs.readFileSync(P('update_state.json'), 'utf8')) : { done: [] };
const done = new Set(state.done);
const t0s = data.runs.map(r => r.t0).sort((a, b) => a - b);
const known = t0 => t0s.some(x => Math.abs(x - t0) <= 30);

let added = 0;
const files = fs.existsSync(FITD) ? fs.readdirSync(FITD).filter(f => /\.fit$/i.test(f)).sort() : [];
for (const name of files) {
  if (done.has(name)) continue;
  const base = name.replace(/\.fit$/i, '').replace(/^\d{4}-\d{2}-\d{2}[_ -]*/, ''), gm = base.match(/^(\d{6,})(?:_(.*))?$/);
  const title = gm ? (gm[2] || '').trim() : base, garmin = !!(gm && gm[2]);
  try {
    const b = fs.readFileSync(path.join(FITD, name));
    const fit = E.parseFit(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    if (fit.session.sport !== undefined && fit.session.sport !== 1) { console.log('  salto (non è una corsa):', name); done.add(name); continue; }
    const x = E.extract(fit);
    if (!x) { console.log('  salto (troppo breve o senza dati):', name); done.add(name); continue; }
    const t0 = Math.round(fit.session.t0 || fit.records[0][0]);
    if (known(t0)) { done.add(name); continue; }
    const run = { id: 'r' + t0, d: localDate(t0), t0, title, gname: garmin ? title : undefined, src: 'fit', cal: fit.session.cal || null, pb: x.pb, geo: x.geo, f: x.f, work: x.work, laps: x.laps, win: x.win, prof: x.prof, asc: Math.round(x.f.asc) };
    data.runs.push(run); t0s.push(t0); done.add(name); added++;
    console.log('  nuova corsa:', run.d, (x.f.dist / 1000).toFixed(1) + ' km', name);
  } catch (e) { console.log('  file non leggibile (riprovo la prossima volta):', name, '-', e.message); }
}
data.runs.sort((a, b) => a.t0 - b.t0);

if (!added && !force && fs.existsSync(P('data.enc')) && fs.existsSync(P('index.html'))) { console.log('Nessuna corsa nuova.'); process.exit(0); }

if (added) { const n = new Date(); data.updated = localDate(n.getTime() / 1000) + ' ' + pad(n.getHours()) + ':' + pad(n.getMinutes()); }
const json = JSON.stringify(data, (k, v) => typeof v === 'number' ? +v.toFixed(4) : v);
fs.writeFileSync(P('data.json'), json);
fs.writeFileSync(P('update_state.json'), JSON.stringify({ done: [...done] }));

/* pagina */
const tpl = fs.readFileSync(P('template.html'), 'utf8'), eng = fs.readFileSync(P('engine.js'), 'utf8');
if (eng.includes('</script')) throw new Error('engine contiene </script');
const HEAD = '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>';
fs.writeFileSync(P('index.html'), HEAD + tpl.replace('/*ENGINE*/', () => eng) + '</body></html>');

/* dati cifrati: gzip + AES-256-GCM, chiave da PBKDF2-SHA256 */
const pass = readPass(), salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), iter = 310000;
const key = crypto.pbkdf2Sync(pass, salt, iter, 32, 'sha256');
const c = crypto.createCipheriv('aes-256-gcm', key, iv);
const ct = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 })), c.final(), c.getAuthTag()]);
fs.writeFileSync(P('data.enc'), JSON.stringify({ v: 1, iter, salt: salt.toString('base64'), iv: iv.toString('base64'), ct: ct.toString('base64') }));
fs.writeFileSync(P('.nojekyll'), '');
console.log(`Fatto: ${added} corse nuove, ${data.runs.length} totali. Pagina e dati cifrati aggiornati.`);

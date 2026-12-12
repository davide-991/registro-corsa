# Registro di corsa: sincronizzazione automatica (Windows)

Due volte al giorno (09:30 e 14:30) il tuo PC:
1. scarica da Garmin le corse nuove (`garmin_sync.py`);
2. le aggiunge allo storico e rigenera la dashboard (`update.js`);
3. pubblica su GitHub Pages: la apri da qualsiasi browser a `https://TUO-UTENTE.github.io/registro-corsa/`.

I dati sono **cifrati** (AES-256) prima di uscire dal PC. Su GitHub finiscono solo `index.html` (il codice della pagina) e `data.enc` (dati cifrati). I file FIT, il tuo storico in chiaro, la chiave Garmin e la password restano sul PC (sono in `.gitignore`). Alla prima apertura su ogni dispositivo inserisci la password, poi resta ricordata.

Il PC deve essere acceso agli orari scelti. Se era spento, l'attività parte appena possibile.

## Installazione (una volta sola, circa 15 minuti)

1. **Programmi** (PowerShell): `winget install Python.Python.3.12`, `winget install OpenJS.NodeJS.LTS`, `winget install Git.Git`. Poi chiudi e riapri PowerShell.
2. **Cartella**: estrai lo zip in una cartella fissa, per esempio `C:\registro-sync`.
3. **File segreti** nella cartella (testo semplice, una riga ciascuno):
   - `garmin_key.txt`: la chiave Garmin che già usi.
   - `passphrase.txt`: una **password lunga, almeno 5 parole** (es. `cavallo batteria nuvola fiume 2026`). Dalla sua robustezza dipende la sicurezza dei dati: chi scarica `data.enc` può provare password all'infinito. Non usare nomi, date di nascita o frasi comuni. Ti serve per aprire la pagina.
4. **GitHub**: crea un repository **pubblico** chiamato `registro-corsa` (le pagine GitHub gratuite richiedono repository pubblico; i dati sono cifrati). Poi in PowerShell, nella cartella:
   ```
   git init
   git branch -M main
   git remote add origin https://github.com/TUO-UTENTE/registro-corsa.git
   ```
   Su GitHub: Settings > Pages > Source: *Deploy from a branch*, branch `main`, cartella `/ (root)`.
5. **Prima esecuzione**: `node update.js --force` crea `index.html` e `data.enc`. Poi `sync.bat` (scarica da Garmin, pubblica). La prima volta Git chiede il login GitHub nel browser. Controlla `sync.log`.
6. **Pianificazione**: in PowerShell nella cartella: `powershell -ExecutionPolicy Bypass -File install_task.ps1`. Per provarla subito: `Start-ScheduledTask -TaskName "Registro di corsa - sync Garmin"`.
7. Apri `https://TUO-UTENTE.github.io/registro-corsa/` (la pubblicazione richiede 1-2 minuti), inserisci la password.

## Uso quotidiano
- Niente da fare: le corse compaiono da sole dopo il sync (il sottotitolo indica "dati aggiornati" con data e ora).
- Se una sera non compare nulla, guarda in fondo a `sync.log`.
- **Aggiornamenti della dashboard**: quando Claude ti manda un nuovo `template.html` (e `engine.js`), sostituiscili nella cartella ed esegui `node update.js --force` e poi `sync.bat`.
- Correzioni di categoria, impostazioni e corse caricate a mano restano nel browser in cui le fai (non sono sincronizzate tra dispositivi).

## Problemi tipici
- `HTTP 406` o `download fallito`: usa questo `garmin_sync.py` (richiede il file con `Accept: */*`). Se persiste, manda a Claude la riga completa del log.
- `ERRORE: serve una password lunga`: crea `passphrase.txt`.
- `git push` rifiutato: controlla il login GitHub (`git push` a mano una volta) e l'URL con `git remote -v`.
- Hai cambiato password: `node update.js --force`, poi `sync.bat`; sui dispositivi la vecchia password viene scartata e ne viene chiesta una nuova.

## Cosa non è verificato
Il download da Garmin non è stato provato dal mio ambiente (serve la tua chiave sul tuo PC). La parte di aggiornamento, cifratura e apertura della pagina è stata provata con i tuoi dati reali.

## Salute (Apple Salute e Garmin)

**Apple, una tantum:** sull'iPhone app Salute → tua foto → *Esporta tutti i dati sanitari* → ottieni `export.zip`. Copialo sul PC ed esegui:

    node apple_health.js "C:\percorso\export.zip"
    node update.js --force

(accetta anche `export.xml` o la cartella estratta). Legge solo i dati di salute, non gli allenamenti. Per aggiornarlo più avanti ripeti l'esportazione.

**Garmin, dopo l'arrivo del Forerunner 265:** `python garmin_health.py --probe` mostra quali dati risponde Garmin (incolla l'output se qualcosa dà errore). Poi `python garmin_health.py --since 2026-12-01` per lo storico. `sync.bat` lo esegue già ogni volta, insieme alle corse.

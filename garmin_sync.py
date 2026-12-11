#!/usr/bin/env python3
"""
Scarica da Garmin Connect (Personal API) i file FIT delle attività nuove,
da caricare poi nella scheda "Importa" del Registro di corsa.

Uso:
  python garmin_sync.py --probe        # prova: token + prima pagina di attività (non scarica nulla)
  python garmin_sync.py                # scarica le attività non ancora scaricate
  python garmin_sync.py --since 2026-09-01 --only-running

La chiave (Garmin Connect > Personal API Key) va in una di queste:
  - variabile d'ambiente GARMIN_API_KEY
  - file garmin_key.txt accanto allo script (una sola riga)

Solo libreria standard di Python 3.8+. Nessun dato lascia il tuo computer
tranne le richieste a Garmin.
"""
import argparse, io, json, os, sys, time, zipfile
import urllib.request, urllib.parse, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
TOKEN_URL = "https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token"
# DA VERIFICARE con --probe: host delle API (di solito lo stesso del token)
API_BASE = os.environ.get("GARMIN_API_BASE", "https://personal.connectapi.garmin.com")
LIST_PATH = "/activitylist-service/activities/search/activities"
FILE_PATH = "/download-service/files/activity/{id}"
OUT_DIR = os.path.join(HERE, "fit_garmin")
STATE = os.path.join(HERE, "garmin_state.json")


def http(url, headers=None, method="GET"):
    req = urllib.request.Request(url, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def read_key():
    k = os.environ.get("GARMIN_API_KEY", "").strip()
    if not k:
        p = os.path.join(HERE, "garmin_key.txt")
        if os.path.exists(p):
            k = open(p, encoding="utf-8").read().strip()
    if not k:
        sys.exit("Chiave mancante: imposta GARMIN_API_KEY o crea garmin_key.txt")
    return k


def get_token(key):
    import time
    for tentativo in range(4):
        try:
            st, body, hdrs = http(TOKEN_URL, {"Authorization": "ApiKey " + key}, "POST")
        except Exception as e:
            st, body, hdrs = 0, str(e).encode(), {}
        if st == 200 or (400 <= st < 500 and st != 429):
            break
        if tentativo < 3:  # errore del server/rete: riprovo dopo una pausa
            print(f"Garmin non risponde (HTTP {st}), riprovo tra {20 * (tentativo + 1)} s…")
            time.sleep(20 * (tentativo + 1))
    if st != 200:
        if st == 0 or st >= 500 or st == 429:
            sys.exit(f"Garmin non raggiungibile (HTTP {st}): problema temporaneo del server, la chiave non c'entra. Riproverà alla prossima esecuzione.\n{body[:200]!r}")
        sys.exit(f"Token rifiutato (HTTP {st}). Chiave scaduta o errata?\n{body[:300]!r}")
    text = body.decode("utf-8", "replace").strip()
    tok = None
    try:
        j = json.loads(text)
        if isinstance(j, dict):
            tok = (j.get("access_token") or j.get("accessToken") or j.get("token")
                   or j.get("id_token") or j.get("jwt"))
            if not tok:
                print("Risposta JSON con campi:", list(j.keys()))
        elif isinstance(j, str):
            tok = j
    except ValueError:
        # non è JSON: potrebbe essere il token in chiaro
        if text and " " not in text and "<" not in text and len(text) > 20:
            tok = text.strip('"')
    if not tok:
        mask = text[:6] + "..." if text else "(vuota)"
        sys.exit("Risposta del token non riconosciuta.\n"
                 f"  HTTP {st}, tipo: {hdrs.get('Content-Type')}, lunghezza: {len(text)}, inizio: {mask}\n"
                 f"  intestazioni: {[k for k in hdrs.keys()]}\nIncolla queste righe a Claude (non contengono il token).")
    return tok


def api(path, tok, params=None, accept="application/json"):
    url = API_BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    return http(url, {"Authorization": "Bearer " + tok, "Accept": accept})


def load_state():
    try:
        return json.load(open(STATE, encoding="utf-8"))
    except Exception:
        return {"done": []}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--since", help="solo attività da questa data (AAAA-MM-GG)")
    ap.add_argument("--only-running", action="store_true")
    ap.add_argument("--limit", type=int, default=50, help="attività per pagina")
    ap.add_argument("--max", type=int, default=2000, help="massimo attività da scorrere")
    a = ap.parse_args()

    tok = get_token(read_key())
    print("Token ottenuto (valido 24 ore).")

    if a.probe:
        st, body, _ = api(LIST_PATH, tok, {"start": 0, "limit": 3})
        print("Elenco attività: HTTP", st)
        print(body[:1500].decode("utf-8", "replace"))
        print("\nSe vedi attività con 'activityId' va tutto bene. Se HTTP 404/400, incolla qui l'output.")
        return

    os.makedirs(OUT_DIR, exist_ok=True)
    state = load_state()
    done = set(map(str, state["done"]))
    new = start = seen = 0
    stop = False
    while not stop and seen < a.max:
        st, body, _ = api(LIST_PATH, tok, {"start": start, "limit": a.limit})
        if st != 200:
            sys.exit(f"Elenco non disponibile (HTTP {st}): {body[:300]!r}")
        items = json.loads(body)
        if isinstance(items, dict):  # alcune risposte annidano la lista
            items = items.get("activities") or items.get("activityList") or []
        if not items:
            break
        for it in items:
            seen += 1
            aid = str(it.get("activityId"))
            when = (it.get("startTimeLocal") or it.get("startTimeGMT") or "")[:10]
            kind = ((it.get("activityType") or {}).get("typeKey") or "")
            if a.since and when and when < a.since:
                stop = True  # l'elenco è dal più recente: oltre questa data basta
                break
            if a.only_running and "running" not in kind:
                continue
            if aid in done:
                continue
            # il file è binario (FIT/zip): con "Accept: application/json" Garmin risponde 406
            st, data, _ = api(FILE_PATH.format(id=aid), tok, accept="*/*")
            if st != 200:
                print(f"  {aid}: download fallito (HTTP {st}) {data[:120]!r}, riprovo la prossima volta")
                continue
            if data[:2] == b"PK":  # spesso è uno zip con dentro il .fit
                z = zipfile.ZipFile(io.BytesIO(data))
                name = next((n for n in z.namelist() if n.lower().endswith(".fit")), None)
                if not name:
                    print(f"  {aid}: zip senza FIT, salto")
                    continue
                data = z.read(name)
            nm = "".join(c for c in (it.get("activityName") or "") if c not in '\\/:*?"<>|').strip()[:60]
            fn = os.path.join(OUT_DIR, f"{when}_{aid}" + (f"_{nm}" if nm else "") + ".fit")
            open(fn, "wb").write(data)
            done.add(aid)
            new += 1
            print("  scaricato", os.path.basename(fn), kind, it.get("activityName", ""))
            time.sleep(0.5)  # gentile con il servizio
        state["done"] = sorted(done)
        json.dump(state, open(STATE, "w", encoding="utf-8"))
        start += a.limit
    print(f"Fatto: {new} nuovi file in {OUT_DIR}. Caricali da 'Importa' nel Registro di corsa.")


if __name__ == "__main__":
    main()

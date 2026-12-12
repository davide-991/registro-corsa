#!/usr/bin/env python3
"""Scarica i dati di salute giornalieri da Garmin Connect (sonno, HRV, FC a riposo, passi, body battery,
stress, training readiness, VO2max, peso) in health_garmin/AAAA-MM-GG.json (JSON grezzo).
update.js li legge e li aggiunge alla scheda Salute.

  python garmin_health.py --probe            prova gli endpoint su ieri e mostra cosa risponde
  python garmin_health.py                    ultimi 3 giorni (uso quotidiano)
  python garmin_health.py --since 2026-12-01 storico da quella data

NOTA: gli endpoint di Garmin per la salute non sono documentati e sono ancora da verificare con il tuo
account/orologio. Ogni chiamata che fallisce viene saltata senza bloccare le altre: con --probe vedi
quali rispondono e, se serve, incolla l'output per sistemare i percorsi."""
import argparse, datetime as dt, json, os, sys
import garmin_sync as G

OUT = os.path.join(G.HERE, "health_garmin")
STATE = os.path.join(G.HERE, "health_garmin_state.json")

def endpoints(day, name):
    return {
        "summary":   (f"/usersummary-service/usersummary/daily/{name}", {"calendarDate": day}),
        "sleep":     (f"/wellness-service/wellness/dailySleepData/{name}", {"date": day, "nonSleepBufferMinutes": 60}),
        "hrv":       (f"/hrv-service/hrv/{day}", None),
        "readiness": (f"/metrics-service/metrics/trainingreadiness/{day}", None),
        "maxmet":    (f"/metrics-service/metrics/maxmet/daily/{day}/{day}", None),
        "weight":    (f"/weight-service/weight/dateRange", {"startDate": day, "endDate": day}),
    }

def get_json(path, tok, params):
    try:
        st, body, _ = G.api(path, tok, params)
    except Exception as e:  # rete, timeout…
        return None, f"errore: {e}"
    if st != 200:
        return None, f"HTTP {st} {body[:120]!r}"
    try:
        return json.loads(body), "ok"
    except Exception:
        return None, "risposta non JSON"

def display_name(tok):
    d, why = get_json("/userprofile-service/socialProfile", tok, None)
    if isinstance(d, dict):
        return d.get("displayName") or d.get("userName") or d.get("profileId")
    print("  profilo non letto:", why)
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--since")
    ap.add_argument("--days", type=int, default=3)
    a = ap.parse_args()
    tok = G.get_token(G.read_key())
    name = display_name(tok)
    print("Utente Garmin:", name or "(non letto)")
    today = dt.date.today()
    if a.probe:
        day = (today - dt.timedelta(days=1)).isoformat()
        for k, (path, par) in endpoints(day, name or "").items():
            d, why = get_json(path, tok, par)
            print(f"[{k}] {why}")
            if d is not None:
                print("   ", json.dumps(d)[:300])
        return
    start = dt.date.fromisoformat(a.since) if a.since else today - dt.timedelta(days=a.days - 1)
    os.makedirs(OUT, exist_ok=True)
    n = 0
    day = start
    while day <= today:
        ds = day.isoformat()
        raw = {"date": ds}
        for k, (path, par) in endpoints(ds, name or "").items():
            d, why = get_json(path, tok, par)
            if d is not None:
                raw[k] = d
        if len(raw) > 1:
            json.dump(raw, open(os.path.join(OUT, ds + ".json"), "w"), ensure_ascii=False)
            n += 1
        day += dt.timedelta(days=1)
    print(f"Fatto: {n} giorni salvati in health_garmin/")

if __name__ == "__main__":
    main()

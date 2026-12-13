@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
for /f %%i in ('powershell -NoProfile -Command "(Get-Date).AddDays(-14).ToString('yyyy-MM-dd')"') do set SINCE=%%i
echo ===== %date% %time% ===== >> sync.log
python garmin_sync.py --only-running --since %SINCE% >> sync.log 2>&1
python garmin_health.py --since %SINCE% >> sync.log 2>&1
node update.js >> sync.log 2>&1
git add index.html data.enc basemap.json .nojekyll template.html engine.js garmin_sync.py garmin_health.py health.js apple_health.js update.js >> sync.log 2>&1
git diff --cached --quiet && goto fine
git commit -m "Aggiornamento %date% %time%" >> sync.log 2>&1
git push >> sync.log 2>&1
:fine
echo fine >> sync.log

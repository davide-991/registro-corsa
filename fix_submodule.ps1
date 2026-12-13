# Toglie dal repository ogni "submodule" errato (gitlink) e pubblica. Eseguire nella cartella registro-sync.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
if (Test-Path .git\index.lock) { Write-Host "Trovato .git\index.lock: chiudi altri git in esecuzione e cancellalo, poi rilancia."; exit 1 }
Write-Host "== Voci submodule nel repository =="
$links = git ls-files -s | Where-Object { $_ -match '^160000' }
if (-not $links) { Write-Host "Nessun submodule registrato." } else { $links }
foreach ($l in $links) {
  $p = ($l -split "`t")[1]
  Write-Host "Rimuovo dal repository: $p"
  git rm --cached -f -- "$p"
  if (-not (Select-String -Path .gitignore -Pattern ([regex]::Escape("$p/")) -Quiet -ErrorAction SilentlyContinue)) { Add-Content .gitignore "$p/" }
  if (Test-Path "$p\.git") { Write-Host "ATTENZIONE: '$p' contiene un suo .git. Spostala fuori da questa cartella (es. C:\registro-vecchio) quando hai finito." }
}
if (Test-Path .gitmodules) { git rm -f .gitmodules 2>$null; Remove-Item .gitmodules -Force -ErrorAction SilentlyContinue }
git add -A
git commit -m "rimuovi submodule errato"
Write-Host "== Push =="
git push
if ($LASTEXITCODE -ne 0) {
  Write-Host "Push rifiutato: provo ad allinearmi con GitHub..."
  git pull --rebase
  git push
}
Write-Host "== Stato finale =="
git status -sb
git ls-files -s | Where-Object { $_ -match '^160000' }
Write-Host "Se qui sopra non compare nessuna riga 160000, ora controlla Actions su GitHub: deve diventare verde."

# ==============================================================================
# Exécution de TOUS les tests unitaires du projet (jalon J7) :
#   1. Python  : ambassadeur + job-python      (unittest)
#   2. C#      : data-csharp                   (xUnit)
#   3. JS      : IHM                           (node --test, ou conteneur node si Node absent)
# Usage : powershell -ExecutionPolicy Bypass -File .\run_tests.ps1
# Prérequis Python : python -m pip install -r requirements-dev.txt
# ==============================================================================
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$env:PYTHONIOENCODING = "utf-8"

function Write-Titre([string]$texte) {
    Write-Host "`n-------------------------------------------------------" -ForegroundColor Yellow
    Write-Host " $texte" -ForegroundColor Yellow
    Write-Host "-------------------------------------------------------" -ForegroundColor Yellow
}

function Stop-SiEchec([string]$partie) {
    if ($LASTEXITCODE -ne 0) {
        Write-Host "`nEchec des tests $partie." -ForegroundColor Red
        exit 1
    }
}

Write-Titre "[1/3] Tests unitaires Python (Ambassadeur & Job-Python)"
python -m unittest discover -s tests -p "test_*.py" -v
Stop-SiEchec "Python"

Write-Titre "[2/3] Tests unitaires C# (DataService)"
dotnet test data-csharp.Tests/data-csharp.Tests.csproj --verbosity minimal
Stop-SiEchec "C#"

Write-Titre "[3/3] Tests unitaires JavaScript (IHM)"
if (Get-Command node -ErrorAction SilentlyContinue) {
    node --test ihm/tests/lib.test.js
} else {
    Write-Host "Node.js absent : exécution dans le conteneur node:20-alpine"
    docker run --rm -v "${PWD}/ihm:/ihm:ro" -w /ihm node:20-alpine node --test tests/lib.test.js
}
Stop-SiEchec "JavaScript"

Write-Host "`n=======================================================" -ForegroundColor Green
Write-Host " Tous les tests unitaires du projet ont réussi." -ForegroundColor Green
Write-Host "=======================================================`n" -ForegroundColor Green
exit 0

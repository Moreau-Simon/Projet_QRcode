# ==============================================================================
# Tests d'API de bout en bout (stack démarrée) - à lancer depuis la racine :
#   powershell -ExecutionPolicy Bypass -File .\tests\api\smoke_test.ps1 [-Base http://localhost:8080]
# Utilise curl.exe (fourni avec Windows 10 et suivants).
# ==============================================================================
param([string]$Base = "http://localhost:8080")

$ici = $PSScriptRoot
$image = Join-Path $ici "..\..\picture\code-barre_PC-UPJV_67430(1).jpg"
$script:echecs = 0

function Invoke-Api([string[]]$arguments) {
    $sortie = & curl.exe -s -w "`n%{http_code}" @arguments
    $lignes = ($sortie -join "`n") -split "`n"
    return @{ Code = $lignes[-1]; Corps = ($lignes[0..($lignes.Count - 2)] -join "`n") }
}

function Test-Api([string]$nom, [string]$attendu, $r, [string]$motif) {
    if ($r.Code -eq $attendu -and $r.Corps -like "*$motif*") {
        Write-Host "  OK    $nom (HTTP $($r.Code))" -ForegroundColor Green
    } else {
        Write-Host "  ECHEC $nom : attendu HTTP $attendu contenant '$motif', obtenu HTTP $($r.Code) : $($r.Corps)" -ForegroundColor Red
        $script:echecs++
    }
}

Write-Host "Tests d'API sur $Base"

Test-Api "IHM servie sur le port 8080" "200" (Invoke-Api @("$Base/")) "root"
Test-Api "Scan d'une image réelle (CODE-39 incliné)" "200" (Invoke-Api @("-F", "file=@$image;type=image/jpeg", "$Base/api/scan")) '"code":"67430"'
Test-Api "Consultation du compteur d'une valeur connue" "200" (Invoke-Api @("$Base/api/scan?valeur=67430")) '"scan_count"'
Test-Api "Consultation d'une valeur inconnue" "404" (Invoke-Api @("$Base/api/scan?valeur=valeur-jamais-scannee-$PID")) "VALEUR_INCONNUE"
Test-Api "Consultation sans paramètre" "400" (Invoke-Api @("$Base/api/scan")) "PARAMETRE_INVALIDE"
Test-Api "Image sans code" "422" (Invoke-Api @("-F", "file=@$ici\fixtures\sans-code.png;type=image/png", "$Base/api/scan")) "AUCUN_CODE"
Test-Api "Fichier qui n'est pas une image" "415" (Invoke-Api @("-F", "file=@$ici\fixtures\pas-une-image.txt;type=image/png", "$Base/api/scan")) "IMAGE_INVALIDE"

$tmp = [System.IO.Path]::GetTempFileName()
$octets = New-Object byte[] 5300008
[byte[]]$signature = 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A
[Array]::Copy($signature, $octets, 8)
[System.IO.File]::WriteAllBytes($tmp, $octets)
Test-Api "Image de plus de 5 Mo" "413" (Invoke-Api @("-F", "file=@$tmp;type=image/png", "$Base/api/scan")) "5 Mo"
Remove-Item $tmp

Test-Api "Scan sans fichier" "400" (Invoke-Api @("-X", "POST", "$Base/api/scan")) "IMAGE_INVALIDE"

Write-Host ""
if ($script:echecs -eq 0) { Write-Host "Tous les tests d'API sont passés." -ForegroundColor Green }
else { Write-Host "$($script:echecs) test(s) d'API en échec." -ForegroundColor Red }
exit $script:echecs

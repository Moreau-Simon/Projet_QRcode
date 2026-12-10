#!/usr/bin/env bash
# ==============================================================================
# Tests d'API de bout en bout (stack démarrée) - à lancer depuis la racine :
#   ./tests/api/smoke_test.sh [http://localhost:8080]
# ==============================================================================
set -u
BASE="${1:-http://localhost:8080}"
# Chemins relatifs à la racine (le curl de Git Bash ne lit pas certains chemins absolus Windows)
cd "$(dirname "$0")/../.."
ICI="tests/api"
IMAGE="picture/code-barre_PC-UPJV_67430(1).jpg"
ECHECS=0

verifier() { # nom, code_attendu, code_obtenu, corps, motif_attendu
  if [ "$3" = "$2" ] && printf '%s' "$4" | grep -q -- "$5"; then
    echo "  OK    $1 (HTTP $3)"
  else
    echo "  ECHEC $1 : attendu HTTP $2 contenant '$5', obtenu HTTP $3 : $4"
    ECHECS=$((ECHECS + 1))
  fi
}

appel() { # méthode/arguments curl... -> "code|corps"
  local sortie
  sortie=$(curl -s -w '\n%{http_code}' "$@")
  CODE="${sortie##*$'\n'}"
  CORPS="${sortie%$'\n'*}"
}

echo "Tests d'API sur $BASE"

appel "$BASE/"
verifier "IHM servie sur le port 8080" 200 "$CODE" "$CORPS" "root"

appel -F "file=@$IMAGE;type=image/jpeg" "$BASE/api/scan"
verifier "Scan d'une image réelle (CODE-39 incliné)" 200 "$CODE" "$CORPS" '"code":"67430"'

appel "$BASE/api/scan?valeur=67430"
verifier "Consultation du compteur d'une valeur connue" 200 "$CODE" "$CORPS" '"scan_count"'

appel "$BASE/api/scan?valeur=valeur-jamais-scannee-$$"
verifier "Consultation d'une valeur inconnue" 404 "$CODE" "$CORPS" "VALEUR_INCONNUE"

appel "$BASE/api/scan"
verifier "Consultation sans paramètre" 400 "$CODE" "$CORPS" "PARAMETRE_INVALIDE"

appel -F "file=@$ICI/fixtures/sans-code.png;type=image/png" "$BASE/api/scan"
verifier "Image sans code" 422 "$CODE" "$CORPS" "AUCUN_CODE"

appel -F "file=@$ICI/fixtures/pas-une-image.txt;type=image/png" "$BASE/api/scan"
verifier "Fichier qui n'est pas une image" 415 "$CODE" "$CORPS" "IMAGE_INVALIDE"

TMP="$ICI/.trop-gros.png"
{ printf '\x89PNG\r\n\x1a\n'; head -c 5300000 /dev/zero; } > "$TMP"
appel -F "file=@$TMP;type=image/png" "$BASE/api/scan"
verifier "Image de plus de 5 Mo" 413 "$CODE" "$CORPS" "5 Mo"
rm -f "$TMP"

appel -X POST "$BASE/api/scan"
verifier "Scan sans fichier" 400 "$CODE" "$CORPS" "IMAGE_INVALIDE"

echo
if [ "$ECHECS" -eq 0 ]; then echo "Tous les tests d'API sont passés."; else echo "$ECHECS test(s) d'API en échec."; fi
exit "$ECHECS"

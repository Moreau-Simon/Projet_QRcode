#!/usr/bin/env bash
# ==============================================================================
# Exécution de TOUS les tests unitaires du projet (jalon J7) :
#   1. Python  : ambassadeur + job-python      (unittest)
#   2. C#      : data-csharp                   (xUnit)
#   3. JS      : IHM                           (node --test, ou conteneur node si Node absent)
# Usage : ./run_tests.sh            (depuis la racine du projet)
# Prérequis Python : python -m pip install -r requirements-dev.txt
# ==============================================================================
set -euo pipefail
cd "$(dirname "$0")"

titre() { printf '\n-------------------------------------------------------\n %s\n-------------------------------------------------------\n' "$1"; }

# Premier interpréteur Python disposant des dépendances de test
PYTHON=""
for candidat in python3 python; do
  if command -v "$candidat" >/dev/null 2>&1 && "$candidat" -c "import flask, requests, PIL, pyzbar" >/dev/null 2>&1; then
    PYTHON="$candidat"; break
  fi
done
if [ -z "$PYTHON" ]; then
  echo "Aucun Python avec les dépendances de test : python -m pip install -r requirements-dev.txt" >&2
  exit 1
fi

titre "[1/3] Tests unitaires Python (Ambassadeur & Job-Python)"
"$PYTHON" -m unittest discover -s tests -p "test_*.py" -v

titre "[2/3] Tests unitaires C# (DataService)"
dotnet test data-csharp.Tests/data-csharp.Tests.csproj --verbosity minimal

titre "[3/3] Tests unitaires JavaScript (IHM)"
if command -v node >/dev/null 2>&1; then
  node --test ihm/tests/lib.test.js
else
  echo "Node.js absent : exécution dans le conteneur node:20-alpine"
  docker run --rm -v "$PWD/ihm:/ihm:ro" -w /ihm node:20-alpine node --test tests/lib.test.js
fi

printf '\n=======================================================\n Tous les tests unitaires du projet ont réussi.\n=======================================================\n'

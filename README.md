# Projet_QRcode

Application web conteneurisée de lecture de **QR codes** et de **codes-barres** (EAN-13, EAN-8, UPC, Code 39, Code 128…) à partir de la caméra ou d'une image fixe, même inclinée. Chaque scan réussi est qualifié (symbologie, contrôle, analyse), normalisé puis suivi en base (compteur et date). On peut ensuite consulter le compteur de n'importe quelle valeur.

Point d'entrée unique : **http://localhost:8080**

---

## Démarrage rapide

### Prérequis
* [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Docker Compose v2) démarré.
* Pour les tests unitaires uniquement : Python 3.10+, .NET SDK 8+ et (facultatif) Node.js 18+.

### 1. Configurer les secrets

```bash
cp .env.example .env
```

Puis remplacer dans `.env` les deux mots de passe `a_definir_...`. **Aucun mot de passe n'est codé en dur** : sans `.env`, `docker compose` refuse de démarrer et indique la variable manquante.

### 2. Construire et lancer

```bash
docker compose up --build -d
docker compose ps        # tous les services doivent être "healthy"
```

Ouvrir **http://localhost:8080**.

### 3. Arrêter

```bash
docker compose down      # arrête la stack, conserve les données (volume pgdata)
docker compose down -v   # arrête la stack et SUPPRIME la base
```

> **Mise à jour depuis une version antérieure du projet** : le schéma de la base et la création de l'utilisateur applicatif ne sont exécutés qu'au **premier** démarrage d'un volume vide. Après une mise à jour, lancer une fois `docker compose down -v` (les anciennes données de test sont perdues).

---

## Architecture

```mermaid
flowchart LR
    U["Utilisateur<br/>navigateur"] -- "HTTP :8080" --> IHM

    subgraph frontend-net
        IHM["ihm<br/>Nginx + React<br/>:80"]
        AMB["ambassadeur<br/>Python / Flask<br/>:8000"]
    end
    subgraph backend-net ["backend-net (internal)"]
        JOB["job-python<br/>Data Process<br/>:5000"]
        DATA["data-csharp<br/>Data Access C#<br/>:5000"]
    end
    subgraph data-net ["data-net (internal)"]
        REDIS[("redis<br/>cache :6379")]
        PSQL[("psql<br/>PostgreSQL :5432<br/>volume pgdata")]
    end

    IHM -- "/api/* (proxy_pass)" --> AMB
    AMB -- "POST /scan (image)" --> JOB
    AMB -- "POST / GET /api/scans (JSON)" --> DATA
    DATA --> REDIS
    DATA --> PSQL
```

Correspondance avec l'analyse fonctionnelle :

| Fonction (analyse) | Où elle est réalisée |
| :--- | :--- |
| FP1 Acquérir une image (FS_1.1 fichier, FS_1.2 caméra) | IHM (`ihm/app.js`) |
| FS_1.3 Valider l'image (PNG / JPEG, 5 Mo max) | Ambassadeur (contrôle de la signature réelle du fichier), et pré-contrôle dans l'IHM |
| FP2 Détecter et décoder (prétraitement, localisation multi-angles, extraction) | `job-python` |
| FP3 Qualifier (symbologie, contrôle / analyse, normalisation) | `job-python` |
| FP4 Conserver le suivi des scans (compteur + date) | `data-csharp` → PostgreSQL |
| FP5 Restituer le résultat | Ambassadeur (construction de la réponse) + IHM (affichage) |
| FP6 Consulter le compteur | IHM (onglet « Consulter un compteur ») → Ambassadeur → `data-csharp` |
| FP7 Signaler les anomalies | codes d'erreur uniformes (voir [Contrat d'API](#contrat-dapi)) affichés par l'IHM |

---

## Description des conteneurs

| Service | Responsabilité | Image de base | Port interne | Réseaux | Dépend de | Variables d'environnement |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ihm` | IHM web (React 18 servi en statique) et reverse proxy : seul point d'entrée | build `node:20-alpine` → `nginx:alpine` | 80 (**publié sur 8080**) | frontend-net | ambassadeur | – |
| `ambassadeur` | Validation des paramètres, orchestration des appels, réponse JSON structurée | `python:3.11-slim` + gunicorn | 8000 | frontend-net, backend-net | job-python, data-csharp | `JOB_URL`, `DATA_URL`, `HTTP_TIMEOUT` |
| `job-python` | Décodage (Pillow + pyzbar, rotation par pas de 15°), qualification, normalisation | `python:3.11-slim` + libzbar + gunicorn | 5000 | backend-net | – | – |
| `data-csharp` | Accès unique à PostgreSQL et au cache, Swagger | build `dotnet/sdk:8.0-alpine` → `dotnet/aspnet:8.0-alpine` | 5000 | backend-net, data-net | psql, redis | `PSQL_HOST`, `PSQL_PORT`, `POSTGRES_DB`, `APP_DB_USER`, `APP_DB_PASSWORD`, `REDIS_HOST`, `REDIS_PORT`, `CACHE_TTL_SECONDS` |
| `redis` | Cache clé / valeur / durée de vie | `redis:7-alpine` | 6379 | data-net | – | – |
| `psql` | Stockage persistant du suivi des scans | `postgres:15-alpine` | 5432 | data-net | – | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `APP_DB_USER`, `APP_DB_PASSWORD` |

Tous les services ont un **healthcheck** ; le démarrage suit les dépendances (`condition: service_healthy`) : psql et redis → data-csharp et job-python → ambassadeur → ihm.

---

## Isolation et sécurité

* **Un seul port publié** (8080, sur `ihm`). Les URL internes utilisent les noms Docker (`http://job-python:5000`, `http://data-csharp:5000`).
* **Trois réseaux** : l'IHM ne partage aucun réseau avec la base ni avec le cache, et l'Ambassadeur non plus. Seul `data-csharp` est relié à `data-net`. `backend-net` et `data-net` sont `internal` : ces conteneurs n'ont pas d'accès à Internet.
* **Nginx ne relaie que `/api/`** vers l'Ambassadeur. Les services internes (dont Swagger) ne sont pas joignables depuis le poste.
* **Compte de base dédié** : `data-csharp` se connecte avec `APP_DB_USER`, créé par [`init-db/01-init-app-user.sh`](init-db/01-init-app-user.sh) avec les seuls droits `SELECT / INSERT / UPDATE` sur la table `scans`. Le superutilisateur PostgreSQL n'est jamais utilisé par l'application.
* **Secrets** : uniquement dans `.env` (non commité) ; [`.env.example`](.env.example) ne contient que des valeurs à remplacer.
* **Conteneurs durcis** : processus applicatifs non-root, système de fichiers en lecture seule (`read_only` + `tmpfs /tmp`), `no-new-privileges`, logs bornés (3 × 10 Mo).
* **Navigateur** : React est servi par le conteneur (aucun CDN) ; en-têtes `Content-Security-Policy` (`script-src 'self'`), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`.

---

## Cache : choix de Redis et stratégie

Le cache est confié à **Redis** plutôt qu'à un cache mémoire interne au service C# :

* il est **partagé** : plusieurs instances de `data-csharp` verraient les mêmes entrées, et il survit à un redémarrage du service C# ;
* l'**expiration (TTL)** est gérée nativement ;
* la mémoire est **bornée** (64 Mo, éviction LRU) et le cache n'écrit rien sur disque (cache volatil).

Le **pilotage du cache reste en C#** (`data-csharp/ScanCache.cs`, `ScanService.cs`) : c'est le Data Access qui décide quand lire, écrire ou invalider.

| Élément | Choix |
| :--- | :--- |
| Clé | `scan:` + SHA-256 de la valeur normalisée (taille fixe, même pour un long QR code) |
| Valeur | suivi JSON : valeur, symbologie, compteur, premier et dernier scan |
| Lecture (consultation) | *cache-aside* : Redis, sinon PostgreSQL puis remplissage du cache |
| Écriture (scan) | *write-through* : l'entrée est réécrite avec le nouveau compteur juste après l'enregistrement en base, elle n'est donc jamais périmée |
| Invalidation | réécriture à chaque scan + expiration après `CACHE_TTL_SECONDS` (3600 s par défaut) |
| Panne de Redis | le service continue avec PostgreSQL (avertissement dans les logs) |

---

## Contrat d'API

Exposé par l'Ambassadeur, accessible via **http://localhost:8080** :

| Méthode | Route | Entrée | Réponse en cas de succès |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/scan` | `multipart/form-data`, champ `file` (PNG ou JPEG, 5 Mo max) | `200 {status, code, type, angle_detecte, analyse, suivi}` |
| `GET` | `/api/scan?valeur=...` | valeur à consulter (encodée dans l'URL) | `200 {status, suivi}` |

`suivi = {valeur, symbologie, scan_count, first_scan, last_scan, source}` (`source` vaut `cache` ou `postgres`).

Erreurs : `{"status": "error", "error_code": ..., "error": "message explicite"}`

| Code HTTP | `error_code` | Cas |
| :--- | :--- | :--- |
| 400 | `IMAGE_INVALIDE` | aucun fichier, fichier vide ou illisible |
| 413 | `IMAGE_INVALIDE` | image de plus de 5 Mo |
| 415 | `IMAGE_INVALIDE` | format autre que PNG / JPEG |
| 422 | `AUCUN_CODE` | aucun code détecté sur l'image |
| 422 | `VALEUR_INVALIDE` | code lu mais erroné (ex. clé EAN-13 fausse) : **non enregistré** |
| 400 | `PARAMETRE_INVALIDE` | valeur à consulter absente ou trop longue |
| 404 | `VALEUR_INCONNUE` | valeur jamais scannée |
| 503 | `SERVICE_INDISPONIBLE` | service de décodage ou de données injoignable |

API internes (réseau `backend-net` uniquement) :

| Service | Route | Rôle |
| :--- | :--- | :--- |
| `job-python` | `POST /scan`, `GET /health` | décodage + qualification d'une image |
| `data-csharp` | `POST /api/scans` `{valeur, symbologie}` | enregistrer un scan (upsert compteur + date) |
| `data-csharp` | `GET /api/scans?valeur=...` | lire le suivi (cache puis base) |
| `data-csharp` | `GET /health`, `/swagger` | sonde de vie, documentation OpenAPI |

Pour ouvrir le Swagger, qui n'est pas publié sur l'hôte :

```bash
docker compose exec ambassadeur python -c "import urllib.request;print(urllib.request.urlopen('http://data-csharp:5000/swagger/v1/swagger.json').read().decode())"
```

---

## Données

Table `scans` (créée par [`init-db/01-init-app-user.sh`](init-db/01-init-app-user.sh)) :

| Colonne | Type | Rôle |
| :--- | :--- | :--- |
| `valeur` | `TEXT UNIQUE` | valeur normalisée (QR code de longueur libre) |
| `symbologie` | `VARCHAR(32)` | QR, EAN-13, CODE-39… |
| `scan_count` | `INTEGER` | nombre de scans réussis |
| `first_scan` / `last_scan` | `TIMESTAMPTZ` | dates du premier et du dernier scan |

---

## Tests

Tous les tests unitaires (Python, C#, JavaScript) se lancent en une commande depuis la racine :

```powershell
powershell -ExecutionPolicy Bypass -File .\run_tests.ps1
```

```bash
./run_tests.sh
```

Dépendances Python pour les tests : `python -m pip install -r requirements-dev.txt`. Si Node.js n'est pas installé, les tests de l'IHM s'exécutent dans un conteneur `node:20-alpine`.

Tests d'API de bout en bout, stack démarrée :

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\api\smoke_test.ps1
```

```bash
./tests/api/smoke_test.sh
```

La liste des scénarios (fonctionnels, robustesse, sécurité) et les résultats attendus sont dans **[TESTS.md](TESTS.md)**. Des requêtes prêtes à l'emploi sont dans [`tests/api/requetes.http`](tests/api/requetes.http).

---

## Arborescence

```text
Projet_QRcode/
├── ambassadeur/            # Ambassadeur / API (Flask + gunicorn)
├── job-python/             # Data Process : décodage et qualification (Pillow + pyzbar)
├── data-csharp/            # Data Access C# (.NET 8 minimal API, Npgsql, StackExchange.Redis, Swagger)
│   ├── Program.cs          #   configuration et injection de dépendances
│   ├── ScanEndpoints.cs    #   contrat HTTP
│   ├── ScanService.cs      #   logique : validation, persistance, cache
│   ├── ScanStore.cs        #   accès PostgreSQL
│   └── ScanCache.cs        #   accès Redis
├── data-csharp.Tests/      # tests xUnit (service + endpoints)
├── ihm/                    # IHM : index.html, app.js (React), lib.js, nginx.conf, tests/
├── init-db/                # initialisation PostgreSQL (utilisateur dédié + schéma)
├── picture/                # images d'exemple
├── tests/                  # tests unitaires Python + tests d'API (tests/api)
├── docker-compose.yml
├── .env.example
├── run_tests.ps1 / run_tests.sh
├── TESTS.md
└── README.md
```

---

## Commandes utiles

```bash
docker compose logs -f ambassadeur                 # logs d'un service
docker compose ps                                  # état et santé des conteneurs
docker compose exec psql sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT * FROM scans"'
```

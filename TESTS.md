# Scénarios de test (jalon J7)

Trois niveaux de tests :

| Niveau | Outil | Commande (depuis la racine) | Volume |
| :--- | :--- | :--- | :--- |
| Unitaires Python (Ambassadeur, Data Process) | `unittest` | `./run_tests.ps1` ou `./run_tests.sh` | 43 tests |
| Unitaires C# (Data Access : logique, cache, endpoints HTTP) | xUnit + `WebApplicationFactory` | idem | 26 tests |
| Unitaires JavaScript (IHM : validation, messages, affichage) | `node --test` | idem | 11 tests |
| API de bout en bout (stack démarrée) | `curl` | `./tests/api/smoke_test.ps1` ou `./tests/api/smoke_test.sh` | 9 scénarios |
| Requêtes manuelles | REST Client / HTTP Client | [`tests/api/requetes.http`](tests/api/requetes.http) | 7 requêtes |

Les scénarios ci-dessous ont été exécutés sur une stack complète (`docker compose up --build`).

## 1. Scénarios fonctionnels (API, via le port 8080)

| # | Scénario | Entrée | Résultat attendu | Fonction |
| :-- | :--- | :--- | :--- | :--- |
| F1 | Scan nominal | `picture/code-barre_PC-UPJV_67430(1).jpg` | 200, `code=67430`, `type=CODE-39`, `angle_detecte=30`, `suivi.scan_count`, `suivi.last_scan` | FP1→FP5 |
| F2 | Résultat déterministe | même image envoyée deux fois | même valeur, même type, même angle ; compteur +1 | J3 |
| F3 | Consultation d'une valeur connue | `GET /api/scan?valeur=67430` | 200, compteur, date du dernier scan, `source=cache` | FP6 |
| F4 | Valeur jamais scannée | `GET /api/scan?valeur=inconnue` | 404 `VALEUR_INCONNUE` « Valeur jamais scannée » | FP6, FP7 |
| F5 | Paramètre manquant | `GET /api/scan` | 400 `PARAMETRE_INVALIDE` | Ambassadeur |
| F6 | Image sans code | `tests/api/fixtures/sans-code.png` | 422 `AUCUN_CODE` « Aucun code détecté » | FP2, FP7 |
| F7 | Fichier qui n'est pas une image | `pas-une-image.txt` déclaré `image/png` | 415 `IMAGE_INVALIDE` (contrôle de la signature réelle) | FC3, FS_1.3 |
| F8 | Image trop lourde | PNG de 5,3 Mo | 413 `IMAGE_INVALIDE` « taille supérieure à 5 Mo » | FC3, FS_1.3 |
| F9 | Aucun fichier | `POST /api/scan` vide | 400 `IMAGE_INVALIDE` | FS_1.3 |
| F10 | EAN-13 à clé erronée | valeur `3017620422009` (test unitaire) | 422 `VALEUR_INVALIDE`, **non enregistrée** | FS_3.2 |
| F11 | Valeur avec espaces / caractères de contrôle | `"  67430\x07 "` (test unitaire) | valeur normalisée `67430` | FS_3.3, FS_6.1 |

## 2. Scénarios de robustesse

| # | Scénario | Procédure | Résultat observé |
| :-- | :--- | :--- | :--- |
| R1 | Persistance | scan, puis `docker compose down` (sans `-v`) et `docker compose up -d` | compteur et dates conservés (lus depuis PostgreSQL, `source=postgres`) |
| R2 | Data Access indisponible | `docker compose stop data-csharp` puis scan / consultation | 503 `SERVICE_INDISPONIBLE` « Le service de données ne répond pas » |
| R3 | Data Process indisponible | `docker compose stop job-python` puis scan | 503 `SERVICE_INDISPONIBLE` « Le service de décodage ne répond pas » |
| R4 | Cache indisponible | `docker compose stop redis` puis scan / consultation | 200 : le service continue avec PostgreSQL (`source=postgres`), avertissement dans les logs de `data-csharp` |
| R5 | Base indisponible | `docker compose stop psql` puis scan | 503 `SERVICE_INDISPONIBLE` |
| R6 | Retour à la normale | `docker compose up -d` | 200 au scan suivant, sans intervention manuelle |
| R7 | Logs | `docker compose logs ambassadeur` | chaque indisponibilité est tracée (`ERROR Le service de données est indisponible : ...`) |

## 3. Sécurité et isolation

| # | Vérification | Commande | Résultat observé |
| :-- | :--- | :--- | :--- |
| S1 | Seul le port 8080 est publié | `docker compose ps` | seul `ihm` a un port publié (`0.0.0.0:8080->80`) |
| S2 | L'IHM ne joint pas la base | `docker compose exec ihm nc -z psql 5432` | `bad address 'psql'` (pas de réseau commun) |
| S3 | L'Ambassadeur ne joint ni la base ni le cache | connexion à `psql:5432` et `redis:6379` | refusée ; `job-python:5000` et `data-csharp:5000` joignables |
| S4 | Le Data Process est isolé | connexion à `psql`, `redis`, Internet | refusée (`backend-net` est `internal`) |
| S5 | Compte applicatif non privilégié | `psql -U data_user` : `DELETE FROM scans`, `CREATE TABLE` | `permission denied` (droits SELECT / INSERT / UPDATE uniquement, `rolsuper = f`) |
| S6 | Conteneurs applicatifs non-root | `docker compose exec <service> id` | `appuser` (Python), `app` (C#) |
| S7 | Aucun secret dans le dépôt | `docker compose config` sans `.env` | refus de démarrer : « Copier .env.example en .env » |
| S8 | Politique de sécurité du navigateur | en-têtes Nginx | CSP `script-src 'self'` : aucun script externe (React est servi localement) |

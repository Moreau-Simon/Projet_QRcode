#!/bin/sh
# ==============================================================================
# Initialisation PostgreSQL (exécutée UNE SEULE FOIS, au premier démarrage du
# conteneur, lorsque le volume pgdata est vide).
#
# Aucun secret n'est écrit dans ce fichier : le nom de la base, l'utilisateur
# applicatif et son mot de passe sont lus dans les variables d'environnement
# fournies par docker-compose (elles-mêmes issues du fichier .env).
# ==============================================================================
set -e

: "${POSTGRES_DB:?POSTGRES_DB manquant}"
: "${APP_DB_USER:?APP_DB_USER manquant}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD manquant}"

# Les valeurs sont transmises à psql en variables (-v) et insérées avec
# :'var' (littéral échappé) / :"var" (identifiant échappé) : pas d'injection SQL.
psql -v ON_ERROR_STOP=1 \
     --username "$POSTGRES_USER" \
     --dbname "$POSTGRES_DB" \
     -v app_user="$APP_DB_USER" \
     -v app_password="$APP_DB_PASSWORD" \
     -v app_db="$POSTGRES_DB" <<'SQL'

-- 1. Utilisateur applicatif dédié au Data Access (jamais le superutilisateur)
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'app_user', :'app_password')
WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = :'app_user')
\gexec

-- 2. Schéma minimal : suivi des scans (FP4 / FP6)
--    valeur      : donnée normalisée (QR ou code-barres, longueur libre)
--    symbologie  : type de code lu (QR, EAN-13, CODE-39, ...)
--    scan_count  : compteur de scans réussis
--    first_scan / last_scan : dates du premier et du dernier scan
CREATE TABLE IF NOT EXISTS scans (
    id          SERIAL PRIMARY KEY,
    valeur      TEXT        NOT NULL UNIQUE,
    symbologie  VARCHAR(32) NOT NULL DEFAULT 'INCONNUE',
    scan_count  INTEGER     NOT NULL DEFAULT 1 CHECK (scan_count > 0),
    first_scan  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_scan   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. Droits minimaux (principe du moindre privilège) :
--    connexion + lecture / insertion / mise à jour de la seule table scans.
--    Pas de DELETE, pas de DROP, pas de CREATE sur le schéma.
GRANT CONNECT ON DATABASE :"app_db" TO :"app_user";
GRANT USAGE ON SCHEMA public TO :"app_user";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE scans TO :"app_user";
GRANT USAGE, SELECT ON SEQUENCE scans_id_seq TO :"app_user";
SQL

echo "[init-db] Utilisateur applicatif '$APP_DB_USER' et table 'scans' prêts."

"""
Ambassadeur / API (Python) - point d'orchestration logique.

Reçoit les requêtes de l'IHM (via le reverse proxy Nginx), valide les paramètres,
appelle le Data Process (job-python) puis le Data Access (data-csharp), et renvoie
une réponse JSON structurée. Il n'accède jamais directement à la base de données.

Contrat HTTP exposé à l'IHM (tout passe par http://localhost:8080/api/...) :

  POST /api/scan            multipart, champ "file" (PNG ou JPEG, 5 Mo max)
       200 {"status": "success", "code", "type", "angle_detecte", "analyse", "suivi"}
  GET  /api/scan?valeur=... consultation du compteur d'une valeur (FP6)
       200 {"status": "success", "suivi"}

  Erreurs : {"status": "error", "error_code", "error"}
       400 IMAGE_INVALIDE / PARAMETRE_INVALIDE   413 IMAGE_INVALIDE (taille)
       415 IMAGE_INVALIDE (format)               422 AUCUN_CODE / VALEUR_INVALIDE
       404 VALEUR_INCONNUE                       503 SERVICE_INDISPONIBLE

  suivi = {"valeur", "symbologie", "scan_count", "first_scan", "last_scan", "source"}
"""
import logging
import os
import unicodedata

import requests
from flask import Flask, jsonify, request
from werkzeug.exceptions import RequestEntityTooLarge

logging.basicConfig(level=logging.INFO, format="%(asctime)s [ambassadeur] %(levelname)s %(message)s")
log = logging.getLogger(__name__)

JOB_URL = os.getenv("JOB_URL", "http://job-python:5000").rstrip("/")
DATA_URL = os.getenv("DATA_URL", "http://data-csharp:5000").rstrip("/")
TIMEOUT = int(os.getenv("HTTP_TIMEOUT", "30"))

# FC3 / FS_1.3 : image exploitable = PNG ou JPEG, 5 Mo maximum
MAX_IMAGE_BYTES = 5 * 1024 * 1024
SIGNATURES = {
    b"\x89PNG\r\n\x1a\n": "image/png",
    b"\xff\xd8\xff": "image/jpeg",
}
MAX_VALEUR_LENGTH = 4096

MESSAGES = {
    "IMAGE_INVALIDE": "Image invalide",
    "AUCUN_CODE": "Aucun code détecté",
    "VALEUR_INVALIDE": "Valeur invalide",
    "VALEUR_INCONNUE": "Valeur jamais scannée",
    "SERVICE_INDISPONIBLE": "Service indisponible",
}

app = Flask(__name__)
# Marge pour l'enveloppe multipart ; la taille de l'image elle-même est contrôlée ensuite
app.config["MAX_CONTENT_LENGTH"] = MAX_IMAGE_BYTES + 512 * 1024


def erreur(http_status: int, error_code: str, detail: str | None = None, **extra):
    message = MESSAGES.get(error_code, "Paramètre invalide")
    if detail:
        message = f"{message} : {detail}"
    return jsonify({"status": "error", "error_code": error_code, "error": message, **extra}), http_status


def service_indisponible(service: str, cause):
    log.error("%s est indisponible : %s", service, cause)
    return erreur(503, "SERVICE_INDISPONIBLE", f"{service} ne répond pas")


# ---------------------------------------------------------------------------
# FS_1.3 - Valider l'image
# ---------------------------------------------------------------------------
def detecter_format(contenu: bytes) -> str | None:
    """Format réel du fichier d'après sa signature (et non son extension)."""
    for signature, mime in SIGNATURES.items():
        if contenu.startswith(signature):
            return mime
    return None


def valider_image(fichier):
    """Renvoie (contenu, mime, None) si l'image est exploitable, sinon (None, None, réponse_erreur)."""
    if fichier is None or not fichier.filename:
        return None, None, erreur(400, "IMAGE_INVALIDE", "aucun fichier envoyé")
    contenu = fichier.read(MAX_IMAGE_BYTES + 1)
    if not contenu:
        return None, None, erreur(400, "IMAGE_INVALIDE", "fichier vide")
    if len(contenu) > MAX_IMAGE_BYTES:
        return None, None, erreur(413, "IMAGE_INVALIDE", "taille supérieure à 5 Mo")
    mime = detecter_format(contenu)
    if mime is None:
        return None, None, erreur(415, "IMAGE_INVALIDE", "format accepté : PNG ou JPEG")
    return contenu, mime, None


def normaliser_valeur(valeur: str | None) -> str:
    """FS_6.1 : suppression des espaces externes et des caractères de contrôle."""
    if valeur is None:
        return ""
    return "".join(c for c in valeur if unicodedata.category(c) != "Cc" or c in "\t\n").strip()


def suivi_depuis(reponse_data: dict) -> dict:
    data = reponse_data.get("data") or {}
    return {
        "valeur": data.get("valeur"),
        "symbologie": data.get("symbologie"),
        "scan_count": data.get("scan_count"),
        "first_scan": data.get("first_scan"),
        "last_scan": data.get("last_scan"),
        "source": reponse_data.get("source"),
    }


def lire_json(reponse: requests.Response) -> dict | None:
    try:
        corps = reponse.json()
        return corps if isinstance(corps, dict) else None
    except ValueError:
        return None


@app.errorhandler(RequestEntityTooLarge)
def trop_gros(_):
    return erreur(413, "IMAGE_INVALIDE", "taille supérieure à 5 Mo")


@app.get("/health")
def health():
    return jsonify({"status": "ok"}), 200


# ---------------------------------------------------------------------------
# Scénario nominal : image -> décodage/qualification -> suivi -> résultat
# ---------------------------------------------------------------------------
@app.post("/api/scan")
def scanner():
    contenu, mime, err = valider_image(request.files.get("file"))
    if err:
        return err

    # 1. Data Process : détecter, décoder et qualifier (FP2 + FP3)
    try:
        rep_job = requests.post(f"{JOB_URL}/scan", files={"file": ("image", contenu, mime)}, timeout=TIMEOUT)
    except requests.RequestException as e:
        return service_indisponible("Le service de décodage", e)

    resultat = lire_json(rep_job)
    if resultat is None:
        return service_indisponible("Le service de décodage", f"réponse non JSON (HTTP {rep_job.status_code})")

    if rep_job.status_code != 200 or resultat.get("status") != "success":
        code = resultat.get("error_code")
        if code not in ("IMAGE_INVALIDE", "AUCUN_CODE", "VALEUR_INVALIDE"):
            return service_indisponible("Le service de décodage", f"HTTP {rep_job.status_code}")
        extra, detail = {}, None
        if code == "IMAGE_INVALIDE":
            detail = "fichier illisible"
        elif code == "VALEUR_INVALIDE":
            # La valeur lue est renvoyée pour information, mais elle n'est PAS enregistrée
            analyse = resultat.get("analyse") or {}
            detail = (analyse.get("details") or {}).get("erreur")
            extra = {
                "code": resultat.get("data"),
                "type": resultat.get("type"),
                "angle_detecte": resultat.get("angle_detecte"),
                "analyse": analyse,
            }
        return erreur(400 if code == "IMAGE_INVALIDE" else 422, code, detail, **extra)

    # 2. Data Access : conserver le suivi du scan (FP4)
    try:
        rep_data = requests.post(
            f"{DATA_URL}/api/scans",
            json={"valeur": resultat.get("data"), "symbologie": resultat.get("type")},
            timeout=TIMEOUT,
        )
    except requests.RequestException as e:
        return service_indisponible("Le service de données", e)

    corps_data = lire_json(rep_data)
    if rep_data.status_code != 200 or corps_data is None:
        return service_indisponible("Le service de données", f"HTTP {rep_data.status_code}")

    # 3. Construire la réponse (FS_5.1)
    return jsonify({
        "status": "success",
        "code": resultat.get("data"),
        "type": resultat.get("type"),
        "angle_detecte": resultat.get("angle_detecte"),
        "analyse": resultat.get("analyse") or {},
        "suivi": suivi_depuis(corps_data),
    }), 200


# ---------------------------------------------------------------------------
# FP6 - Consulter le compteur d'une valeur
# ---------------------------------------------------------------------------
@app.get("/api/scan")
def consulter():
    valeur = normaliser_valeur(request.args.get("valeur"))
    if not valeur:
        return erreur(400, "PARAMETRE_INVALIDE", "la valeur à consulter est obligatoire")
    if len(valeur) > MAX_VALEUR_LENGTH:
        return erreur(400, "PARAMETRE_INVALIDE", f"valeur limitée à {MAX_VALEUR_LENGTH} caractères")

    try:
        rep = requests.get(f"{DATA_URL}/api/scans", params={"valeur": valeur}, timeout=TIMEOUT)
    except requests.RequestException as e:
        return service_indisponible("Le service de données", e)

    if rep.status_code == 404:
        return erreur(404, "VALEUR_INCONNUE", valeur=valeur)

    corps = lire_json(rep)
    if rep.status_code != 200 or corps is None:
        return service_indisponible("Le service de données", f"HTTP {rep.status_code}")

    return jsonify({"status": "success", "suivi": suivi_depuis(corps)}), 200


if __name__ == "__main__":
    # Développement local uniquement ; en conteneur, gunicorn est utilisé (voir Dockerfile)
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8000")))

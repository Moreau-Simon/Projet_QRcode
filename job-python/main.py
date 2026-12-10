"""
Data Process (OCR / Decode) - Python

Reçoit une image déjà validée par l'Ambassadeur et produit une valeur décodée,
qualifiée et normalisée. Le découpage suit l'analyse fonctionnelle :

  FP2 Détecter et décoder un code
      FS_2.1 pretraiter_image     : niveaux de gris + plusieurs ajustements de contraste
      FS_2.2 localiser_code       : recherche du code sous plusieurs angles et en négatif
      FS_2.3 extraire_valeur      : lecture du contenu brut
  FP3 Qualifier la valeur décodée
      FS_3.1 identifier_symbologie
      FS_3.2 controler_valeur     : contrôle (clé EAN/UPC, contenu QR...) + analyse
      FS_3.3 normaliser_valeur    : suppression des espaces externes et caractères de contrôle

Contrat HTTP (interne, réseau backend-net) :
  POST /scan (multipart, champ "file")
    200 {"status": "success", "data", "type", "angle_detecte", "analyse"}
    400 {"status": "error", "error_code": "IMAGE_INVALIDE", "message"}
    422 {"status": "error", "error_code": "AUCUN_CODE", "message"}
    422 {"status": "error", "error_code": "VALEUR_INVALIDE", "message", "data", "type", "analyse"}
  GET /health -> 200
"""
import io
import logging
import re
import unicodedata

from flask import Flask, jsonify, request
from PIL import Image, ImageOps, UnidentifiedImageError
from pyzbar.pyzbar import decode

logging.basicConfig(level=logging.INFO, format="%(asctime)s [job-python] %(levelname)s %(message)s")
log = logging.getLogger(__name__)

app = Flask(__name__)

# Angles testés pour retrouver un code incliné (FS_2.2)
ANGLES = range(0, 180, 15)

# Correspondance type pyzbar -> symbologie affichée (FS_3.1).
# Toutes les symbologies lues par la bibliothèque sont acceptées.
SYMBOLOGIES = {
    "QRCODE": "QR",
    "EAN13": "EAN-13",
    "EAN8": "EAN-8",
    "UPCA": "UPC-A",
    "UPCE": "UPC-E",
    "ISBN13": "ISBN-13",
    "ISBN10": "ISBN-10",
    "CODE39": "CODE-39",
    "CODE93": "CODE-93",
    "CODE128": "CODE-128",
    "I25": "ITF",
    "CODABAR": "CODABAR",
    "DATABAR": "GS1-DATABAR",
    "DATABAR_EXP": "GS1-DATABAR-EXP",
    "PDF417": "PDF417",
}
SYMBOLOGIE_INCONNUE = "INCONNUE"

# Symbologies numériques avec clé de contrôle GS1 (modulo 10) et longueur attendue
CLES_GS1 = {"EAN-13": 13, "EAN-8": 8, "UPC-A": 12, "ISBN-13": 13}

USAGES = {
    "CODE-39": "Inventaire / matériel industriel",
    "CODE-93": "Logistique / inventaire",
    "CODE-128": "Logistique / distribution",
    "ITF": "Emballages / cartons de transport",
    "CODABAR": "Bibliothèques / laboratoires",
    "PDF417": "Documents / titres de transport",
}

PREFIXES_GS1 = [
    ((0, 139), "États-Unis / Canada"),
    ((300, 379), "France / Monaco"),
    ((400, 440), "Allemagne"),
    ((450, 459), "Japon"),
    ((490, 499), "Japon"),
    ((500, 509), "Royaume-Uni"),
    ((540, 549), "Belgique / Luxembourg"),
    ((690, 699), "Chine"),
    ((760, 769), "Suisse / Liechtenstein"),
    ((800, 839), "Italie"),
    ((840, 849), "Espagne"),
    ((870, 879), "Pays-Bas"),
    ((978, 979), "Livre (ISBN)"),
]

RE_URL = re.compile(r"^(https?|ftp)://\S+$", re.IGNORECASE)
RE_EMAIL = re.compile(r"^(mailto:)?[^@\s]+@[^@\s]+\.[^@\s]+$", re.IGNORECASE)
RE_TEL = re.compile(r"^tel:\+?[\d\s.-]+$", re.IGNORECASE)


class ValeurInvalide(Exception):
    """La valeur décodée ne passe pas le contrôle (FS_3.2)."""


# ---------------------------------------------------------------------------
# FP2 - Détecter et décoder un code
# ---------------------------------------------------------------------------
# Table de renforcement du contraste : pixel x 1.5, borné à 255
CONTRASTE = [min(255, int(p * 1.5 + 0.5)) for p in range(256)]

# En dessous de cette largeur (ex. webcam 640x480), une version agrandie x2 est aussi essayée
LARGEUR_AGRANDISSEMENT = 1000


def lire_image(contenu: bytes):
    """Décode les octets reçus en image (Pillow). Renvoie None si illisible."""
    if not contenu:
        return None
    try:
        image = Image.open(io.BytesIO(contenu))
        image.load()
        return image.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        return None


def pretraiter_image(image):
    """
    FS_2.1 : conversion en niveaux de gris puis ajustement du contraste.

    Un renforcement fixe sature les images déjà claires (QR code sur papier blanc ou sur
    un écran de téléphone filmé par une webcam) : les modules clairs et foncés deviennent
    blancs tous les deux. On produit donc plusieurs versions, de la plus neutre à la plus
    forte, essayées dans cet ordre :
      1. niveaux de gris sans retouche ;
      2. étirement automatique de l'histogramme (s'adapte aux images sombres ou claires) ;
      3. renforcement fixe x1.5 (images ternes) ;
      4. pour les petites images, version 1 agrandie x2 (petits codes peu résolus).
    """
    gris = image.convert("L")
    versions = [gris, ImageOps.autocontrast(gris, cutoff=1), gris.point(CONTRASTE)]
    largeur, hauteur = gris.size
    if largeur < LARGEUR_AGRANDISSEMENT:
        versions.append(gris.resize((largeur * 2, hauteur * 2), Image.BICUBIC))
    return versions


def rotate_image(image, angle):
    """Fait pivoter l'image autour de son centre (dimensions conservées)."""
    return image.rotate(angle, resample=Image.BILINEAR)


def localiser_code(versions):
    """
    FS_2.2 : cherche un code dans chaque version prétraitée, en faisant pivoter l'image
    par pas de 15° (utile aux codes-barres ; un QR code est lu quel que soit son angle).

    Les codes en couleurs inversées (modules clairs sur fond foncé, par exemple le QR
    d'ajout d'ami de Clash Royale ou un QR affiché en mode sombre) ne sont pas lus par
    zbar : chaque version est donc aussi essayée en négatif. Le négatif n'est testé qu'à
    0°, après les versions normales, pour ne pas ralentir la lecture des codes classiques.
    Renvoie (code_pyzbar, angle) ou (None, None) si aucun code n'est trouvé.
    """
    for angle in ANGLES:
        for version in versions:
            image = version if angle == 0 else rotate_image(version, angle)
            codes = decode(image)
            if codes:
                return codes[0], angle
        if angle == 0:
            for version in versions:
                codes = decode(ImageOps.invert(version))
                if codes:
                    return codes[0], 0
    return None, None


def extraire_valeur(code) -> str:
    """FS_2.3 : contenu brut du code (UTF-8, sinon Latin-1 pour ne rien perdre)."""
    try:
        return code.data.decode("utf-8")
    except UnicodeDecodeError:
        return code.data.decode("latin-1")


# ---------------------------------------------------------------------------
# FP3 - Qualifier la valeur décodée
# ---------------------------------------------------------------------------
def identifier_symbologie(type_motif: str) -> str:
    """FS_3.1 : symbologie lisible à partir du type renvoyé par le décodeur."""
    if not type_motif:
        return SYMBOLOGIE_INCONNUE
    return SYMBOLOGIES.get(type_motif.upper(), type_motif.upper())


def normaliser_valeur(valeur: str) -> str:
    """FS_3.3 : supprime les espaces externes et les caractères de contrôle."""
    sans_controle = "".join(
        c if unicodedata.category(c) != "Cc" or c in "\t\n" else "" for c in valeur
    )
    return sans_controle.strip()


def cle_gs1(chiffres: str) -> int:
    """Clé de contrôle GS1 (modulo 10) calculée sur tous les chiffres sauf le dernier."""
    corps = chiffres[:-1]
    total = sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(corps)))
    return (10 - total % 10) % 10


def origine_gs1(ean13: str) -> str:
    prefixe = int(ean13[:3])
    for (debut, fin), pays in PREFIXES_GS1:
        if debut <= prefixe <= fin:
            return pays
    return f"Préfixe GS1 {prefixe:03d}"


def type_contenu_qr(valeur: str) -> str:
    if RE_URL.match(valeur):
        return "URL"
    if RE_EMAIL.match(valeur):
        return "E-mail"
    if RE_TEL.match(valeur):
        return "Téléphone"
    if valeur.upper().startswith("WIFI:"):
        return "Configuration Wi-Fi"
    if valeur.upper().startswith("BEGIN:VCARD"):
        return "Carte de visite (vCard)"
    return "Texte"


def controler_valeur(valeur: str, symbologie: str) -> dict:
    """
    FS_3.2 : contrôle la valeur et produit l'analyse.
    Lève ValeurInvalide (avec l'analyse en argument) si la valeur est erronée.
    """
    analyse = {"symbologie": symbologie, "longueur": len(valeur), "est_valide": True, "details": {}}
    details = analyse["details"]

    def invalide(raison: str):
        analyse["est_valide"] = False
        details["erreur"] = raison
        raise ValeurInvalide(analyse)

    if not valeur:
        invalide("Valeur vide")

    if symbologie in CLES_GS1:
        longueur = CLES_GS1[symbologie]
        if len(valeur) != longueur or not valeur.isdigit():
            invalide(f"Format {symbologie} invalide ({longueur} chiffres attendus)")
        cle_calculee = cle_gs1(valeur)
        details["cle_calculee"] = cle_calculee
        details["cle_fournie"] = int(valeur[-1])
        if cle_calculee != int(valeur[-1]):
            invalide("Clé de contrôle erronée")
        if symbologie in ("EAN-13", "ISBN-13"):
            details["origine_gs1"] = origine_gs1(valeur)
    elif symbologie == "QR":
        details["type_contenu"] = type_contenu_qr(valeur)
    else:
        if symbologie in USAGES:
            details["type_usage"] = USAGES[symbologie]
        details["alphanumerique"] = valeur.replace("-", "").replace(" ", "").isalnum()

    return analyse


def qualifier(valeur_brute: str, type_motif: str):
    """FP3 complète : symbologie, normalisation puis contrôle. Renvoie (valeur, symbologie, analyse)."""
    symbologie = identifier_symbologie(type_motif)
    valeur = normaliser_valeur(valeur_brute)
    analyse = controler_valeur(valeur, symbologie)
    return valeur, symbologie, analyse


# ---------------------------------------------------------------------------
# API HTTP
# ---------------------------------------------------------------------------
def erreur(http: int, code: str, message: str, **extra):
    return jsonify({"status": "error", "error_code": code, "message": message, **extra}), http


@app.get("/health")
def health():
    return jsonify({"status": "ok"}), 200


@app.post("/scan")
def scan():
    fichier = request.files.get("file")
    if fichier is None:
        return erreur(400, "IMAGE_INVALIDE", "Aucun fichier envoyé.")

    image = lire_image(fichier.read())
    if image is None:
        return erreur(400, "IMAGE_INVALIDE", "Image illisible.")

    code, angle = localiser_code(pretraiter_image(image))
    if code is None:
        return erreur(422, "AUCUN_CODE", "Aucun code détecté.")

    valeur_brute = extraire_valeur(code)
    try:
        valeur, symbologie, analyse = qualifier(valeur_brute, code.type)
    except ValeurInvalide as e:
        analyse = e.args[0]
        log.info("Valeur invalide (%s) : %s", analyse["symbologie"], analyse["details"].get("erreur"))
        return erreur(422, "VALEUR_INVALIDE", "Valeur invalide : " + analyse["details"].get("erreur", ""),
                      data=normaliser_valeur(valeur_brute), type=analyse["symbologie"],
                      angle_detecte=angle, analyse=analyse)

    log.info("Code %s décodé à %d°", symbologie, angle)
    return jsonify({
        "status": "success",
        "data": valeur,
        "type": symbologie,
        "angle_detecte": angle,
        "analyse": analyse,
    }), 200


if __name__ == "__main__":
    # Développement local uniquement ; en conteneur, gunicorn est utilisé (voir Dockerfile)
    app.run(host="0.0.0.0", port=5000)

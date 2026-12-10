import importlib.util
import io
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

# Chargement dynamique du module job-python (le dossier contient un tiret)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
spec = importlib.util.spec_from_file_location("job_main", os.path.join(ROOT, "job-python", "main.py"))
job = importlib.util.module_from_spec(spec)
spec.loader.exec_module(job)

PICTURE = os.path.join(ROOT, "picture", "code-barre_PC-UPJV_67430(1).jpg")


def png_bytes(image) -> bytes:
    tampon = io.BytesIO()
    image.save(tampon, format="PNG")
    return tampon.getvalue()


def image_unie(largeur, hauteur, couleur):
    return Image.new("RGB", (largeur, hauteur), couleur)


class TestDecodage(unittest.TestCase):
    """FP2 - Détecter et décoder un code."""

    def test_rotation_conserve_les_dimensions(self):
        img = image_unie(80, 120, (0, 0, 0))
        self.assertEqual(job.rotate_image(img, 45).size, img.size)

    def test_pretraitement_produit_une_image_en_niveaux_de_gris(self):
        versions = job.pretraiter_image(image_unie(60, 50, (100, 100, 100)))
        self.assertTrue(all(v.mode == "L" for v in versions))
        brut, _, renforce, agrandie = versions
        self.assertEqual(brut.getpixel((0, 0)), 100)       # gris sans retouche en premier
        self.assertEqual(renforce.getpixel((0, 0)), 150)   # contraste x1.5
        self.assertEqual(agrandie.size, (120, 100))        # petite image agrandie x2

    def test_pretraitement_grande_image_non_agrandie(self):
        self.assertEqual(len(job.pretraiter_image(image_unie(1280, 720, (0, 0, 0)))), 3)

    def test_image_claire_lisible_malgre_la_saturation(self):
        """Régression : un QR code clair (écran, papier blanc) ne doit pas être saturé."""
        base = job.pretraiter_image(image_unie(10, 10, (180, 180, 180)))
        self.assertEqual(base[2].getpixel((0, 0)), 255)    # x1.5 sature ce gris clair...
        self.assertEqual(base[0].getpixel((0, 0)), 180)    # ...mais la version brute reste exploitable

    def test_code_en_couleurs_inversees_lu_en_negatif(self):
        """Régression : QR clair sur fond foncé (ex. ajout d'ami Clash Royale) non détecté."""
        code = SimpleNamespace(data=b"https://exemple.fr", type="QRCODE")

        def decode_negatif_seulement(image):
            # Le faux décodeur ne lit que l'image inversée (gris 100 -> 155)
            return [code] if image.getpixel((0, 0)) == 155 else []

        with patch.object(job, "decode", side_effect=decode_negatif_seulement):
            trouve, angle = job.localiser_code(job.pretraiter_image(image_unie(1280, 720, (100, 100, 100))))
        self.assertIs(trouve, code)
        self.assertEqual(angle, 0)

    def test_negatif_essaye_apres_les_versions_normales(self):
        """Un code classique est trouvé sans passer par le négatif."""
        vus = []
        code = SimpleNamespace(data=b"67430", type="CODE39")

        def decode_trace(image):
            vus.append(image.getpixel((0, 0)))
            return [code]

        with patch.object(job, "decode", side_effect=decode_trace):
            job.localiser_code(job.pretraiter_image(image_unie(1280, 720, (100, 100, 100))))
        self.assertEqual(vus, [100])

    def test_lire_image_illisible(self):
        self.assertIsNone(job.lire_image(b"pas une image"))
        self.assertIsNone(job.lire_image(b""))

    def test_extraire_valeur_latin1(self):
        code = SimpleNamespace(data="café".encode("latin-1"))
        self.assertEqual(job.extraire_valeur(code), "café")


class TestQualification(unittest.TestCase):
    """FP3 - Qualifier la valeur décodée."""

    def test_identifier_symbologie(self):
        self.assertEqual(job.identifier_symbologie("QRCODE"), "QR")
        self.assertEqual(job.identifier_symbologie("EAN13"), "EAN-13")
        self.assertEqual(job.identifier_symbologie("CODE39"), "CODE-39")
        # Toute symbologie lue est acceptée, même non répertoriée
        self.assertEqual(job.identifier_symbologie("DATAMATRIX"), "DATAMATRIX")
        self.assertEqual(job.identifier_symbologie(""), "INCONNUE")

    def test_normaliser_supprime_espaces_externes_et_controles(self):
        self.assertEqual(job.normaliser_valeur("  67430\x00\x07 \r\n"), "67430")
        self.assertEqual(job.normaliser_valeur("\x1bABC\x7f"), "ABC")

    def test_normaliser_conserve_les_retours_a_la_ligne_internes(self):
        self.assertEqual(job.normaliser_valeur("BEGIN:VCARD\r\nFN:Test\r\nEND:VCARD"),
                         "BEGIN:VCARD\nFN:Test\nEND:VCARD")

    def test_cle_gs1(self):
        self.assertEqual(job.cle_gs1("3017620422003"), 3)  # EAN-13
        self.assertEqual(job.cle_gs1("96385074"), 4)       # EAN-8
        self.assertEqual(job.cle_gs1("036000291452"), 2)   # UPC-A

    def test_ean13_valide_avec_origine(self):
        analyse = job.controler_valeur("3017620422003", "EAN-13")
        self.assertTrue(analyse["est_valide"])
        self.assertEqual(analyse["details"]["cle_calculee"], 3)
        self.assertEqual(analyse["details"]["origine_gs1"], "France / Monaco")

    def test_ean13_cle_erronee_invalide(self):
        with self.assertRaises(job.ValeurInvalide) as ctx:
            job.controler_valeur("3017620422009", "EAN-13")
        analyse = ctx.exception.args[0]
        self.assertFalse(analyse["est_valide"])
        self.assertIn("Clé", analyse["details"]["erreur"])

    def test_ean13_longueur_incorrecte_invalide(self):
        with self.assertRaises(job.ValeurInvalide):
            job.controler_valeur("301762042", "EAN-13")

    def test_ean8_et_upca_valides(self):
        self.assertTrue(job.controler_valeur("96385074", "EAN-8")["est_valide"])
        self.assertTrue(job.controler_valeur("036000291452", "UPC-A")["est_valide"])

    def test_qr_type_de_contenu(self):
        self.assertEqual(job.controler_valeur("https://www.u-picardie.fr", "QR")["details"]["type_contenu"], "URL")
        self.assertEqual(job.controler_valeur("contact@u-picardie.fr", "QR")["details"]["type_contenu"], "E-mail")
        self.assertEqual(job.controler_valeur("WIFI:S:iut;T:WPA;;", "QR")["details"]["type_contenu"],
                         "Configuration Wi-Fi")
        self.assertEqual(job.controler_valeur("Bonjour", "QR")["details"]["type_contenu"], "Texte")

    def test_valeur_vide_invalide(self):
        with self.assertRaises(job.ValeurInvalide):
            job.qualifier(" \x00 ", "QRCODE")

    def test_code39_usage(self):
        analyse = job.controler_valeur("PC-UPJV-67430", "CODE-39")
        self.assertTrue(analyse["est_valide"])
        self.assertIn("Inventaire", analyse["details"]["type_usage"])
        self.assertTrue(analyse["details"]["alphanumerique"])

    def test_qualifier_normalise_avant_controle(self):
        valeur, symbologie, analyse = job.qualifier(" 3017620422003\n", "EAN13")
        self.assertEqual((valeur, symbologie), ("3017620422003", "EAN-13"))
        self.assertTrue(analyse["est_valide"])


class TestEndpointScan(unittest.TestCase):
    """Contrat HTTP POST /scan."""

    def setUp(self):
        self.client = job.app.test_client()

    def post(self, contenu: bytes):
        return self.client.post("/scan", data={"file": (io.BytesIO(contenu), "image.png")},
                                content_type="multipart/form-data")

    def test_health(self):
        self.assertEqual(self.client.get("/health").status_code, 200)

    def test_sans_fichier(self):
        r = self.client.post("/scan", data={})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.get_json()["error_code"], "IMAGE_INVALIDE")

    def test_fichier_illisible(self):
        r = self.post(b"fichier non image")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.get_json()["error_code"], "IMAGE_INVALIDE")

    def test_image_sans_code(self):
        r = self.post(png_bytes(image_unie(200, 200, (255, 255, 255))))
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.get_json()["error_code"], "AUCUN_CODE")

    @unittest.skipUnless(os.path.exists(PICTURE), "image d'exemple absente")
    def test_image_reelle_resultat_deterministe(self):
        """J3 : une entrée connue produit toujours le même résultat."""
        with open(PICTURE, "rb") as f:
            contenu = f.read()
        for _ in range(2):
            r = self.post(contenu)
            self.assertEqual(r.status_code, 200)
            corps = r.get_json()
            self.assertEqual(corps["data"], "67430")
            self.assertEqual(corps["type"], "CODE-39")
            self.assertEqual(corps["angle_detecte"], 30)

    def test_valeur_invalide_renvoie_422_avec_analyse(self):
        faux_code = SimpleNamespace(data=b"3017620422009", type="EAN13")
        with patch.object(job, "decode", return_value=[faux_code]):
            r = self.post(png_bytes(image_unie(10, 10, (0, 0, 0))))
        self.assertEqual(r.status_code, 422)
        corps = r.get_json()
        self.assertEqual(corps["error_code"], "VALEUR_INVALIDE")
        self.assertEqual(corps["type"], "EAN-13")
        self.assertFalse(corps["analyse"]["est_valide"])

    def test_succes_renvoie_valeur_normalisee(self):
        faux_code = SimpleNamespace(data=b"  https://u-picardie.fr \x00", type="QRCODE")
        with patch.object(job, "decode", return_value=[faux_code]):
            r = self.post(png_bytes(image_unie(10, 10, (0, 0, 0))))
        self.assertEqual(r.status_code, 200)
        corps = r.get_json()
        self.assertEqual(corps["data"], "https://u-picardie.fr")
        self.assertEqual(corps["type"], "QR")
        self.assertEqual(corps["angle_detecte"], 0)


if __name__ == "__main__":
    unittest.main()

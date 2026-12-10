import importlib.util
import io
import os
import unittest
from unittest.mock import MagicMock, patch

import requests

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
spec = importlib.util.spec_from_file_location("ambassadeur_main", os.path.join(ROOT, "ambassadeur", "main.py"))
amb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(amb)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64

SUIVI_DATA = {
    "status": "success",
    "source": "postgres",
    "data": {"valeur": "67430", "symbologie": "CODE-39", "scan_count": 5,
             "first_scan": "2026-12-01T10:00:00Z", "last_scan": "2026-12-10T14:00:00Z"},
}
JOB_OK = {"status": "success", "data": "67430", "type": "CODE-39", "angle_detecte": 30,
          "analyse": {"symbologie": "CODE-39", "est_valide": True, "details": {}}}


def reponse(status: int, corps=None):
    r = MagicMock()
    r.status_code = status
    if corps is None:
        r.json.side_effect = ValueError("pas de JSON")
    else:
        r.json.return_value = corps
    return r


class BaseTest(unittest.TestCase):
    def setUp(self):
        self.client = amb.app.test_client()

    def envoyer(self, contenu=PNG, nom="scan.png"):
        return self.client.post("/api/scan", data={"file": (io.BytesIO(contenu), nom)},
                                content_type="multipart/form-data")


class TestValidationImage(BaseTest):
    """FS_1.3 - Valider l'image (avant tout appel aux autres services)."""

    def test_health(self):
        self.assertEqual(self.client.get("/health").status_code, 200)

    def test_sans_fichier(self):
        r = self.client.post("/api/scan", data={})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.get_json()["error_code"], "IMAGE_INVALIDE")

    @patch.object(amb.requests, "post")
    def test_format_non_accepte(self, post):
        r = self.envoyer(b"GIF89a....", "image.gif")
        self.assertEqual(r.status_code, 415)
        self.assertEqual(r.get_json()["error_code"], "IMAGE_INVALIDE")
        post.assert_not_called()

    @patch.object(amb.requests, "post")
    def test_extension_trompeuse_refusee(self, post):
        r = self.envoyer(b"texte quelconque", "faux.png")
        self.assertEqual(r.status_code, 415)
        post.assert_not_called()

    @patch.object(amb.requests, "post")
    def test_image_trop_lourde(self, post):
        r = self.envoyer(PNG + b"\x00" * amb.MAX_IMAGE_BYTES)
        self.assertEqual(r.status_code, 413)
        self.assertIn("5 Mo", r.get_json()["error"])
        post.assert_not_called()

    def test_detecter_format(self):
        self.assertEqual(amb.detecter_format(PNG), "image/png")
        self.assertEqual(amb.detecter_format(JPEG), "image/jpeg")
        self.assertIsNone(amb.detecter_format(b"RIFF....WEBP"))


class TestScenarioScan(BaseTest):
    """Scénario nominal et cas d'erreur du diagramme de séquence."""

    @patch.object(amb.requests, "post")
    def test_succes_complet(self, post):
        post.side_effect = [reponse(200, JOB_OK), reponse(200, SUIVI_DATA)]
        r = self.envoyer(JPEG, "scan.jpg")

        self.assertEqual(r.status_code, 200)
        corps = r.get_json()
        self.assertEqual(corps["code"], "67430")
        self.assertEqual(corps["type"], "CODE-39")
        self.assertEqual(corps["angle_detecte"], 30)
        self.assertEqual(corps["suivi"]["scan_count"], 5)
        self.assertEqual(corps["suivi"]["last_scan"], "2026-12-10T14:00:00Z")
        # Le Data Access reçoit la valeur ET la symbologie
        self.assertEqual(post.call_args_list[1].kwargs["json"], {"valeur": "67430", "symbologie": "CODE-39"})

    @patch.object(amb.requests, "post")
    def test_aucun_code(self, post):
        post.return_value = reponse(422, {"status": "error", "error_code": "AUCUN_CODE", "message": "x"})
        r = self.envoyer()

        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.get_json()["error_code"], "AUCUN_CODE")
        self.assertEqual(r.get_json()["error"], "Aucun code détecté")
        self.assertEqual(post.call_count, 1)

    @patch.object(amb.requests, "post")
    def test_image_illisible_pour_le_decodeur(self, post):
        post.return_value = reponse(400, {"status": "error", "error_code": "IMAGE_INVALIDE", "message": "x"})
        r = self.envoyer()
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.get_json()["error_code"], "IMAGE_INVALIDE")

    @patch.object(amb.requests, "post")
    def test_valeur_invalide_non_enregistree(self, post):
        post.return_value = reponse(422, {
            "status": "error", "error_code": "VALEUR_INVALIDE", "message": "x",
            "data": "3017620422009", "type": "EAN-13", "angle_detecte": 0,
            "analyse": {"est_valide": False, "details": {"erreur": "Clé de contrôle erronée"}},
        })
        r = self.envoyer()

        self.assertEqual(r.status_code, 422)
        corps = r.get_json()
        self.assertEqual(corps["error_code"], "VALEUR_INVALIDE")
        self.assertIn("Clé de contrôle", corps["error"])
        self.assertEqual(corps["code"], "3017620422009")
        self.assertEqual(post.call_count, 1)  # Data Access jamais appelé

    @patch.object(amb.requests, "post")
    def test_decodeur_injoignable(self, post):
        post.side_effect = requests.exceptions.ConnectionError("refused")
        r = self.envoyer()
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.get_json()["error_code"], "SERVICE_INDISPONIBLE")

    @patch.object(amb.requests, "post")
    def test_decodeur_reponse_non_json(self, post):
        post.return_value = reponse(500)
        r = self.envoyer()
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.get_json()["error_code"], "SERVICE_INDISPONIBLE")

    @patch.object(amb.requests, "post")
    def test_service_donnees_injoignable(self, post):
        post.side_effect = [reponse(200, JOB_OK), requests.exceptions.Timeout("timeout")]
        r = self.envoyer()
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.get_json()["error_code"], "SERVICE_INDISPONIBLE")

    @patch.object(amb.requests, "post")
    def test_service_donnees_en_erreur(self, post):
        post.side_effect = [reponse(200, JOB_OK), reponse(503, {"status": "error"})]
        r = self.envoyer()
        self.assertEqual(r.status_code, 503)


class TestConsultation(BaseTest):
    """FP6 - Consulter le compteur d'une valeur."""

    def test_valeur_absente(self):
        r = self.client.get("/api/scan")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.get_json()["error_code"], "PARAMETRE_INVALIDE")

    def test_valeur_blanche(self):
        self.assertEqual(self.client.get("/api/scan?valeur=%20%20").status_code, 400)

    @patch.object(amb.requests, "get")
    def test_valeur_connue(self, get):
        get.return_value = reponse(200, SUIVI_DATA)
        r = self.client.get("/api/scan", query_string={"valeur": "  67430\x07 "})

        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["suivi"]["scan_count"], 5)
        # FS_6.1 : la valeur est normalisée avant la recherche
        self.assertEqual(get.call_args.kwargs["params"], {"valeur": "67430"})

    @patch.object(amb.requests, "get")
    def test_valeur_url_transmise_intacte(self, get):
        get.return_value = reponse(200, SUIVI_DATA)
        self.client.get("/api/scan", query_string={"valeur": "https://u-picardie.fr/a?b=1"})
        self.assertEqual(get.call_args.kwargs["params"], {"valeur": "https://u-picardie.fr/a?b=1"})

    @patch.object(amb.requests, "get")
    def test_valeur_inconnue(self, get):
        get.return_value = reponse(404, {"status": "error"})
        r = self.client.get("/api/scan?valeur=jamais")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.get_json()["error_code"], "VALEUR_INCONNUE")
        self.assertEqual(r.get_json()["error"], "Valeur jamais scannée")

    @patch.object(amb.requests, "get")
    def test_service_donnees_indisponible(self, get):
        get.side_effect = requests.exceptions.ConnectionError("refused")
        r = self.client.get("/api/scan?valeur=67430")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.get_json()["error_code"], "SERVICE_INDISPONIBLE")


if __name__ == "__main__":
    unittest.main()

// Tests unitaires de l'IHM : `node --test ihm/tests/` (aucune dépendance à installer)
const test = require("node:test");
const assert = require("node:assert/strict");
const lib = require("../lib.js");

test("validerFichier accepte PNG et JPEG de 5 Mo maximum", () => {
  assert.equal(lib.validerFichier({ type: "image/png", size: 1000 }), null);
  assert.equal(lib.validerFichier({ type: "image/jpeg", size: lib.TAILLE_MAX }), null);
});

test("validerFichier refuse les autres formats", () => {
  assert.match(lib.validerFichier({ type: "image/webp", size: 1000 }), /PNG ou JPEG/);
  assert.match(lib.validerFichier({ type: "application/pdf", size: 1000 }), /Image invalide/);
});

test("validerFichier refuse une image trop lourde, vide ou absente", () => {
  assert.match(lib.validerFichier({ type: "image/png", size: lib.TAILLE_MAX + 1 }), /5 Mo/);
  assert.match(lib.validerFichier({ type: "image/png", size: 0 }), /vide/);
  assert.match(lib.validerFichier(null), /aucun fichier/);
});

test("messageErreur reprend le message explicite de l'API", () => {
  assert.equal(
    lib.messageErreur(422, { error_code: "AUCUN_CODE", error: "Aucun code détecté" }),
    "Erreur : Aucun code détecté",
  );
});

test("messageErreur signale un service indisponible sans corps JSON", () => {
  assert.equal(lib.messageErreur(0, null), "Erreur : Service indisponible");
  assert.equal(lib.messageErreur(502, null), "Erreur : Service indisponible");
  assert.equal(lib.messageErreur(503, null), "Erreur : Service indisponible");
});

test("messageErreur gère une réponse inattendue", () => {
  assert.match(lib.messageErreur(500, null), /500/);
  assert.match(lib.messageErreur(413, null), /5 Mo/);
});

test("estAucunCode ne vise que l'absence de code", () => {
  assert.equal(lib.estAucunCode({ error_code: "AUCUN_CODE" }), true);
  assert.equal(lib.estAucunCode({ error_code: "VALEUR_INVALIDE" }), false);
  assert.equal(lib.estAucunCode(null), false);
});

test("formaterDate produit une date française", () => {
  assert.equal(lib.formaterDate("2026-12-10T14:05:09Z", "UTC"), "10/12/2026 à 14:05:09");
  assert.equal(lib.formaterDate(null), "date inconnue");
  assert.equal(lib.formaterDate("pas une date"), "date inconnue");
});

test("texteCompteur suit le format de FS_6.2", () => {
  const suivi = { scan_count: 3, last_scan: "2026-12-10T14:05:09Z" };
  assert.equal(lib.texteCompteur(suivi, "UTC"), "Scannée 3 fois, dernier scan le 10/12/2026 à 14:05:09");
  assert.equal(lib.texteCompteur(null), "");
});

test("lignesAnalyse décrit un EAN-13", () => {
  const lignes = lib.lignesAnalyse({
    est_valide: true,
    longueur: 13,
    details: { cle_calculee: 3, cle_fournie: 3, origine_gs1: "France / Monaco" },
  });
  assert.ok(lignes.includes("Origine GS1 : France / Monaco"));
  assert.ok(lignes.some((l) => l.startsWith("Clé de contrôle : valide")));
  assert.ok(lignes.includes("Longueur : 13 caractères"));
});

test("lignesAnalyse décrit un QR code et une anomalie", () => {
  assert.ok(lib.lignesAnalyse({ details: { type_contenu: "URL" } }).includes("Contenu : URL"));
  assert.ok(lib.lignesAnalyse({ details: { erreur: "Clé de contrôle erronée" } })
    .includes("Anomalie : Clé de contrôle erronée"));
  assert.deepEqual(lib.lignesAnalyse(null), []);
});

test("messageErreur affiche la valeur lue quand elle est invalide", () => {
  const corps = { error_code: "VALEUR_INVALIDE", error: "Valeur invalide : Clé de contrôle erronée", code: "3017620422009" };
  assert.equal(lib.messageErreur(422, corps),
    "Erreur : Valeur invalide : Clé de contrôle erronée (valeur lue : 3017620422009)");
});

test("messageLectureCamera conseille l'utilisateur après plusieurs échecs", () => {
  assert.match(lib.messageLectureCamera(0), /Lecture en cours/);
  assert.match(lib.messageLectureCamera(5), /rapprochez le code.*5 images/);
});

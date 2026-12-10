/*
 * Fonctions de présentation sans dépendance (testées avec `node --test`).
 * Chargé dans le navigateur (window.QrLib) et dans Node (module.exports).
 */
(function (racine, fabrique) {
  const lib = fabrique();
  if (typeof module === "object" && module.exports) module.exports = lib;
  else racine.QrLib = lib;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // FC3 : image exploitable = PNG ou JPEG, 5 Mo maximum
  const FORMATS_ACCEPTES = ["image/png", "image/jpeg"];
  const TAILLE_MAX = 5 * 1024 * 1024;

  /** FS_1.3 (contrôle côté navigateur) : null si l'image est acceptable, sinon le message. */
  function validerFichier(fichier) {
    if (!fichier) return "Erreur : Image invalide : aucun fichier sélectionné";
    if (!FORMATS_ACCEPTES.includes(fichier.type)) {
      return "Erreur : Image invalide : format accepté : PNG ou JPEG";
    }
    if (fichier.size > TAILLE_MAX) return "Erreur : Image invalide : taille supérieure à 5 Mo";
    if (fichier.size === 0) return "Erreur : Image invalide : fichier vide";
    return null;
  }

  /** FS_7.2 : message explicite à partir de la réponse de l'API. */
  function messageErreur(statut, corps) {
    if (corps && corps.error) return "Erreur : " + corps.error;
    if (statut === 502 || statut === 503 || statut === 504 || statut === 0) {
      return "Erreur : Service indisponible";
    }
    if (statut === 413) return "Erreur : Image invalide : taille supérieure à 5 Mo";
    return "Erreur : réponse inattendue du serveur (" + statut + ")";
  }

  /** En mode caméra, une image sans code n'est pas une erreur : on continue à lire. */
  function estAucunCode(corps) {
    return !!corps && corps.error_code === "AUCUN_CODE";
  }

  /** Date ISO -> "10/12/2026 à 15:04:05" (heure locale, ou fuseau imposé pour les tests). */
  function formaterDate(iso, fuseau) {
    if (!iso) return "date inconnue";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "date inconnue";
    const options = fuseau ? { timeZone: fuseau } : {};
    return d.toLocaleDateString("fr-FR", options) + " à " + d.toLocaleTimeString("fr-FR", options);
  }

  /** FS_6.2 : "Scannée N fois, dernier scan le ..." */
  function texteCompteur(suivi, fuseau) {
    if (!suivi || typeof suivi.scan_count !== "number") return "";
    return "Scannée " + suivi.scan_count + " fois, dernier scan le " + formaterDate(suivi.last_scan, fuseau);
  }

  /** FS_5.1 : lignes lisibles de l'analyse renvoyée par le Data Process. */
  function lignesAnalyse(analyse) {
    if (!analyse) return [];
    const d = analyse.details || {};
    const lignes = [];
    if (d.type_contenu) lignes.push("Contenu : " + d.type_contenu);
    if (d.origine_gs1) lignes.push("Origine GS1 : " + d.origine_gs1);
    if (d.type_usage) lignes.push("Usage : " + d.type_usage);
    if (d.cle_calculee !== undefined) {
      lignes.push("Clé de contrôle : " + (analyse.est_valide ? "valide ✓" : "invalide ✗") +
        " (calculée " + d.cle_calculee + ", lue " + d.cle_fournie + ")");
    }
    if (d.alphanumerique !== undefined) {
      lignes.push("Contenu alphanumérique : " + (d.alphanumerique ? "oui" : "non"));
    }
    if (typeof analyse.longueur === "number") lignes.push("Longueur : " + analyse.longueur + " caractères");
    if (d.erreur) lignes.push("Anomalie : " + d.erreur);
    return lignes;
  }

  return {
    FORMATS_ACCEPTES,
    TAILLE_MAX,
    validerFichier,
    messageErreur,
    estAucunCode,
    formaterDate,
    texteCompteur,
    lignesAnalyse,
  };
});

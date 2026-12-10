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
    if (corps && corps.error) {
      // Valeur lue mais invalide : on la montre pour que l'utilisateur sache ce qui a été lu
      const lue = corps.error_code === "VALEUR_INVALIDE" && corps.code ? " (valeur lue : " + corps.code + ")" : "";
      return "Erreur : " + corps.error + lue;
    }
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

  /** Mode caméra : message d'attente, avec un conseil après plusieurs images sans code. */
  function messageLectureCamera(tentatives) {
    if (tentatives < 4) return "Lecture en cours : présentez un code devant la caméra…";
    return "Aucun code détecté pour l'instant : rapprochez le code, gardez-le net et bien éclairé, " +
      "sans reflet (" + tentatives + " images analysées)…";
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
      lignes.push("Clé de contrôle : " + (analyse.est_valide ? "valide" : "invalide") +
        " (calculée " + d.cle_calculee + ", lue " + d.cle_fournie + ")");
    }
    if (d.alphanumerique !== undefined) {
      lignes.push("Contenu alphanumérique : " + (d.alphanumerique ? "oui" : "non"));
    }
    if (typeof analyse.longueur === "number") lignes.push("Longueur : " + analyse.longueur + " caractères");
    if (d.erreur) lignes.push("Anomalie : " + d.erreur);
    return lignes;
  }

  // Que faire après chaque anomalie (FS_7.2) : le titre vient de l'API, le conseil de l'IHM
  const CONSEILS = {
    IMAGE_INVALIDE: "Choisissez une photo PNG ou JPEG de 5 Mo maximum.",
    AUCUN_CODE: "Cadrez le code en entier, net et sans reflet, puis réessayez.",
    VALEUR_INVALIDE: "Le code est peut-être abîmé ou mal imprimé. Rescannez-le de plus près.",
    VALEUR_INCONNUE: "Cette valeur n'a encore jamais été scannée. Vérifiez qu'elle est saisie exactement.",
    PARAMETRE_INVALIDE: "Saisissez le texte du QR code ou le numéro du code-barres.",
    SERVICE_INDISPONIBLE: "Rien n'a été enregistré. Réessayez dans quelques instants.",
  };

  /** Anomalie prête à afficher : { titre, conseil, valeurLue }. */
  function detailErreur(statut, corps) {
    const message = messageErreur(statut, corps).replace(/^Erreur : /, "").replace(/ \(valeur lue : .*\)$/, "");
    let code = corps && corps.error_code;
    if (!code && (statut === 0 || statut >= 502)) code = "SERVICE_INDISPONIBLE";
    if (!code && statut === 413) code = "IMAGE_INVALIDE";
    return {
      titre: message,
      conseil: CONSEILS[code] || "Réessayez. Si le problème continue, rechargez la page.",
      valeurLue: corps && corps.error_code === "VALEUR_INVALIDE" ? corps.code || null : null,
    };
  }

  /** Vrai si la valeur est un lien web que l'on peut proposer d'ouvrir (http ou https uniquement). */
  function estLienWeb(valeur) {
    if (typeof valeur !== "string" || !/^https?:\/\//i.test(valeur)) return false;
    try {
      const url = new URL(valeur);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch (e) {
      return false;
    }
  }

  /** Heure courte "14:05" (heure locale, ou fuseau imposé pour les tests). */
  function formaterHeure(iso, fuseau) {
    const d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return "";
    const options = { hour: "2-digit", minute: "2-digit" };
    if (fuseau) options.timeZone = fuseau;
    return d.toLocaleTimeString("fr-FR", options);
  }

  /** Historique de la session : le scan le plus récent en tête, une ligne par valeur. */
  function ajouterHistorique(liste, resultat, max) {
    const limite = max || 8;
    if (!resultat || !resultat.code) return liste || [];
    const suivi = resultat.suivi || {};
    const entree = {
      valeur: resultat.code,
      type: resultat.type || "Code",
      scan_count: suivi.scan_count,
      last_scan: suivi.last_scan,
    };
    const autres = (liste || []).filter((e) => e.valeur !== entree.valeur);
    return [entree].concat(autres).slice(0, limite);
  }

  /**
   * Taille d'affichage de la valeur lue : un numéro court (EAN, code interne) est
   * affiché en grand ; une URL ou un texte long passe en taille de lecture courante.
   */
  function tailleValeur(valeur) {
    const texte = String(valeur || "");
    if (texte.length > 60) return "longue";
    if (texte.length > 20 || /^[a-z][a-z0-9+.-]*:/i.test(texte)) return "moyenne";
    return "courte";
  }

  return {
    CONSEILS,
    tailleValeur,
    detailErreur,
    estLienWeb,
    formaterHeure,
    ajouterHistorique,
    FORMATS_ACCEPTES,
    TAILLE_MAX,
    validerFichier,
    messageErreur,
    estAucunCode,
    messageLectureCamera,
    formaterDate,
    texteCompteur,
    lignesAnalyse,
  };
});

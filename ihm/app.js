/*
 * IHM web (React 18, sans étape de compilation).
 * L'IHM ne parle qu'à l'API exposée par le reverse proxy (/api/...) : jamais à la base.
 *
 *   Viseur (gauche)   : FS_1.2 caméra (une image toutes les 1,5 s) ou FS_1.1 image
 *                       (bouton, glisser-déposer ou coller avec Ctrl+V)
 *   Dernier scan      : FS_5.2 étiquette du résultat, ou FS_7.2 anomalie expliquée
 *   Rechercher        : FP6 consultation du compteur d'une valeur
 *   Scans de la session : rappel des dernières valeurs lues, cliquables
 */
(function () {
  "use strict";
  const h = React.createElement;
  const {
    validerFichier, estAucunCode, lignesAnalyse, formaterDate, formaterHeure,
    messageLectureCamera, detailErreur, estLienWeb, ajouterHistorique,
  } = window.QrLib;
  const INTERVALLE_CAMERA_MS = 1500;

  // ---------------------------------------------------------------- Icônes
  const TRACES = {
    camera: "M4 8h3l2-3h6l2 3h3v11H4z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    image: "M4 5h16v14H4z M4 16l5-5 4 4 2-2 5 5 M15 9.5a1.5 1.5 0 1 0 0-.01",
    copier: "M9 9h11v11H9z M5 15H4V4h11v1",
    lien: "M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6",
    rejouer: "M4 12a8 8 0 1 0 2.3-5.6 M4 4v5h5",
    stop: "M7 7h10v10H7z",
  };
  function Icone({ nom }) {
    return h("svg", {
      viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8,
      strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false",
    }, h("path", { d: TRACES[nom] }));
  }

  async function appelerApi(url, options) {
    let reponse;
    try {
      reponse = await fetch(url, options);
    } catch (e) {
      return { ok: false, statut: 0, corps: null };
    }
    let corps = null;
    try { corps = await reponse.json(); } catch (e) { /* réponse non JSON */ }
    return { ok: reponse.ok, statut: reponse.status, corps };
  }

  // ---------------------------------------------------------------- Résultat
  function Compteur({ suivi }) {
    if (!suivi || typeof suivi.scan_count !== "number") return null;
    const n = suivi.scan_count;
    return h("div", { className: "compteur" },
      h("b", null, n),
      h("span", null, (n > 1 ? "scans" : "scan") + ", dernier le " + formaterDate(suivi.last_scan))
    );
  }

  function Etiquette({ resultat, onRescanner }) {
    const [copie, setCopie] = React.useState(false);
    const suivi = resultat.suivi || {};
    const valeur = resultat.code;
    const analyse = resultat.analyse || {};

    const copier = async () => {
      try {
        await navigator.clipboard.writeText(valeur);
        setCopie(true);
        setTimeout(() => setCopie(false), 2000);
      } catch (e) { /* presse-papiers refusé : la valeur reste sélectionnable */ }
    };

    return h("article", { className: "etiquette nouvelle", "aria-labelledby": "valeur-lue" },
      h("div", { className: "etiquette-haut" },
        h("span", { className: "symbologie" }, resultat.type || "Code"),
        h("span", { className: "horodatage" }, "Lu à " + formaterHeure(suivi.last_scan))
      ),
      h("p", { id: "valeur-lue", className: "valeur" + (valeur.length > 60 ? " longue" : "") }, valeur),
      h(Compteur, { suivi }),
      h("dl", { className: "details" },
        typeof resultat.angle_detecte === "number" && [
          h("dt", { key: "a" }, "Angle"), h("dd", { key: "b" }, resultat.angle_detecte + "°"),
        ],
        lignesAnalyse(analyse).filter((l) => !l.startsWith("Longueur")).map((ligne) => {
          const [terme, ...reste] = ligne.split(" : ");
          const texte = reste.join(" : ");
          const classe = terme === "Clé de contrôle" ? (analyse.est_valide ? "ok" : "ko") : null;
          return [h("dt", { key: terme + "t" }, terme), h("dd", { key: terme + "d", className: classe }, texte)];
        })
      ),
      h("div", { className: "actions" },
        h("button", { type: "button", className: "bouton petit", onClick: copier },
          h(Icone, { nom: "copier" }), copie ? "Valeur copiée" : "Copier la valeur"),
        estLienWeb(valeur) && h("a", {
          className: "bouton petit", href: valeur, target: "_blank", rel: "noopener noreferrer",
        }, h(Icone, { nom: "lien" }), "Ouvrir le lien"),
        onRescanner && h("button", { type: "button", className: "bouton petit principal", onClick: onRescanner },
          h(Icone, { nom: "rejouer" }), "Scanner un autre code")
      )
    );
  }

  function Anomalie({ erreur }) {
    return h("div", { className: "anomalie", role: "alert" },
      h("strong", null, erreur.titre),
      erreur.valeurLue && h("p", null, "Valeur lue : ", h("span", { className: "lue" }, erreur.valeurLue)),
      h("p", null, erreur.conseil)
    );
  }

  // ---------------------------------------------------------------- Application
  function App() {
    const [source, setSource] = React.useState("camera");
    const [camera, setCamera] = React.useState(false);
    const [etat, setEtat] = React.useState("");
    const [analyseEnCours, setAnalyseEnCours] = React.useState(false);
    const [apercu, setApercu] = React.useState(null);
    const [depot, setDepot] = React.useState(false);

    const [resultat, setResultat] = React.useState(null);
    const [numeroResultat, setNumeroResultat] = React.useState(0);
    const [erreur, setErreur] = React.useState(null);
    const [historique, setHistorique] = React.useState([]);

    const [recherche, setRecherche] = React.useState("");
    const [suiviTrouve, setSuiviTrouve] = React.useState(null);
    const [erreurRecherche, setErreurRecherche] = React.useState(null);
    const [rechercheEnCours, setRechercheEnCours] = React.useState(false);

    const videoRef = React.useRef(null);
    const fluxRef = React.useRef(null);
    const enCoursRef = React.useRef(false);
    const tentativesRef = React.useRef(0);
    const canvasRef = React.useRef(document.createElement("canvas"));
    const fichierRef = React.useRef(null);
    const champRef = React.useRef(null);

    const arreterCamera = React.useCallback(() => {
      if (fluxRef.current) fluxRef.current.getTracks().forEach((t) => t.stop());
      fluxRef.current = null;
      setCamera(false);
    }, []);

    const afficherResultat = React.useCallback((corps) => {
      setErreur(null);
      setResultat(corps);
      setNumeroResultat((n) => n + 1);
      setHistorique((liste) => ajouterHistorique(liste, corps));
      if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(60);
      // Sur mobile la colonne de résultat est sous le viseur : on l'amène à l'écran
      requestAnimationFrame(() => {
        const zone = document.getElementById("titre-dernier");
        if (zone && zone.getBoundingClientRect().top > window.innerHeight * 0.6) {
          zone.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        }
      });
    }, []);

    // Envoi d'une image à l'Ambassadeur ; en mode caméra, "aucun code" n'est pas une erreur
    const envoyerImage = React.useCallback(async (image, depuisCamera) => {
      const donnees = new FormData();
      donnees.append("file", image, image.type === "image/png" ? "scan.png" : "scan.jpg");
      const r = await appelerApi("/api/scan", { method: "POST", body: donnees });
      if (r.ok && r.corps && r.corps.status === "success") {
        setEtat("");
        afficherResultat(r.corps);
        if (depuisCamera) arreterCamera();
        return;
      }
      if (depuisCamera && estAucunCode(r.corps)) {
        tentativesRef.current += 1;
        setEtat(messageLectureCamera(tentativesRef.current));
        return;
      }
      setEtat("");
      setErreur(detailErreur(r.statut, r.corps));
    }, [afficherResultat, arreterCamera]);

    const capturerImage = React.useCallback(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || enCoursRef.current) return;
      const canvas = canvasRef.current;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      enCoursRef.current = true;
      canvas.toBlob(async (blob) => {
        try { if (blob) await envoyerImage(blob, true); } finally { enCoursRef.current = false; }
      }, "image/jpeg", 0.9);
    }, [envoyerImage]);

    React.useEffect(() => {
      if (!camera) return undefined;
      const minuterie = setInterval(capturerImage, INTERVALLE_CAMERA_MS);
      return () => clearInterval(minuterie);
    }, [camera, capturerImage]);

    React.useEffect(() => arreterCamera, [arreterCamera]);
    React.useEffect(() => () => { if (apercu) URL.revokeObjectURL(apercu); }, [apercu]);

    const demarrerCamera = async () => {
      arreterCamera();
      setErreur(null);
      setApercu(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErreur({
          titre: "Caméra non disponible dans ce navigateur",
          conseil: "Ouvrez l'application à l'adresse http://localhost:8080, ou utilisez une image.",
        });
        return;
      }
      try {
        // Résolution HD demandée : en 640x480 (défaut de nombreuses webcams) un petit code est illisible
        const flux = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        fluxRef.current = flux;
        if (videoRef.current) { videoRef.current.srcObject = flux; await videoRef.current.play(); }
        tentativesRef.current = 0;
        setCamera(true);
        setEtat(messageLectureCamera(0));
      } catch (e) {
        setErreur({
          titre: "Accès à la caméra refusé",
          conseil: "Autorisez la caméra dans la barre d'adresse du navigateur, puis cliquez à nouveau sur « Activer la caméra ».",
        });
      }
    };

    const lireFichier = async (fichier) => {
      arreterCamera();
      setSource("image");
      setErreur(null);
      const invalide = validerFichier(fichier);
      if (invalide) { setErreur(detailErreur(415, { error_code: "IMAGE_INVALIDE", error: invalide.replace(/^Erreur : /, "") })); return; }
      setApercu(URL.createObjectURL(fichier));
      setAnalyseEnCours(true);
      setEtat("Analyse de l'image…");
      try { await envoyerImage(fichier, false); } finally { setAnalyseEnCours(false); }
    };

    // Coller une image (Ctrl+V) depuis n'importe où dans la page
    React.useEffect(() => {
      const coller = (e) => {
        const element = Array.from((e.clipboardData && e.clipboardData.items) || []).find((i) => i.kind === "file");
        if (element) { e.preventDefault(); lireFichier(element.getAsFile()); }
      };
      document.addEventListener("paste", coller);
      return () => document.removeEventListener("paste", coller);
    });

    const choisirSource = (s) => {
      setSource(s);
      setEtat("");
      if (s !== "camera") arreterCamera();
    };

    const consulter = async (valeurDemandee) => {
      const valeur = (valeurDemandee !== undefined ? valeurDemandee : recherche).trim();
      setSuiviTrouve(null);
      setErreurRecherche(null);
      if (!valeur) { setErreurRecherche(detailErreur(400, { error_code: "PARAMETRE_INVALIDE", error: "Aucune valeur saisie" })); return; }
      setRechercheEnCours(true);
      const r = await appelerApi("/api/scan?valeur=" + encodeURIComponent(valeur));
      setRechercheEnCours(false);
      if (r.ok && r.corps && r.corps.suivi) setSuiviTrouve(r.corps.suivi);
      else setErreurRecherche(detailErreur(r.statut, r.corps));
    };

    const rappeler = (valeur) => {
      setRecherche(valeur);
      consulter(valeur);
      if (champRef.current) champRef.current.focus();
    };

    // ------------------------------------------------------------ Viseur
    let contenuViseur;
    if (source === "image" && apercu) {
      contenuViseur = h("img", { className: "apercu", src: apercu, alt: "Image envoyée pour la lecture" });
    } else if (source === "camera" && !camera) {
      contenuViseur = h("div", { className: "viseur-vide" },
        h(Icone, { nom: "camera" }),
        h("strong", null, "Caméra éteinte"),
        h("p", null, "Activez-la, puis placez le code dans le cadre. La lecture est automatique."));
    } else if (source === "image") {
      contenuViseur = h("div", { className: "viseur-vide" },
        h(Icone, { nom: "image" }),
        h("strong", null, "Aucune image"),
        h("p", null, "Choisissez une photo PNG ou JPEG, glissez-la ici, ou collez-la avec Ctrl+V."));
    }

    const viseur = h("div", {
      className: "viseur" + (depot ? " depot" : ""),
      onDragOver: (e) => { e.preventDefault(); setDepot(true); },
      onDragLeave: () => setDepot(false),
      onDrop: (e) => { e.preventDefault(); setDepot(false); lireFichier(e.dataTransfer.files[0]); },
    },
      h("video", {
        ref: videoRef, muted: true, playsInline: true, autoPlay: true,
        hidden: !(source === "camera" && camera), "aria-label": "Image de la caméra",
      }),
      contenuViseur,
      (camera || analyseEnCours) && h("div", { className: "cadre", "aria-hidden": "true" },
        h("i"), h("i"), h("i"), h("i")),
      (camera || analyseEnCours) && h("div", { className: "laser", "aria-hidden": "true" })
    );

    const commandes = source === "camera"
      ? (camera
        ? h("button", { type: "button", className: "bouton", onClick: arreterCamera }, h(Icone, { nom: "stop" }), "Arrêter la caméra")
        : h("button", { type: "button", className: "bouton principal", onClick: demarrerCamera }, h(Icone, { nom: "camera" }), "Activer la caméra"))
      : h("button", { type: "button", className: "bouton principal", onClick: () => fichierRef.current.click() },
        h(Icone, { nom: "image" }), apercu ? "Choisir une autre image" : "Choisir une image");

    // ------------------------------------------------------------ Rendu
    return h("div", { className: "page" },
      h("header", { className: "entete" },
        h("h1", null, "Lecteur de codes"),
        h("p", null, "Scannez un QR code ou un code-barres pour lire sa valeur et savoir combien de fois il a déjà été scanné.")
      ),
      h("main", { className: "disposition" },
        h("section", { "aria-label": "Lecture" },
          h("div", { className: "source", role: "group", "aria-label": "Source de l'image" },
            h("button", { type: "button", "aria-pressed": source === "camera", onClick: () => choisirSource("camera") },
              h(Icone, { nom: "camera" }), "Caméra"),
            h("button", { type: "button", "aria-pressed": source === "image", onClick: () => choisirSource("image") },
              h(Icone, { nom: "image" }), "Image")
          ),
          viseur,
          h("div", { className: "commandes" },
            commandes,
            h("p", { className: "etat", role: "status", "aria-live": "polite" }, etat)
          ),
          h("input", {
            ref: fichierRef, type: "file", accept: "image/png,image/jpeg", className: "sr-only", tabIndex: -1,
            "aria-hidden": "true", onChange: (e) => { lireFichier(e.target.files[0]); e.target.value = ""; },
          })
        ),

        h("div", { className: "colonne" },
          h("section", { "aria-labelledby": "titre-dernier", "aria-live": "polite" },
            h("h2", { id: "titre-dernier" }, "Dernier scan"),
            erreur ? h(Anomalie, { erreur })
              : resultat ? h(Etiquette, {
                key: numeroResultat, resultat,
                onRescanner: source === "camera" && !camera ? demarrerCamera : null,
              })
                : h("p", { className: "vide" }, "Le résultat de la lecture s'affichera ici : valeur, type de code et nombre de scans.")
          ),

          h("section", { className: "recherche", "aria-labelledby": "titre-recherche" },
            h("h2", { id: "titre-recherche" }, "Rechercher une valeur"),
            h("form", { onSubmit: (e) => { e.preventDefault(); consulter(); } },
              h("label", { htmlFor: "valeur" }, "Texte du QR code ou numéro du code-barres"),
              h("div", { className: "champ" },
                h("input", {
                  id: "valeur", ref: champRef, type: "text", value: recherche, autoComplete: "off", spellCheck: false,
                  placeholder: "3017620422003", onChange: (e) => setRecherche(e.target.value),
                }),
                h("button", { type: "submit", className: "bouton principal", disabled: rechercheEnCours },
                  rechercheEnCours ? "Recherche…" : "Rechercher")
              )
            ),
            h("div", { className: "reponse", "aria-live": "polite" },
              erreurRecherche && h(Anomalie, { erreur: erreurRecherche }),
              suiviTrouve && h("div", null,
                h(Compteur, { suivi: suiviTrouve }),
                h("p", null, (suiviTrouve.symbologie || "Code") + ". Premier scan le " + formaterDate(suiviTrouve.first_scan) + ".")
              )
            )
          ),

          historique.length > 0 && h("section", { className: "historique", "aria-labelledby": "titre-historique" },
            h("h2", { id: "titre-historique" }, "Scans de cette session"),
            h("ol", null, historique.map((e) =>
              h("li", { key: e.valeur },
                h("button", {
                  type: "button", onClick: () => rappeler(e.valeur),
                  "aria-label": e.valeur + ", " + e.type + ", " + e.scan_count + " scans. Afficher le compteur",
                },
                  h("span", { className: "v" }, e.valeur),
                  h("span", { className: "n" }, "×" + e.scan_count),
                  h("span", { className: "m" }, e.type + ", lu à " + formaterHeure(e.last_scan))
                )
              )
            ))
          )
        )
      )
    );
  }

  ReactDOM.createRoot(document.getElementById("root")).render(h(App));
})();

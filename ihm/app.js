/*
 * IHM web (React 18, sans étape de compilation).
 * L'IHM ne parle qu'à l'API exposée par le reverse proxy (/api/...) : jamais à la base.
 *
 *   Onglet Caméra   : FS_1.2 capture d'une image toutes les 1,5 s jusqu'à lecture d'un code
 *   Onglet Fichier  : FS_1.1 sélection (ou glisser-déposer) d'une image PNG / JPEG
 *   Onglet Compteur : FP6 consultation du compteur et de la date d'une valeur
 */
(function () {
  "use strict";
  const h = React.createElement;
  const {
    validerFichier, messageErreur, estAucunCode, texteCompteur, lignesAnalyse, formaterDate, messageLectureCamera,
  } = window.QrLib;
  const INTERVALLE_CAMERA_MS = 1500;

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

  // FS_5.2 : affichage du résultat
  function Resultat({ resultat }) {
    const suivi = resultat.suivi || {};
    return h("div", { className: "result", "aria-live": "polite" },
      h("div", { className: "result-head" },
        h("span", null, "✅ " + (resultat.type || "Code") + " détecté"),
        typeof suivi.scan_count === "number" &&
          h("span", { className: "small-button" }, "Scans : " + suivi.scan_count)
      ),
      h("div", { className: "result-label" }, "Valeur lue"),
      h("div", { className: "result-code" }, resultat.code),
      h("ul", { className: "result-list" },
        typeof resultat.angle_detecte === "number" &&
          h("li", null, "Angle de lecture : " + resultat.angle_detecte + "°"),
        suivi.last_scan && h("li", null, "Dernier scan : " + formaterDate(suivi.last_scan)),
        lignesAnalyse(resultat.analyse).map((l) => h("li", { key: l }, l))
      )
    );
  }

  function Message({ texte }) {
    if (!texte) return null;
    const erreur = texte.startsWith("Erreur");
    return h("p", { className: "message" + (erreur ? " error" : ""), role: erreur ? "alert" : "status" }, texte);
  }

  function App() {
    const [mode, setMode] = React.useState("camera");
    const [resultat, setResultat] = React.useState(null);
    const [message, setMessage] = React.useState("");
    const [camera, setCamera] = React.useState(false);
    const [glisse, setGlisse] = React.useState(false);
    const [valeurConsultee, setValeurConsultee] = React.useState("");
    const [suiviConsulte, setSuiviConsulte] = React.useState(null);

    const videoRef = React.useRef(null);
    const fluxRef = React.useRef(null);
    const enCoursRef = React.useRef(false);
    const tentativesRef = React.useRef(0);
    const canvasRef = React.useRef(document.createElement("canvas"));

    const reinitialiser = () => { setResultat(null); setMessage(""); };

    const arreterCamera = React.useCallback(() => {
      if (fluxRef.current) fluxRef.current.getTracks().forEach((t) => t.stop());
      fluxRef.current = null;
      setCamera(false);
    }, []);

    // Envoi d'une image à l'Ambassadeur ; en mode caméra, "aucun code" est silencieux
    const envoyerImage = React.useCallback(async (image, depuisCamera) => {
      const donnees = new FormData();
      donnees.append("file", image, image.type === "image/png" ? "scan.png" : "scan.jpg");
      const r = await appelerApi("/api/scan", { method: "POST", body: donnees });
      if (r.ok && r.corps && r.corps.status === "success") {
        setMessage("");
        setResultat(r.corps);
        setValeurConsultee(r.corps.code);
        if (depuisCamera) arreterCamera();
        return;
      }
      if (depuisCamera && estAucunCode(r.corps)) {
        tentativesRef.current += 1;
        setMessage(messageLectureCamera(tentativesRef.current));
        return;
      }
      setResultat(null);
      setMessage(messageErreur(r.statut, r.corps));
    }, [arreterCamera]);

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

    const demarrerCamera = async () => {
      arreterCamera();
      reinitialiser();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMessage("Erreur : caméra non disponible dans ce navigateur (HTTPS ou localhost requis)");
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
        setMessage(messageLectureCamera(0));
      } catch (e) {
        setMessage("Erreur : accès à la caméra refusé ou impossible");
      }
    };

    const lireFichier = async (fichier) => {
      arreterCamera();
      reinitialiser();
      const invalide = validerFichier(fichier);
      if (invalide) { setMessage(invalide); return; }
      setMessage("Analyse en cours…");
      await envoyerImage(fichier, false);
    };

    const consulter = async (evt) => {
      evt.preventDefault();
      setSuiviConsulte(null);
      const valeur = valeurConsultee.trim();
      if (!valeur) { setMessage("Erreur : saisissez une valeur à consulter"); return; }
      setMessage("Recherche en cours…");
      const r = await appelerApi("/api/scan?valeur=" + encodeURIComponent(valeur));
      if (r.ok && r.corps && r.corps.suivi) {
        setMessage("");
        setSuiviConsulte(r.corps.suivi);
      } else {
        setMessage(messageErreur(r.statut, r.corps));
      }
    };

    const changerMode = (m) => {
      setMode(m);
      setMessage("");
      setSuiviConsulte(null);
      if (m !== "camera") arreterCamera();
    };

    const onglet = (id, libelle) => h("button", {
      type: "button", role: "tab", className: "tab", "aria-selected": mode === id, onClick: () => changerMode(id),
    }, libelle);

    const vueCamera = h("div", null,
      h("div", { className: "camera-box" },
        h("video", { ref: videoRef, muted: true, playsInline: true, autoPlay: true, className: camera ? "" : "hidden" }),
        !camera && h("div", { className: "placeholder" }, "Cliquez sur le bouton ci-dessous pour activer la caméra"),
        camera && h("div", { className: "scan-frame" })
      ),
      h("div", { className: "controls" },
        camera
          ? h("button", { type: "button", onClick: arreterCamera, className: "button" }, "Arrêter la caméra")
          : h("button", { type: "button", onClick: demarrerCamera, className: "button primary" }, "Activer la caméra")
      )
    );

    const vueFichier = h("label", {
      className: "upload" + (glisse ? " dragging" : ""),
      onDragOver: (e) => { e.preventDefault(); setGlisse(true); },
      onDragLeave: () => setGlisse(false),
      onDrop: (e) => { e.preventDefault(); setGlisse(false); lireFichier(e.dataTransfer.files[0]); },
    },
      h("div", null,
        h("div", { className: "upload-icon" }, "⬆"),
        h("h2", null, "Déposer ou choisir une image"),
        h("p", { className: "muted" }, "PNG ou JPEG, 5 Mo maximum (codes inclinés acceptés)"),
        h("input", {
          type: "file", accept: "image/png,image/jpeg", className: "button file-input",
          onChange: (e) => { lireFichier(e.target.files[0]); e.target.value = ""; },
        })
      )
    );

    const vueCompteur = h("form", { className: "consult", onSubmit: consulter },
      h("label", { htmlFor: "valeur" }, "Valeur à consulter (texte du QR code ou numéro du code-barres)"),
      h("div", { className: "controls" },
        h("input", {
          id: "valeur", type: "text", className: "text-input", value: valeurConsultee,
          placeholder: "ex. 3017620422003", onChange: (e) => setValeurConsultee(e.target.value),
        }),
        h("button", { type: "submit", className: "button primary" }, "Consulter")
      ),
      suiviConsulte && h("div", { className: "result", "aria-live": "polite" },
        h("div", { className: "result-head" }, h("span", null, "📊 " + (suiviConsulte.symbologie || "Code"))),
        h("div", { className: "result-value" }, h("strong", null, "Valeur : "), suiviConsulte.valeur),
        h("p", { className: "result-text" }, texteCompteur(suiviConsulte)),
        h("p", { className: "muted" }, "Premier scan le " + formaterDate(suiviConsulte.first_scan))
      )
    );

    return h("main", { className: "shell" },
      h("section", { className: "app" },
        h("div", { className: "eyebrow" }, "Lecture QR / codes-barres"),
        h("h1", null, "Lecteur QR Code & Code-barres"),
        h("p", { className: "intro" },
          "Lisez un QR code ou un code-barres depuis la caméra ou une image, puis consultez le nombre de fois qu'une valeur a été scannée."),
        h("div", { className: "panel" },
          h("div", { className: "tabs", role: "tablist" },
            onglet("camera", "📷 Caméra"),
            onglet("image", "📁 Fichier image"),
            onglet("compteur", "🔢 Consulter un compteur")
          ),
          h("div", { className: "content" },
            mode === "camera" ? vueCamera : mode === "image" ? vueFichier : vueCompteur,
            h(Message, { texte: message }),
            mode !== "compteur" && resultat && h(Resultat, { resultat })
          )
        )
      )
    );
  }

  ReactDOM.createRoot(document.getElementById("root")).render(h(App));
})();

/* Calendrier du gérant de La Grotte Napoléon.
   Les données vivent dans le calendrier WooCommerce Bookings du site de la Grotte (lagrottenapoleon.fr), le même que lit la page Réserver :
   bloquer des places ici, c'est y créer une réservation sans commande ; le site public voit donc tout de suite les places en moins.
   Connexion : un « mot de passe d'application » WordPress, créé par le gérant sur le site de la Grotte et gardé seulement sur son appareil
   (localStorage). Rien de secret dans ce fichier. « Voir un exemple » fait tourner la même page sur un faux calendrier, sans rien envoyer. */
(() => {
  "use strict";
  const GROTTE = "https://lagrottenapoleon.fr", API = GROTTE + "/wp-json/wc-bookings/v1";
  const FORMULES = {
    complete: { id: 13049, personne: 13055, nom: "Formule complète", court: "Complète" },
    decouverte: { id: 17438, personne: 17446, nom: "Formule découverte", court: "Découverte" }
  };
  const CLES = ["complete", "decouverte"], PAR_ID = { 13049: "complete", 17438: "decouverte" };
  const ORIGINES = ["GetYourGuide", "Booking", "Viator", "Tripadvisor", "Téléphone", "Sur place", "Groupe, privatisation", "Autre"];
  const COMPTENT = ["unpaid", "pending-confirmation", "confirmed", "paid", "complete"];
  const CLE = "grotte-gestion", CLE_NOTES = "grotte-gestion-notes";
  const app = document.getElementById("app");

  /* ---------- petits outils ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const date = j => new Date(j + "T00:00");
  const plus = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const auj = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const heure = m => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
  const jourLong = j => date(j).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const jourMoyen = j => date(j).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "long" });
  const moisLong = m => date(m + "-01").toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const moisCourt = m => date(m + "-01").toLocaleDateString("fr-FR", { month: "short", year: "2-digit" });
  const places = n => n === 1 ? "1 place" : `${n} places`;
  /* le calendrier de la Grotte compte ses heures « à l'heure d'Ajaccio » : 12 h 00 s'écrit comme 12 h 00 en temps universel */
  const horodatage = (j, m) => { const [a, mo, d] = j.split("-").map(Number); return Date.UTC(a, mo - 1, d, 0, m) / 1000; };
  const lisHorodatage = s => { const d = new Date(Number(s) * 1000); return { j: d.toISOString().slice(0, 10), m: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
  const range = (cle, def) => { try { return JSON.parse(localStorage.getItem(cle)) ?? def; } catch (e) { return def; } };
  const garde = (cle, v) => { try { v == null ? localStorage.removeItem(cle) : localStorage.setItem(cle, JSON.stringify(v)); } catch (e) {} };

  /* ---------- l'état de la page ---------- */
  let acces = range(CLE, null);          // { u, p } : identifiant et mot de passe d'application, sur cet appareil seulement
  let demo = false;                       // « Voir un exemple »
  let dispo = null;                       // { "2027-04-15": { 720: { complete: { libres, prises }, decouverte: {…} } } }
  let resas = null;                       // les réservations à venir (privé) ; null tant que ça charge
  let notes = range(CLE_NOTES, {});       // { idRéservation: { origine, ref } } : d'où vient chaque blocage, gardé sur cet appareil
  let erreur = "", message = null, occupe = "";
  const etat = { mois: null, jour: null, heure: null, origine: ORIGINES[0], nb: 2, tout: false, ref: "" };

  /* ---------- les appels au site de la Grotte ---------- */
  async function appel(methode, chemin, corps, prive) {
    if (demo) return faux(methode, chemin, corps);
    const o = { method: methode, credentials: "omit", cache: "no-store", headers: {} };
    if (prive) o.headers.Authorization = "Basic " + btoa(unescape(encodeURIComponent(acces.u + ":" + acces.p)));
    if (corps) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(corps); }
    let r;
    try { r = await fetch(API + chemin, o); } catch (e) { throw Object.assign(new Error("Le site de la Grotte ne répond pas. Vérifiez la connexion à Internet, puis réessayez."), { reseau: true }); }
    let d = null; try { d = await r.json(); } catch (e) {}
    if (!r.ok) throw Object.assign(new Error(d && d.message ? String(d.message).replace(/<[^>]+>/g, "") : "Le site de la Grotte a répondu par une erreur (" + r.status + ")."), { status: r.status });
    return d;
  }
  const lisCreneaux = recu => {
    const d = {};
    for (const r of (recu && recu.records) || []) {
      const k = PAR_ID[r.product_id], [j, hm] = String(r.date).split("T"); if (!k || !hm || hm.startsWith("00:00")) continue;
      const [hh, mm] = hm.split(":").map(Number);
      ((d[j] = d[j] || {})[hh * 60 + mm] = d[j][hh * 60 + mm] || {})[k] = { libres: Math.max(0, r.available | 0), prises: r.booked | 0 };
    }
    return d;
  };
  const creneaux = (de, a) => appel("GET", `/products/slots?product_ids=${FORMULES.complete.id},${FORMULES.decouverte.id}&min_date=${de}&max_date=${a}&limit=4000&_=${Date.now()}`).then(lisCreneaux);
  /* relit un seul jour, pour vérifier un blocage ou un retrait */
  async function relisJour(j) {
    const d = await creneaux(j, iso(plus(date(j), 1)));
    if (d[j]) dispo[j] = d[j]; else delete dispo[j];
    return dispo[j] || {};
  }
  const lisResa = b => {
    const t = lisHorodatage(b.start), pc = b.person_counts && typeof b.person_counts === "object" ? Object.values(b.person_counts) : [];
    return { id: b.id, f: PAR_ID[b.product_id], j: t.j, m: t.m, nb: pc.reduce((s, n) => s + (Number(n) || 0), 0) || 1, commande: Number(b.order_id) || 0, statut: b.status, cree: Date.parse(b.date_created || "") || 0 };
  };
  async function chargeResas() {
    const depuis = iso(plus(auj(), -400)) + "T00:00:00", tout = [];
    for (let p = 1; p <= 30; p++) {
      const l = await appel("GET", `/bookings?per_page=100&page=${p}&after=${depuis}`, null, true);
      tout.push(...l); if (l.length < 100) break;
    }
    const a = iso(auj());
    resas = tout.map(lisResa).filter(r => r.f && r.j >= a && COMPTENT.includes(r.statut));
  }

  /* ---------- ce que la page sait calculer ---------- */
  const heuresDe = j => Object.keys((dispo && dispo[j]) || {}).map(Number).sort((x, y) => x - y);
  const passee = (j, m) => { const a = auj(); return j < iso(a) || (j === iso(a) && m <= new Date().getHours() * 60 + new Date().getMinutes()); };
  const libres = (j, m, k) => dispo?.[j]?.[m]?.[k]?.libres ?? null;
  /* la salle est la même pour les deux formules : ce qu'on peut encore bloquer à une heure, c'est le plus grand reste des deux */
  const resteMax = (j, m) => Math.max(0, ...CLES.map(k => libres(j, m, k) ?? 0));
  const moisOuverts = () => [...new Set(Object.keys(dispo || {}).filter(j => heuresDe(j).some(m => !passee(j, m))).map(j => j.slice(0, 7)))].sort();
  /* les blocages : les réservations sans commande ; les deux formules d'une même heure, bloquées ensemble, ne font qu'une ligne */
  function blocages(j) {
    const g = [];
    for (const r of (resas || []).filter(r => !r.commande && (!j || r.j === j)).sort((a, b) => a.j.localeCompare(b.j) || a.m - b.m || a.id - b.id)) {
      const pareil = g.find(x => x.j === r.j && x.m === r.m && !x.f.includes(r.f) && Math.abs(x.cree - r.cree) < 18e4 && (notes[x.ids[0]]?.lot ? notes[x.ids[0]].lot === notes[r.id]?.lot : true));
      if (pareil) { pareil.ids.push(r.id); pareil.f.push(r.f); pareil.nb = Math.max(pareil.nb, r.nb); }
      else g.push({ ids: [r.id], f: [r.f], j: r.j, m: r.m, nb: r.nb, cree: r.cree });
    }
    return g;
  }
  const ventesSite = j => (resas || []).filter(r => r.commande && r.j === j);

  /* ---------- bloquer et retirer ---------- */
  async function bloque() {
    const { jour: j, heure: m } = etat; if (!j || m == null || occupe) return;
    const avant = JSON.parse(JSON.stringify(dispo[j][m])), faits = [], lot = Date.now().toString(36);
    occupe = "Blocage en cours, puis vérification sur le site de la Grotte…"; message = null; rend();
    let retire = 0;
    try {
      for (const k of CLES.filter(k => avant[k])) {
        const frais = (await relisJour(j))[m] || {}, la = frais[k]?.libres ?? 0;
        const voulu = etat.tout ? avant[k].libres : Math.min(etat.nb, avant[k].libres);
        if (faits.length && la <= avant[k].libres - voulu) continue;            // les deux formules partagent déjà leurs places : rien à refaire
        const nb = Math.min(voulu, la); if (nb < 1) { if (!faits.length && !etat.tout) throw new Error("Cette séance est déjà complète."); continue; }
        const F = FORMULES[k], debut = horodatage(j, m);
        const r = await appel("POST", "/bookings", { product_id: F.id, start: debut, end: debut + 3600, all_day: false, status: "confirmed", cost: 0, customer_id: 0, person_counts: { [F.personne]: nb } }, true);
        faits.push(r.id);
        const apres = (await relisJour(j))[m]?.[k]?.libres;
        if (apres == null || apres > la - nb) throw Object.assign(new Error("verification"), { verif: true });
        retire = Math.max(retire, nb);
      }
      if (!faits.length) throw new Error("Cette séance est déjà complète.");
      for (const id of faits) notes[id] = { origine: etat.origine, ref: etat.ref.trim().slice(0, 80), lot };
      garde(CLE_NOTES, notes);
      const reste = CLES.filter(k => dispo[j]?.[m]?.[k]).map(k => `${FORMULES[k].court.toLowerCase()} : ${dispo[j][m][k].libres ? places(dispo[j][m][k].libres) : "complet"}`).join(", ");
      message = { ok: true, texte: `C’est bloqué : ${places(retire)} en moins le ${jourLong(j)} à ${heure(m)} (${etat.origine}). Il reste maintenant sur le site, ${reste}.` };
      etat.ref = ""; etat.tout = false; etat.nb = 2;
    } catch (e) {
      for (const id of faits) { try { await appel("DELETE", `/bookings/${id}?force=true`, null, true); } catch (x) {} }
      try { await relisJour(j); } catch (x) {}
      message = { ok: false, texte: e.verif
        ? "Le blocage n’a pas été gardé : après l’envoi, le site de la Grotte n’affichait pas les places en moins comme prévu. J’ai tout annulé, rien n’a changé. Prévenez Saitora avant de réessayer."
        : explique(e) };
    }
    occupe = "";
    try { await chargeResas(); } catch (e) {}
    rend();
  }
  async function retire(ids) {
    if (occupe) return;
    const b = blocages().find(x => x.ids.join() === ids.join()); if (!b) return;
    if (!confirm(`Rendre ${places(b.nb)} le ${jourLong(b.j)} à ${heure(b.m)} ?`)) return;
    occupe = "Retrait en cours…"; message = null; rend();
    try {
      for (const id of b.ids) { await appel("DELETE", `/bookings/${id}?force=true`, null, true); delete notes[id]; }
      garde(CLE_NOTES, notes);
      await relisJour(b.j); await chargeResas();
      message = { ok: true, texte: `C’est rendu : ${places(b.nb)} de nouveau en vente le ${jourLong(b.j)} à ${heure(b.m)}.` };
    } catch (e) { message = { ok: false, texte: explique(e) }; try { await chargeResas(); } catch (x) {} }
    occupe = ""; rend();
  }
  const explique = e => e.status === 401 || e.status === 403
    ? "Le site de la Grotte refuse cette connexion (le compte n’a peut-être pas le droit de gérer les réservations, ou le mot de passe a été retiré). Déconnectez cet appareil en bas de page, puis reconnectez-vous."
    : e.message;

  /* ---------- la connexion ---------- */
  const ici = () => location.origin + location.pathname;
  function retourConnexion() {
    const q = new URLSearchParams(location.search);
    if (q.get("user_login") && q.get("password")) { acces = { u: q.get("user_login"), p: q.get("password") }; garde(CLE, acces); }
    else if (q.get("success") === "false") erreur = "La connexion a été refusée sur le site de la Grotte. Vous pouvez réessayer.";
    if (q.has("exemple")) demo = true;
    if (location.search) history.replaceState(null, "", location.pathname + (demo ? "?exemple" : ""));
  }
  function connecte() {
    const u = new URLSearchParams({ app_name: "Calendrier du gérant (Saitora)", app_id: "6a0d6b7e-6f6c-4d0f-9a43-2f0c7f1a1769", success_url: ici(), reject_url: ici() });
    location.href = `${GROTTE}/wp-admin/authorize-application.php?${u}`;
  }
  function deconnecte() {
    if (!demo && !confirm("Déconnecter cet appareil ? Les places déjà bloquées restent bloquées.")) return;
    if (!demo) { acces = null; garde(CLE, null); }
    demo = false; dispo = resas = null; message = null; erreur = ""; etat.jour = etat.heure = etat.mois = null;
    history.replaceState(null, "", location.pathname); rend();
  }
  async function ouvre() {
    erreur = ""; dispo = resas = null; rend();
    try {
      if (!demo) await appel("GET", "/bookings?per_page=1", null, true);       // la connexion est-elle acceptée ?
    } catch (e) {
      if (e.status === 401 || e.status === 403) { acces = null; garde(CLE, null); erreur = "Le site de la Grotte n’a pas accepté cette connexion. Il faut un compte qui a le droit de gérer les réservations (administrateur ou gestionnaire de boutique)."; }
      else erreur = e.message;
      return rend();
    }
    try {
      const a = auj();
      dispo = await creneaux(iso(a), iso(plus(a, 366)));
      const ms = moisOuverts(); etat.mois = ms[0] || iso(a).slice(0, 7);
      rend();
      await chargeResas(); rend();
    } catch (e) { erreur = explique(e); dispo = dispo || {}; resas = resas || []; rend(); }
  }

  /* ---------- l'affichage ---------- */
  function rend() {
    if (!acces && !demo) return rendPorte();
    if (!dispo) { app.innerHTML = erreur ? `<h1>Le calendrier ne s’ouvre pas</h1><p class="msg non"><span>${esc(erreur)}</span></p><div class="actions"><button class="btn" data-a="ouvre">Réessayer</button><button class="btn creux" data-a="deconnecte">Revenir à la connexion</button></div>` : `<p class="charge">Lecture du calendrier de la Grotte (quelques secondes)…</p>`; return; }
    const ms = moisOuverts(), a = iso(auj());
    const [an, mo] = etat.mois.split("-").map(Number), nbJ = new Date(an, mo, 0).getDate(), decal = (new Date(an, mo - 1, 1).getDay() + 6) % 7;
    const hs = etat.jour ? heuresDe(etat.jour) : [];
    if (etat.heure != null && (!hs.includes(etat.heure) || passee(etat.jour, etat.heure) || !resteMax(etat.jour, etat.heure))) etat.heure = null;
    const max = etat.heure != null ? resteMax(etat.jour, etat.heure) : 0;
    if (max) etat.nb = Math.min(Math.max(1, etat.nb), max);
    const nb = etat.tout ? max : etat.nb, duJour = etat.jour ? blocages(etat.jour) : [], tous = blocages(), vs = etat.jour ? ventesSite(etat.jour) : [];
    const ligne = (b, avecJour) => { const n = notes[b.ids[0]] || {}; return `<li><span><b>${avecJour ? esc(jourMoyen(b.j)) + ", " : ""}${heure(b.m)} · ${places(b.nb)}</b><small>${esc(n.origine || "Blocage manuel")}${n.ref ? " · " + esc(n.ref) : ""}</small></span><button type="button" class="retirer" data-retirer="${b.ids.join()}">Rendre</button></li>`; };
    const jourCase = i => {
      const j = iso(new Date(an, mo - 1, i + 1)), h = heuresDe(j).filter(m => !passee(j, m));
      if (!h.length) return `<button type="button" disabled aria-label="${esc(jourLong(j))}, pas de séance"><b>${i + 1}</b><span class="pts"></span></button>`;
      const c = h.some(m => dispo[j][m].complete), d = h.some(m => dispo[j][m].decouverte), b = resas && blocages(j).length, plein = h.every(m => !resteMax(j, m));
      return `<button type="button" data-j="${j}" aria-pressed="${j === etat.jour}" class="${j === a ? "auj" : ""}" aria-label="${esc(jourLong(j))}${b ? ", des places sont bloquées" : ""}${plein ? ", complet" : ""}"><b>${i + 1}</b><span class="pts">${plein ? '<i class="pt plein"></i>' : (c ? '<i class="pt c"></i>' : "") + (d ? '<i class="pt d"></i>' : "")}${b ? '<i class="pt b"></i>' : ""}</span></button>`;
    };
    app.innerHTML = `
      ${demo ? `<p class="bandeau"><b>Ceci est un exemple.</b> Le calendrier ci-dessous est inventé : vous pouvez tout essayer, rien n’est envoyé au site de la Grotte.</p>` : ""}
      <h1>Bloquer des places</h1>
      <p class="intro">Une réservation est arrivée par GetYourGuide, Booking, le téléphone ou ailleurs ? Choisissez le jour et l’heure, indiquez le nombre de personnes : les places disparaissent aussitôt du site.</p>
      ${erreur ? `<p class="msg non"><span>${esc(erreur)}</span></p>` : ""}
      ${message ? `<p class="msg ${message.ok ? "ok" : "non"}" role="status"><span>${esc(message.texte)}</span><button type="button" data-a="ferme" aria-label="Fermer ce message">×</button></p>` : ""}
      ${occupe ? `<p class="charge" role="status">${esc(occupe)}</p>` : ""}
      <div class="plan">
        <div class="gauche">
          <section class="chap"><header class="chap-tete"><span class="chap-num">I</span><h2>Le jour</h2></header>
            ${ms.length ? `<div class="mois" role="group" aria-label="Mois">${ms.map(m => `<button type="button" data-mois="${m}" aria-pressed="${m === etat.mois}">${esc(moisCourt(m))}</button>`).join("")}</div>
            <div class="cal">
              <p class="cal-titre">${esc(moisLong(etat.mois))}</p>
              <div class="noms" aria-hidden="true">${["lun", "mar", "mer", "jeu", "ven", "sam", "dim"].map(n => `<span>${n}</span>`).join("")}</div>
              <div class="grille">${'<span class="vide">.</span>'.repeat(decal)}${[...Array(nbJ)].map((_, i) => jourCase(i)).join("")}${'<span class="vide">.</span>'.repeat((7 - (decal + nbJ) % 7) % 7)}</div>
            </div>
            <ul class="legende"><li><i class="pt c"></i>Formule complète</li><li><i class="pt d"></i>Formule découverte</li><li><i class="pt b"></i>Places bloquées par vous</li><li><i class="pt plein"></i>Complet</li></ul>`
            : `<p class="vide-txt">Aucune séance n’est ouverte dans les douze mois à venir sur le calendrier de la Grotte.</p>`}
          </section>
        </div>
        <div class="droite">
          <section class="chap"><header class="chap-tete"><span class="chap-num">II</span><h2>L’heure</h2></header>
            ${!etat.jour ? `<p class="vide-txt">Touchez un jour dans le calendrier pour voir ses séances.</p>` : `
            <p class="jour-titre">${esc(jourLong(etat.jour))}</p>
            <div class="heures">${hs.map(m => { const p = passee(etat.jour, m), r = resteMax(etat.jour, m);
              return `<button type="button" data-h="${m}" aria-pressed="${m === etat.heure}" ${p || !r ? "disabled" : ""}><b>${heure(m)}</b>${CLES.filter(k => dispo[etat.jour][m][k]).map(k => `<span><i class="pt ${k[0]}"></i>${FORMULES[k].court} : <em>${p ? "passée" : dispo[etat.jour][m][k].libres ? places(dispo[etat.jour][m][k].libres) + " libres" : "complet"}</em></span>`).join("")}</button>`; }).join("")}</div>`}
          </section>
          ${etat.jour && etat.heure != null ? `
          <section class="chap"><header class="chap-tete"><span class="chap-num">III</span><h2>Les places</h2></header>
            <p class="aide">D’où vient la réservation ?</p>
            <div class="puces" role="group" aria-label="Origine de la réservation">${ORIGINES.map(o => `<button type="button" data-o="${esc(o)}" aria-pressed="${o === etat.origine}">${esc(o)}</button>`).join("")}</div>
            <div class="compte"><span>Nombre de personnes</span><div class="pas"><button type="button" data-pas="-1" aria-label="Une personne de moins" ${etat.tout || etat.nb <= 1 ? "disabled" : ""}>−</button><output>${nb}</output><button type="button" data-pas="1" aria-label="Une personne de plus" ${etat.tout || etat.nb >= max ? "disabled" : ""}>+</button></div></div>
            <label class="tout"><input type="checkbox" id="tout" ${etat.tout ? "checked" : ""}>Toute la séance (groupe, privatisation, fermeture)</label>
            <label>Référence ou note, si vous voulez (elle reste sur cet appareil)<input type="text" id="ref" maxlength="80" autocomplete="off" value="${esc(etat.ref)}" placeholder="Par exemple le numéro GetYourGuide"></label>
            <p class="recap">${etat.tout ? "Toute la séance" : places(nb)} en moins le ${esc(jourLong(etat.jour))} à ${heure(etat.heure)}, sur les deux formules (c’est la même salle).</p>
            <button type="button" class="btn large" data-a="bloque" ${occupe ? "disabled" : ""}>${etat.tout ? "Bloquer toute la séance" : "Bloquer " + places(nb)}</button>
          </section>` : ""}
          ${etat.jour ? `<section class="chap"><header class="chap-tete"><span class="chap-num">${etat.heure != null ? "IV" : "III"}</span><h2>Déjà bloqué ce jour-là</h2></header>
            ${resas == null ? `<p class="charge">Lecture des réservations…</p>` : duJour.length ? `<ul class="liste">${duJour.map(b => ligne(b)).join("")}</ul>` : `<p class="vide-txt">Rien de bloqué par vous ce jour-là.</p>`}
            ${vs.length ? `<p class="note">Vendu par le site ce jour-là : ${vs.map(r => `${heure(r.m)}, ${places(r.nb)} (${FORMULES[r.f].court.toLowerCase()})`).join(" · ")}.</p>` : ""}
          </section>` : ""}
        </div>
      </div>
      <section class="chap" style="margin-bottom:40px"><header class="chap-tete"><span class="chap-num">✦</span><h2>Tout ce que vous avez bloqué</h2></header>
        ${resas == null ? `<p class="charge">Lecture des réservations…</p>` : tous.length ? `<ul class="liste">${tous.map(b => ligne(b, true)).join("")}</ul>` : `<p class="vide-txt">Aucune place bloquée pour l’instant.</p>`}
      </section>
      <footer class="pied"><span>${demo ? "Exemple, sans connexion" : "Connecté au site de la Grotte : " + esc(acces.u)}</span><span><button type="button" class="lien" data-a="ouvre">Relire le calendrier</button><button type="button" class="lien" data-a="deconnecte">${demo ? "Quitter l’exemple" : "Déconnecter cet appareil"}</button></span></footer>`;
  }
  function rendPorte() {
    const https = location.protocol === "https:";
    app.innerHTML = `<div class="porte"><div>
      <h1>Le calendrier du gérant</h1>
      <p class="intro">Cette page sert à bloquer sur le site les places vendues ailleurs (GetYourGuide, Booking, téléphone…) et à voir les séances du calendrier. Elle est réservée au gérant de La Grotte Napoléon.</p>
      ${erreur ? `<p class="msg non"><span>${esc(erreur)}</span></p>` : ""}
      <ol>
        <li><b>I</b><span>Touchez « Me connecter » : le site de la Grotte s’ouvre et vous demande votre identifiant et votre mot de passe habituels.</span></li>
        <li><b>II</b><span>Il vous demande ensuite d’autoriser « Calendrier du gérant » : acceptez.</span></li>
        <li><b>III</b><span>Vous revenez ici, connecté. C’est à faire une seule fois par appareil.</span></li>
      </ol>
      <div class="actions"><button type="button" class="btn" data-a="connecte" ${https ? "" : "disabled"}>Me connecter</button><button type="button" class="btn creux" data-a="exemple">Voir un exemple</button></div>
      <p class="note">Votre mot de passe n’est jamais donné à cette page. Le site de la Grotte lui remet une clé à part, gardée seulement sur cet appareil, que vous pouvez retirer à tout moment depuis votre profil sur le site de la Grotte (« Mots de passe d’application »).</p>
      <details><summary>La connexion automatique ne marche pas ?</summary>
        <p class="note" style="margin-top:0">Sur le site de la Grotte, ouvrez votre profil, créez un « mot de passe d’application » et recopiez-le ici avec votre identifiant.</p>
        <form class="champs" id="manuel"><label>Identifiant du site de la Grotte<input type="text" name="u" autocomplete="off" autocapitalize="none" spellcheck="false" required></label><label>Mot de passe d’application<input type="password" name="p" autocomplete="off" required></label><div><button class="btn creux">Me connecter avec ce mot de passe</button></div></form>
      </details>
    </div></div>`;
  }

  /* ---------- les gestes ---------- */
  app.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.a === "connecte") return connecte();
    if (d.a === "exemple") { demo = true; history.replaceState(null, "", location.pathname + "?exemple"); return ouvre(); }
    if (d.a === "deconnecte") return deconnecte();
    if (d.a === "ouvre") { message = null; return ouvre(); }
    if (d.a === "bloque") return bloque();
    if (d.a === "ferme") { message = null; return rend(); }
    if (d.retirer) return retire(d.retirer.split(",").map(Number));
    if (occupe) return;
    if (d.mois) { etat.mois = d.mois; if (etat.jour && !etat.jour.startsWith(d.mois)) etat.jour = etat.heure = null; }
    else if (d.j) { etat.jour = d.j; etat.heure = null; etat.tout = false; }
    else if (d.h) { etat.heure = Number(d.h); etat.tout = false; }
    else if (d.o) etat.origine = d.o;
    else if (d.pas) etat.nb += Number(d.pas);
    else return;
    rend();
    if (d.j && matchMedia("(max-width:919px)").matches) $(".droite")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth", block: "start" });
  });
  app.addEventListener("input", e => { if (e.target.id === "ref") etat.ref = e.target.value; });
  app.addEventListener("change", e => { if (e.target.id === "tout") { etat.tout = e.target.checked; rend(); } });
  app.addEventListener("submit", e => {
    if (e.target.id !== "manuel") return; e.preventDefault();
    const f = new FormData(e.target), u = String(f.get("u")).trim(), p = String(f.get("p")).trim(); if (!u || !p) return;
    acces = { u, p }; garde(CLE, acces); ouvre();
  });

  /* ---------- l'exemple : un faux calendrier qui répond comme le site de la Grotte, dans la mémoire de la page ---------- */
  const fx = { resas: null, n: 9000 };
  function fauxDepart() {
    if (fx.resas) return; fx.resas = [];
    const a = auj(); let g = 7;
    const hasard = () => (g = (g * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 366; i++) {
      const d = plus(a, i), j = iso(d); if (d.getMonth() < 3 || d.getMonth() > 9) continue;
      for (const k of CLES) for (const m of k === "complete" ? [720, 810] : [720, 810, 900, 960]) {
        if (hasard() < .16) { const nb = 2 + Math.floor(hasard() * 5); fx.resas.push({ id: fx.n++, product_id: FORMULES[k].id, start: horodatage(j, m), end: horodatage(j, m) + 3600, person_counts: { [FORMULES[k].personne]: nb }, order_id: 20000 + fx.n, status: "paid", date_created: "2026-12-01T10:00:00" }); }
      }
    }
  }
  async function faux(methode, chemin, corps) {
    fauxDepart(); await new Promise(r => setTimeout(r, 220));
    const u = new URL(API + chemin), total = b => Object.values(b.person_counts).reduce((s, n) => s + n, 0);
    if (u.pathname.endsWith("/products/slots")) {
      const records = [], fin = date(u.searchParams.get("max_date"));
      for (let d = date(u.searchParams.get("min_date")); d < fin; d = plus(d, 1)) {
        if (d.getMonth() < 3 || d.getMonth() > 9) continue;
        const j = iso(d);
        for (const k of CLES) for (const m of k === "complete" ? [720, 810] : [720, 810, 900, 960]) {
          const pris = fx.resas.filter(b => b.product_id === FORMULES[k].id && b.start === horodatage(j, m)).reduce((s, b) => s + total(b), 0);
          records.push({ date: `${j}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, duration: 1, available: 30 - pris, booked: pris, product_id: FORMULES[k].id });
        }
      }
      return { records, count: records.length };
    }
    if (methode === "GET") { const p = Number(u.searchParams.get("page")) || 1, n = Number(u.searchParams.get("per_page")) || 10; return fx.resas.slice((p - 1) * n, p * n); }
    if (methode === "POST") { const b = { ...corps, id: fx.n++, order_id: 0, date_created: new Date().toISOString().slice(0, 19) }; fx.resas.push(b); return b; }
    if (methode === "DELETE") { const id = Number(u.pathname.split("/").pop()); fx.resas = fx.resas.filter(b => b.id !== id); return { id }; }
  }

  retourConnexion();
  if (acces || demo) ouvre(); else rend();
})();

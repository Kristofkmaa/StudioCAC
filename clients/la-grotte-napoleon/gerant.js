/* Calendrier du gérant de La Grotte Napoléon, branché sur notre propre programme (serveur/worker.js, adresses /api/gestion/…).
   La page lit les séances et les réservations, bloque des places pour les ventes venues d'ailleurs, annule, crée et modifie les séances.
   Une réservation payée par Stripe s'annule avec son remboursement (c'est le serveur qui le demande à Stripe, la page n'a aucune clé).
   Aucun mot de passe ni clé ici : la connexion se fait devant la page, par Cloudflare Access. Si elle a expiré, la page le dit. */
(() => {
  "use strict";
  const API = "/api";
  const FORMULES = { complete: { nom: "Formule complète", court: "Complète" }, decouverte: { nom: "Formule découverte", court: "Découverte" } };
  const CLES = ["complete", "decouverte"];
  /* les origines d'un blocage : les valeurs du serveur, et leur nom à l'écran */
  const ORIGINES = { getyourguide: "GetYourGuide", booking: "Booking", viator: "Viator", tripadvisor: "Tripadvisor", telephone: "Téléphone", "sur-place": "Sur place", groupe: "Groupe", autre: "Autre", site: "Site" };
  const POUR_BLOCAGE = Object.keys(ORIGINES).filter(o => o !== "site");
  const GENRES = ["normale", "soir", "groupe", "privatisation"];
  /* les heures habituelles : la formule complète à 12 h et 13 h 30, la découverte à 12 h, 13 h 30, 15 h et 16 h */
  const HABITUEL = [{ heures: [720, 810], formules: ["complete", "decouverte"] }, { heures: [900, 960], formules: ["decouverte"] }];
  const HEURES_DE = { complete: [720, 810], decouverte: [720, 810, 900, 960] };
  const SEMAINE = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];
  const PLACES_MAX = 200, JOURS_LUS = 400;
  const EXPIRE = "Votre connexion a expiré : rechargez la page.";
  const app = document.getElementById("app");

  /* ---------- petits outils ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const date = j => new Date(j + "T00:00:00Z");
  const plusJours = (j, n) => new Date(date(j).getTime() + n * 864e5).toISOString().slice(0, 10);
  const jourSemaine = j => date(j).getUTCDay() || 7;               // 1 = lundi … 7 = dimanche
  const ecrit = (j, o) => date(j).toLocaleDateString("fr-FR", { timeZone: "UTC", ...o }).replace(/(^|\s)1 (?=\D)/, "$11er ");
  const jourLong = j => ecrit(j, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const jourMoyen = j => ecrit(j, { weekday: "short", day: "numeric", month: "long" });
  const jourCourt = j => ecrit(j, { day: "numeric", month: "long", year: "numeric" });
  const moisLong = m => ecrit(m + "-01", { month: "long", year: "numeric" });
  const moisCourt = m => ecrit(m + "-01", { month: "short", year: "2-digit" });
  const heure = m => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
  const places = n => n < 2 ? `${n} place` : `${n} places`;
  const personnes = n => n < 2 ? `${n} personne` : `${n} personnes`;
  const seancesMot = n => n === 1 ? "1 séance" : `${n} séances`;
  const euros = c => (c / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
  const majuscule = t => t.charAt(0).toUpperCase() + t.slice(1);
  const doux = () => matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth";
  /* le jour et l'heure qu'il est à Ajaccio, où que soit l'appareil */
  function ici() {
    const p = {};
    for (const x of new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date())) p[x.type] = x.value;
    return { jour: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
  }

  /* ---------- l'état de la page ---------- */
  let seances = null;                    // les séances lues, avec leurs réservations ; null tant que ça charge
  let debut = "", fin = "";              // la période lue
  let erreur = "", message = null, occupe = "";
  const etat = { mois: null, jour: null, seance: null, volet: "bloquer", origine: POUR_BLOCAGE[0], nb: 2, tout: false, ref: "" };
  let modif = null;                      // la séance en cours de modification : { id, formules, genre, places }
  const neuf = { portee: "serie", de: "", a: "", jour: "", jours: [1, 2, 3, 4, 5, 6, 7], habituel: true, formules: [...CLES], heures: [720, 810], offertes: [720, 810, 900, 960], autre: "", genre: "normale", places: "30" };

  /* ---------- les appels au serveur ---------- */
  async function appel(methode, chemin, corps) {
    const o = { method: methode, cache: "no-store", credentials: "same-origin", redirect: "manual", headers: { Accept: "application/json" } };
    if (corps) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(corps); }
    let r;
    try { r = await fetch(API + chemin, o); } catch (e) { throw new Error("Le serveur ne répond pas. Vérifiez la connexion à Internet, puis réessayez."); }
    /* renvoyé vers la page de connexion Cloudflare Access : la connexion n'est plus bonne */
    if (r.type === "opaqueredirect" || r.status === 401 || r.status === 403) throw new Error(EXPIRE);
    let d = null;
    if ((r.headers.get("Content-Type") || "").includes("json")) { try { d = await r.json(); } catch (e) {} }
    if (r.status === 503 && !(d && /base de données/.test(d.erreur || ""))) throw new Error("La connexion du gérant n’est pas encore réglée sur ce site.");
    if (!d || typeof d !== "object") throw new Error(r.status >= 500 ? `Le serveur a eu un problème (${r.status}). Réessayez dans un instant.` : EXPIRE);
    if (!r.ok) throw Object.assign(new Error(d.erreur ? String(d.erreur) : `Le serveur a répondu par une erreur (${r.status}).`), { status: r.status, stripe: d.stripe || null });
    return d;
  }
  async function charge() {
    const d = await appel("GET", `/gestion/periode?de=${debut}&a=${fin}`);
    seances = Array.isArray(d.seances) ? d.seances : [];
  }
  async function ouvre() {
    erreur = ""; seances = null; rend();
    const a = ici().jour;
    debut = a.slice(0, 8) + "01"; fin = plusJours(debut, JOURS_LUS);
    try {
      await charge();
      if (!etat.mois) etat.mois = a.slice(0, 7);
      if (!neuf.de) { neuf.de = a; neuf.a = plusJours(a, 30); neuf.jour = a; }
    } catch (e) { erreur = e.message; }
    rend();
  }
  /* une action : on l'envoie, on relit tout, on dit ce qui s'est passé */
  async function fais(attente, travail) {
    if (occupe) return;
    occupe = attente; message = null; rend();
    let texte = "", ok = true;
    try { texte = await travail(); } catch (e) { ok = false; texte = e.message; }
    try { await charge(); } catch (e) { if (ok) texte += " Mais la relecture du calendrier a échoué : " + e.message; }
    message = { ok, texte }; occupe = ""; rend();
  }

  /* ---------- ce que la page sait calculer ---------- */
  const duJour = j => (seances || []).filter(s => s.jour === j);
  const seance = id => (seances || []).find(s => s.id === id) || null;
  const libres = s => Math.max(0, s.libres);
  const passee = s => { const i = ici(); return s.jour < i.jour || (s.jour === i.jour && s.heure <= i.minutes); };
  const total = r => r.adultes + r.enfants + r.petits;
  const nomFormules = s => CLES.filter(k => s.formules.includes(k)).map(k => FORMULES[k].court).join(" et ").replace(" et D", " et d");
  const quand = s => `le ${jourLong(s.jour)} à ${heure(s.heure)}`;
  const sansPlace = r => r.alerte === "payee-sans-place";
  function statut(r) {
    if (r.statut === "payee") return "Payée";
    if (r.statut === "bloquee") return "Bloqué";
    if (sansPlace(r)) return "Payée sans place : à rembourser";
    if (r.statut === "annulee") return r.rembourse != null ? "Annulée et remboursée" : "Annulée";
    return r.active ? "Paiement en cours" : "Panier abandonné";
  }
  function moisMontres() {
    const m = new Set((seances || []).map(s => s.jour.slice(0, 7)));
    m.add(ici().jour.slice(0, 7)); if (etat.mois) m.add(etat.mois);
    return [...m].sort();
  }
  /* les lots à envoyer pour créer : les séances habituelles (deux lots), ou le choix du gérant (un lot) */
  const lots = () => neuf.habituel ? HABITUEL : [{ heures: [...neuf.heures].sort((x, y) => x - y), formules: CLES.filter(k => neuf.formules.includes(k)) }];
  function datesVoulues() {
    if (neuf.portee === "jour") return neuf.jour ? [neuf.jour] : [];
    const l = [];
    if (!neuf.de || !neuf.a || neuf.a < neuf.de) return l;
    for (let j = neuf.de, n = 0; j <= neuf.a && n <= JOURS_LUS; j = plusJours(j, 1), n++) if (neuf.jours.includes(jourSemaine(j))) l.push(j);
    return l;
  }

  /* ---------- les actions ---------- */
  function bloque() {
    const s = seance(etat.seance); if (!s) return;
    const corps = { seance_id: s.id, origine: etat.origine };
    if (etat.tout) corps.toute = true; else corps.personnes = etat.nb;
    const ref = etat.ref.trim(); if (ref) corps.reference = ref;
    fais("Blocage en cours…", async () => {
      const d = await appel("POST", "/gestion/blocages", corps);
      etat.ref = ""; etat.tout = false; etat.nb = 2;
      return `C’est bloqué : ${places(d.blocage.personnes)} en moins ${quand(s)} (${ORIGINES[etat.origine]}).`;
    });
  }
  function rends(id) {
    const s = (seances || []).find(x => x.reservations.some(r => r.id === id)), r = s && s.reservations.find(x => x.id === id); if (!r) return;
    if (!confirm(`Rendre ${places(total(r))} ${quand(s)} ?`)) return;
    fais("Retrait en cours…", async () => {
      await appel("DELETE", `/gestion/blocages/${id}`);
      return `C’est rendu : ${places(total(r))} de nouveau en vente ${quand(s)}.`;
    });
  }
  function annule(id) {
    const s = (seances || []).find(x => x.reservations.some(r => r.id === id)), r = s && s.reservations.find(x => x.id === id); if (!r) return;
    const qui = r.nom || "ce client", somme = euros(r.paye ?? r.montant);
    /* payée sans place : la réservation est déjà annulée, il ne reste qu'à rendre l'argent */
    if (sansPlace(r)) {
      if (!confirm(`Rembourser ${somme} à ${qui} ?\n\nSon paiement est arrivé alors que ses places n’étaient plus gardées, et il n’en restait plus assez. Le remboursement part tout de suite chez Stripe, sur sa carte.`)) return;
      return fais("Remboursement en cours…", async () => {
        const d = await rembourse(id);
        return d.rembourse ? `C’est remboursé : ${euros(d.rembourse)} rendus à ${qui}.` : `C’est noté : Stripe avait déjà remboursé ${qui}.`;
      });
    }
    /* payée par Stripe : annuler, c'est aussi rembourser */
    if (r.statut === "payee" && r.remboursable) {
      if (!confirm(`Annuler la réservation de ${qui} (${personnes(total(r))}) ${quand(s)} ET LUI REMBOURSER ${somme} ?\n\nLe remboursement part tout de suite chez Stripe, sur sa carte. Il ne peut pas être repris.`)) return;
      return fais("Annulation et remboursement en cours…", async () => {
        const d = await rembourse(id);
        return `C’est annulé${d.rembourse ? ` et remboursé : ${euros(d.rembourse)} rendus à ${qui},` : " (Stripe avait déjà remboursé) :"} ${places(total(r))} de nouveau en vente ${quand(s)}.`;
      });
    }
    const paye = r.statut === "payee" ? "\n\nElle est payée, mais pas par le paiement en ligne de ce site : le remboursement n’est pas fait par cette page, il reste à faire à part." : "";
    if (!confirm(`Annuler la réservation de ${qui} (${personnes(total(r))}) ${quand(s)} ?${paye}`)) return;
    fais("Annulation en cours…", async () => {
      await appel("POST", `/gestion/reservations/${id}/annuler`);
      return `C’est annulé : ${places(total(r))} de nouveau en vente ${quand(s)}.`;
    });
  }
  /* demande au serveur d'annuler en remboursant. Si Stripe répond que le paiement est déjà remboursé (fait à la main dans Stripe),
     on propose d'annuler sans nouveau remboursement ; pour toute autre erreur, rien n'est annulé et le message de Stripe s'affiche. */
  async function rembourse(id) {
    try { return await appel("POST", `/gestion/reservations/${id}/annuler`); }
    catch (e) {
      if (e.stripe !== "charge_already_refunded" || !confirm("Stripe répond que ce paiement est déjà remboursé.\n\nAnnuler la réservation sans nouveau remboursement ?")) throw e;
      return appel("POST", `/gestion/reservations/${id}/annuler`, { sans_remboursement: true });
    }
  }
  function enregistre() {
    const s = seance(etat.seance); if (!s || !modif) return;
    const corps = {}, nb = Number(modif.places);
    if (!modif.formules.length) return dis(false, "Gardez au moins une formule.");
    if (String(modif.places).trim() === "" || !Number.isInteger(nb) || nb < 0 || nb > PLACES_MAX) return dis(false, `Le nombre de places va de 0 à ${PLACES_MAX}.`);
    const f = CLES.filter(k => modif.formules.includes(k));
    if (f.join() !== s.formules.join()) corps.formules = f;
    if (modif.genre !== s.genre) corps.genre = modif.genre;
    if (nb !== s.places) corps.places = nb;
    if (!Object.keys(corps).length) return dis(false, "Rien n’a changé : il n’y a rien à enregistrer.");
    fais("Enregistrement…", async () => {
      await appel("PATCH", `/gestion/seances/${s.id}`, corps);
      modif = null;
      return `C’est enregistré pour la séance ${quand(s).slice(3)}.`;
    });
  }
  function bascule() {
    const s = seance(etat.seance); if (!s) return;
    if (s.ouverte && !confirm(`Fermer la séance ${quand(s).slice(3)} ? Elle ne sera plus proposée sur le site. Les réservations déjà prises restent.`)) return;
    fais(s.ouverte ? "Fermeture…" : "Ouverture…", async () => {
      await appel("PATCH", `/gestion/seances/${s.id}`, { ouverte: !s.ouverte });
      return s.ouverte ? `La séance ${quand(s).slice(3)} est fermée : elle n’est plus proposée sur le site.` : `La séance ${quand(s).slice(3)} est rouverte.`;
    });
  }
  function supprime() {
    const s = seance(etat.seance); if (!s) return;
    if (!confirm(`Supprimer la séance ${quand(s).slice(3)} ?`)) return;
    fais("Suppression…", async () => {
      await appel("DELETE", `/gestion/seances/${s.id}`);
      etat.seance = null; modif = null;
      return `La séance ${quand(s).slice(3)} est supprimée.`;
    });
  }
  function cree() {
    const n = neuf, seul = n.portee === "jour", de = seul ? n.jour : n.de, a = seul ? n.jour : n.a, nb = Number(n.places);
    if (!de || !a) return dis(false, seul ? "Choisissez le jour." : "Choisissez la date de début et la date de fin.");
    if (a < de) return dis(false, "La date de fin est avant la date de début.");
    if (de < debut || a > fin) return dis(false, `Cette page montre les séances du ${jourCourt(debut)} au ${jourCourt(fin)} : choisissez des dates dans cette période.`);
    if (!seul && !n.jours.length) return dis(false, "Cochez au moins un jour de la semaine.");
    const l = lots();
    if (!n.habituel && !l[0].formules.length) return dis(false, "Choisissez au moins une formule.");
    if (!n.habituel && !l[0].heures.length) return dis(false, "Choisissez au moins une heure.");
    if (String(n.places).trim() === "" || !Number.isInteger(nb) || nb < 0 || nb > PLACES_MAX) return dis(false, `Le nombre de places va de 0 à ${PLACES_MAX}.`);
    if (!datesVoulues().length) return dis(false, "Aucun jour de cette période ne tombe sur les jours cochés.");
    fais("Création des séances…", async () => {
      let creees = 0, deja = 0;
      try {
        for (const lot of l) {
          const corps = { de, a, heures: lot.heures, formules: lot.formules, genre: n.genre, places: nb };
          if (!seul) corps.jours = [...n.jours].sort();
          const d = await appel("POST", "/gestion/seances", corps);
          creees += d.creees | 0; deja += d.deja_la | 0;
        }
      } catch (e) {
        throw new Error((creees ? `${majuscule(seancesMot(creees))} ${creees > 1 ? "ont été créées" : "a été créée"} avant l’erreur. ` : "") + e.message);
      }
      etat.mois = de.slice(0, 7);
      if (seul) { etat.jour = de; etat.seance = null; } else if (etat.jour && !etat.jour.startsWith(etat.mois)) { etat.jour = etat.seance = null; }
      const reste = deja ? ` ${majuscule(seancesMot(deja))} ${deja > 1 ? "existaient" : "existait"} déjà à ces heures : ${deja > 1 ? "elles n’ont" : "elle n’a"} pas été touchée${deja > 1 ? "s" : ""}.` : "";
      if (!creees) return `Rien de nouveau.${reste}`;
      return `C’est créé : ${seancesMot(creees)} ${seul ? "le " + jourLong(de) : "du " + jourCourt(de) + " au " + jourCourt(a)}.${reste}`;
    });
  }
  function dis(ok, texte) { message = { ok, texte }; rend(); }

  /* ---------- l'affichage ---------- */
  const puce = (attr, valeur, texte, choisi) => `<button type="button" ${attr}="${esc(valeur)}" aria-pressed="${!!choisi}">${esc(texte)}</button>`;

  function ligne(r, s, avecJour) {
    const ou = `${avecJour ? esc(jourMoyen(s.jour)) + ", " : ""}${heure(s.heure)}`;
    if (r.statut === "bloquee" || (r.statut === "annulee" && !r.formule)) {
      const vif = r.statut === "bloquee";
      return `<li class="${vif ? "" : "passe"}"><span><b>${ou} · ${places(total(r))} ${vif ? "bloquée" + (total(r) > 1 ? "s" : "") : "rendue" + (total(r) > 1 ? "s" : "")}</b><small>${esc(ORIGINES[r.origine] || r.origine)}${r.reference ? " · " + esc(r.reference) : ""}</small></span>${vif ? `<button type="button" class="retirer" data-rendre="${r.id}" aria-label="Rendre ${places(total(r))}, ${ou}">Rendre</button>` : ""}</li>`;
    }
    const detail = [r.adultes ? `${r.adultes} adulte${r.adultes > 1 ? "s" : ""}` : "", r.enfants ? `${r.enfants} enfant${r.enfants > 1 ? "s" : ""}` : "", r.petits ? `${r.petits} de moins de 7 ans` : ""].filter(Boolean).join(", ");
    const contact = [r.telephone, r.email].filter(Boolean).map(esc).join(" · ");
    return `<li class="${r.active ? "" : "passe"}"><span><b>${esc(r.nom || "Sans nom")} · ${personnes(total(r))}</b>
      <small>${ou} · ${esc(FORMULES[r.formule]?.nom || "Sans formule")} · ${statut(r)} · ${esc(ORIGINES[r.origine] || r.origine)}</small>
      <small class="fin">${detail}${r.montant ? " · " + euros(r.montant) : ""}${argent(r)}${contact ? " · " + contact : ""}</small></span>
      ${r.active ? `<button type="button" class="retirer" data-annuler="${r.id}" aria-label="Annuler${r.statut === "payee" && r.remboursable ? " et rembourser" : ""} la réservation de ${esc(r.nom || "ce client")}">${r.statut === "payee" && r.remboursable ? "Annuler et rembourser" : "Annuler"}</button>`
        : sansPlace(r) ? `<button type="button" class="retirer" data-annuler="${r.id}" aria-label="Rembourser ${esc(r.nom || "ce client")}">Rembourser</button>` : ""}</li>`;
  }

  /* ce que Stripe a encaissé et ce qui a été rendu, en clair */
  const argent = r => (r.paye != null ? ` · payé en ligne ${euros(r.paye)}` : "") + (r.rembourse != null ? ` · remboursé ${euros(r.rembourse)}` : "");

  function rendCase(j, auj) {
    const ss = duJour(j), n = Number(j.slice(8)), cls = [j === auj ? "auj" : "", j < auj ? "avant" : ""];
    if (!ss.length) return `<button type="button" data-j="${j}" aria-pressed="${j === etat.jour}" class="rien ${cls.join(" ")}" aria-label="${esc(jourLong(j))}, pas de séance"><b>${n}</b><span class="pts"></span></button>`;
    const ouv = ss.filter(s => s.ouverte), c = ouv.some(s => s.formules.includes("complete")), d = ouv.some(s => s.formules.includes("decouverte"));
    const b = ss.some(s => s.reservations.some(r => r.statut === "bloquee")), plein = ouv.length > 0 && ouv.every(s => libres(s) === 0), f = ss.some(s => !s.ouverte);
    return `<button type="button" data-j="${j}" aria-pressed="${j === etat.jour}" class="${cls.join(" ")}" aria-label="${esc(jourLong(j))}, ${seancesMot(ss.length)}${b ? ", des places sont bloquées" : ""}${plein ? ", complet" : ""}${f ? ", séance fermée" : ""}"><b>${n}</b><span class="pts">${plein ? '<i class="pt plein"></i>' : (c ? '<i class="pt c"></i>' : "") + (d ? '<i class="pt d"></i>' : "")}${b ? '<i class="pt b"></i>' : ""}${f ? '<i class="pt f"></i>' : ""}</span></button>`;
  }

  function rendSeance(s) {
    const pris = s.places - s.libres;
    return `<button type="button" data-s="${s.id}" aria-pressed="${s.id === etat.seance}" class="${s.ouverte ? "" : "fermee"}"><b>${heure(s.heure)}</b>
      <span>${CLES.filter(k => s.formules.includes(k)).map(k => `<i class="pt ${k[0]}"></i>${FORMULES[k].court}`).join(" ")}</span>
      <span><em>${places(pris)} prise${pris > 1 ? "s" : ""}, ${libres(s)} libre${libres(s) > 1 ? "s" : ""}</em> sur ${s.places}</span>
      <span>${s.genre !== "normale" ? `<i class="mot">${esc(majuscule(s.genre))}</i>` : ""}${s.ouverte ? "" : '<i class="mot rouge">Fermée</i>'}${libres(s) === 0 && s.ouverte ? '<i class="mot">Complet</i>' : ""}${passee(s) ? '<i class="mot">Passée</i>' : ""}</span></button>`;
  }

  function rendBloquer(s) {
    const max = libres(s);
    if (!max) return `<p class="vide-txt">Cette séance est complète : il n’y a plus de place à bloquer.</p>`;
    etat.nb = Math.min(Math.max(1, etat.nb), max);
    const nb = etat.tout ? max : etat.nb;
    return `<p class="aide">D’où vient la réservation ?</p>
      <div class="puces" role="group" aria-label="Origine de la réservation">${POUR_BLOCAGE.map(o => puce("data-o", o, ORIGINES[o], o === etat.origine)).join("")}</div>
      <div class="compte"><span>Nombre de personnes</span><div class="pas"><button type="button" data-pas="-1" aria-label="Une personne de moins" ${etat.tout || etat.nb <= 1 ? "disabled" : ""}>−</button><output>${nb}</output><button type="button" data-pas="1" aria-label="Une personne de plus" ${etat.tout || etat.nb >= max ? "disabled" : ""}>+</button></div></div>
      <label class="tout"><input type="checkbox" id="tout" ${etat.tout ? "checked" : ""}>Toute la séance (groupe, privatisation) : les ${places(max)} qui restent</label>
      <label>Référence ou note, si vous voulez<input type="text" id="ref" maxlength="200" autocomplete="off" value="${esc(etat.ref)}" placeholder="Par exemple le numéro GetYourGuide"></label>
      <p class="recap">${places(nb)} en moins ${esc(quand(s))}.</p>
      <button type="button" class="btn large" data-a="bloque" ${occupe ? "disabled" : ""}>${etat.tout ? "Bloquer toute la séance" : "Bloquer " + places(nb)}</button>`;
  }

  function rendModifier(s) {
    if (!modif || modif.id !== s.id) modif = { id: s.id, formules: [...s.formules], genre: s.genre, places: String(s.places) };
    const genres = GENRES.includes(modif.genre) ? GENRES : [...GENRES, modif.genre];
    return `<p class="aide">Les formules proposées</p>
      <div class="puces deux" role="group" aria-label="Formules">${CLES.map(k => puce("data-mf", k, FORMULES[k].court, modif.formules.includes(k))).join("")}</div>
      <p class="aide">Le genre de séance</p>
      <div class="puces deux" role="group" aria-label="Genre de séance">${genres.map(g => puce("data-mg", g, majuscule(g), g === modif.genre)).join("")}</div>
      <div class="champs"><label>Nombre de places dans la salle (${places(s.places - s.libres)} déjà prise${s.places - s.libres > 1 ? "s" : ""})<input type="number" id="m-places" inputmode="numeric" min="0" max="${PLACES_MAX}" step="1" value="${esc(modif.places)}"></label></div>
      <button type="button" class="btn large" data-a="enregistre" ${occupe ? "disabled" : ""}>Enregistrer</button>
      <div class="ligne-btn"><button type="button" class="btn creux" data-a="bascule" ${occupe ? "disabled" : ""}>${s.ouverte ? "Fermer la séance" : "Rouvrir la séance"}</button><button type="button" class="btn danger" data-a="supprime" ${occupe ? "disabled" : ""}>Supprimer la séance</button></div>
      <p class="note">Fermer : la séance n’est plus proposée sur le site, ses réservations restent. Supprimer : possible seulement s’il ne reste aucune réservation ni aucun blocage.</p>`;
  }

  function rendCreer() {
    const n = neuf, seul = n.portee === "jour", ds = datesVoulues(), l = lots(), nbS = ds.length * l.reduce((t, x) => t + x.heures.length, 0);
    const bornes = `min="${debut}" max="${fin}"`;
    return `<p class="aide">Les séances créées sont tout de suite ouvertes à la réservation. Une séance qui existe déjà au même jour et à la même heure n’est pas touchée.</p>
      <div class="creer"><div>
        <div class="puces deux" role="group" aria-label="Combien de jours">${puce("data-portee", "serie", "Une série de jours", !seul)}${puce("data-portee", "jour", "Un seul jour", seul)}</div>
        ${seul ? `<div class="champs"><label>Le jour<input type="date" id="n-jour" ${bornes} value="${esc(n.jour)}"></label></div>`
          : `<div class="champs deux"><label>Du<input type="date" id="n-de" ${bornes} value="${esc(n.de)}"></label><label>Au<input type="date" id="n-a" ${bornes} value="${esc(n.a)}"></label></div>
        <p class="aide">Les jours de la semaine</p>
        <div class="puces semaine" role="group" aria-label="Jours de la semaine">${SEMAINE.map((nom, i) => puce("data-sem", i + 1, nom, n.jours.includes(i + 1))).join("")}</div>`}
        <p class="aide" style="margin-top:8px">Le genre de séance</p>
        <div class="puces deux" role="group" aria-label="Genre de séance">${GENRES.map(g => puce("data-ng", g, majuscule(g), g === n.genre)).join("")}</div>
      </div><div>
        <div class="puces deux" role="group" aria-label="Quelles séances">${puce("data-hab", "oui", "Séances habituelles", n.habituel)}${puce("data-hab", "non", "Mon choix", !n.habituel)}</div>
        ${n.habituel ? `<p class="aide">12 h 00 et 13 h 30 : formule complète et découverte. 15 h 00 et 16 h 00 : formule découverte seule.</p>` : `
        <p class="aide">Les formules</p>
        <div class="puces deux" role="group" aria-label="Formules">${CLES.map(k => puce("data-nf", k, FORMULES[k].court, n.formules.includes(k))).join("")}</div>
        <p class="aide">Les heures (toutes auront ces formules)</p>
        <div class="puces petites" role="group" aria-label="Heures">${n.offertes.map(h => puce("data-nh", h, heure(h), n.heures.includes(h))).join("")}</div>
        <div class="ajout"><label>Une autre heure<input type="time" id="n-autre" value="${esc(n.autre)}"></label><button type="button" class="btn creux" data-a="ajoute-heure">Ajouter</button></div>
        <button type="button" class="lien" data-a="habituelles">Cocher les heures habituelles de ${n.formules.length === 1 ? "cette formule" : "ces formules"}</button>`}
        <div class="champs"><label>Nombre de places par séance<input type="number" id="n-places" inputmode="numeric" min="0" max="${PLACES_MAX}" step="1" value="${esc(n.places)}"></label></div>
        <p class="recap">${nbS ? `Cela fait ${seancesMot(nbS)} ${seul ? "le " + esc(jourLong(n.jour)) : "sur " + ds.length + " jour" + (ds.length > 1 ? "s" : "")}.` : "Rien à créer avec ces choix pour l’instant."}</p>
        <button type="button" class="btn large" data-a="cree" ${occupe ? "disabled" : ""}>${nbS > 1 ? "Créer ces " + seancesMot(nbS) : "Créer la séance"}</button>
      </div></div>`;
  }

  function rend() {
    const garde = cleFocus();
    if (!seances) {
      app.innerHTML = erreur
        ? `<h1>Le calendrier ne s’ouvre pas</h1><p class="msg non" role="alert"><span>${esc(erreur)}</span></p><div class="actions"><button type="button" class="btn" data-a="ouvre">Réessayer</button><button type="button" class="btn creux" data-a="recharge">Recharger la page</button></div>`
        : `<p class="charge">Lecture du calendrier…</p>`;
      return;
    }
    const auj = ici().jour, ms = moisMontres();
    const [an, mo] = etat.mois.split("-").map(Number), nbJ = new Date(Date.UTC(an, mo, 0)).getUTCDate(), decal = (new Date(Date.UTC(an, mo - 1, 1)).getUTCDay() + 6) % 7;
    const jour = n => `${etat.mois}-${String(n).padStart(2, "0")}`;
    const ss = etat.jour ? duJour(etat.jour) : [];
    if (etat.seance != null && !ss.some(s => s.id === etat.seance)) { etat.seance = null; modif = null; }
    const s = seance(etat.seance);
    const resas = ss.flatMap(x => x.reservations.map(r => ({ r, s: x })));
    const vives = resas.filter(x => x.r.active), mortes = resas.filter(x => !x.r.active);
    const aRendre = seances.flatMap(x => x.reservations.filter(sansPlace).map(r => ({ r, s: x })));
    const blocages = seances.filter(x => x.jour >= auj).flatMap(x => x.reservations.filter(r => r.statut === "bloquee").map(r => ({ r, s: x })));
    app.innerHTML = `
      <h1>Le calendrier du gérant</h1>
      <p class="intro">Voir les séances et les réservations, bloquer les places vendues ailleurs (GetYourGuide, Booking, téléphone…), créer et modifier les séances. Tout ce qui change ici change aussitôt sur le site.</p>
      <div class="avis">
        ${message ? `<p class="msg ${message.ok ? "ok" : "non"}" role="${message.ok ? "status" : "alert"}"><span>${esc(message.texte)}</span><button type="button" data-a="ferme" aria-label="Fermer ce message">×</button></p>` : ""}
        ${occupe ? `<p class="charge" role="status">${esc(occupe)}</p>` : ""}
      </div>
      ${aRendre.length ? `<section class="chap" id="a-rendre"><header class="chap-tete"><span class="chap-num">!</span><h2>À rembourser</h2></header>
        <p class="msg non" role="alert"><span>${aRendre.length > 1 ? `${aRendre.length} clients ont payé` : "Un client a payé"} alors que ${aRendre.length > 1 ? "leurs" : "ses"} places n’étaient plus gardées, et il n’en restait plus assez à la séance. ${aRendre.length > 1 ? "Ils n’ont" : "Il n’a"} pas de place : remboursez${aRendre.length > 1 ? "-les" : "-le"}, ou appelez${aRendre.length > 1 ? "-les" : "-le"} d’abord pour proposer une autre séance.</span></p>
        <ul class="liste">${aRendre.map(x => ligne(x.r, x.s, true)).join("")}</ul>
      </section>` : ""}
      <div class="plan">
        <div class="gauche">
          <section class="chap"><header class="chap-tete"><span class="chap-num">I</span><h2>Le jour</h2></header>
            <div class="mois" role="group" aria-label="Mois">${ms.map(m => puce("data-mois", m, moisCourt(m), m === etat.mois)).join("")}</div>
            <div class="cal">
              <p class="cal-titre">${esc(moisLong(etat.mois))}</p>
              <div class="noms" aria-hidden="true">${SEMAINE.map(n => `<span>${n}</span>`).join("")}</div>
              <div class="grille">${'<span class="vide">.</span>'.repeat(decal)}${[...Array(nbJ)].map((_, i) => rendCase(jour(i + 1), auj)).join("")}${'<span class="vide">.</span>'.repeat((7 - (decal + nbJ) % 7) % 7)}</div>
            </div>
            <ul class="legende"><li><i class="pt c"></i>Formule complète</li><li><i class="pt d"></i>Formule découverte</li><li><i class="pt b"></i>Places bloquées</li><li><i class="pt plein"></i>Complet</li><li><i class="pt f"></i>Séance fermée</li></ul>
            ${seances.length ? "" : `<p class="note">Aucune séance pour l’instant : créez-les plus bas, dans « Créer des séances ».</p>`}
          </section>
        </div>
        <div class="droite">
          <section class="chap"><header class="chap-tete"><span class="chap-num">II</span><h2>Les séances</h2></header>
            ${!etat.jour ? `<p class="vide-txt">Touchez un jour dans le calendrier pour voir ses séances.</p>` : `
            <p class="jour-titre">${esc(jourLong(etat.jour))}</p>
            ${ss.length ? `<div class="heures">${ss.map(rendSeance).join("")}</div>` : `<p class="vide-txt">Pas de séance ce jour-là.</p>`}
            <p class="sous"><button type="button" class="lien" data-a="ajoute-jour">Ajouter une séance ce jour-là</button></p>`}
          </section>
          ${s ? `
          <section class="chap"><header class="chap-tete"><span class="chap-num">III</span><h2>La séance de ${heure(s.heure)}</h2></header>
            <div class="puces deux" role="group" aria-label="Que faire">${puce("data-volet", "bloquer", "Bloquer des places", etat.volet === "bloquer")}${puce("data-volet", "modifier", "Modifier la séance", etat.volet === "modifier")}</div>
            ${etat.volet === "modifier" ? rendModifier(s) : rendBloquer(s)}
          </section>` : ""}
          ${etat.jour && ss.length ? `<section class="chap"><header class="chap-tete"><span class="chap-num">${s ? "IV" : "III"}</span><h2>Les réservations du jour</h2></header>
            ${vives.length ? `<ul class="liste">${vives.map(x => ligne(x.r, x.s)).join("")}</ul>` : `<p class="vide-txt">Aucune réservation ni place bloquée ce jour-là.</p>`}
            ${mortes.length ? `<details><summary>Annulées, rendues ou abandonnées (${mortes.length})</summary><ul class="liste">${mortes.map(x => ligne(x.r, x.s)).join("")}</ul></details>` : ""}
          </section>` : ""}
        </div>
      </div>
      <section class="chap" id="creer"><header class="chap-tete"><span class="chap-num">✦</span><h2>Créer des séances</h2></header>
        ${rendCreer()}
      </section>
      <section class="chap bas"><header class="chap-tete"><span class="chap-num">✦</span><h2>Toutes les places bloquées</h2></header>
        ${blocages.length ? `<ul class="liste">${blocages.map(x => ligne(x.r, x.s, true)).join("")}</ul>` : `<p class="vide-txt">Aucune place bloquée à venir.</p>`}
      </section>
      <footer class="pied"><span>Séances du ${esc(jourCourt(debut))} au ${esc(jourCourt(fin))}</span><span><button type="button" class="lien" data-a="ouvre">Relire le calendrier</button></span></footer>`;
    if (garde) { const e = trouve(garde); if (e) e.focus({ preventScroll: true }); }
  }
  /* après chaque nouvel affichage, on remet le curseur sur le bouton ou le champ où il était (pour le clavier) */
  function cleFocus() {
    const e = document.activeElement; if (!e || !app.contains(e)) return null;
    if (e.id) return "#" + e.id;
    const d = Object.entries(e.dataset); if (!d.length) return null;
    return e.tagName.toLowerCase() + d.map(([k, v]) => `[data-${k.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}="${CSS.escape(v)}"]`).join("");
  }
  const trouve = s => { try { return $(s, app); } catch (e) { return null; } };

  /* ---------- les gestes ---------- */
  const bascule2 = (liste, v) => { const i = liste.indexOf(v); if (i < 0) liste.push(v); else liste.splice(i, 1); };
  app.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.a === "ouvre") { message = null; return ouvre(); }
    if (d.a === "recharge") return location.reload();
    if (d.a === "ferme") { message = null; return rend(); }
    if (occupe) return;
    if (d.a === "bloque") return bloque();
    if (d.a === "enregistre") return enregistre();
    if (d.a === "bascule") return bascule();
    if (d.a === "supprime") return supprime();
    if (d.a === "cree") return cree();
    if (d.rendre) return rends(Number(d.rendre));
    if (d.annuler) return annule(Number(d.annuler));
    if (d.a === "ajoute-jour") { neuf.portee = "jour"; neuf.jour = etat.jour; rend(); return $("#creer")?.scrollIntoView({ behavior: doux(), block: "start" }); }
    if (d.a === "ajoute-heure") {
      const m = /^(\d{2}):(\d{2})$/.exec(neuf.autre); if (!m) return dis(false, "Écrivez d’abord l’heure à ajouter.");
      const h = Number(m[1]) * 60 + Number(m[2]);
      if (!neuf.offertes.includes(h)) { neuf.offertes.push(h); neuf.offertes.sort((x, y) => x - y); }
      if (!neuf.heures.includes(h)) neuf.heures.push(h);
      neuf.autre = "";
    }
    else if (d.a === "habituelles") { const f = CLES.filter(k => neuf.formules.includes(k)); neuf.heures = f.length ? HEURES_DE[f[0]].filter(h => f.every(k => HEURES_DE[k].includes(h))) : []; }
    else if (d.mois) { etat.mois = d.mois; if (etat.jour && !etat.jour.startsWith(d.mois)) { etat.jour = etat.seance = null; modif = null; } }
    else if (d.j) { etat.jour = d.j; etat.seance = null; modif = null; etat.tout = false; }
    else if (d.s) { etat.seance = etat.seance === Number(d.s) ? null : Number(d.s); modif = null; etat.tout = false; etat.volet = "bloquer"; }
    else if (d.volet) etat.volet = d.volet;
    else if (d.o) etat.origine = d.o;
    else if (d.pas) etat.nb += Number(d.pas);
    else if (d.mf && modif) bascule2(modif.formules, d.mf);
    else if (d.mg && modif) modif.genre = d.mg;
    else if (d.portee) neuf.portee = d.portee;
    else if (d.sem) bascule2(neuf.jours, Number(d.sem));
    else if (d.hab) neuf.habituel = d.hab === "oui";
    else if (d.nf) bascule2(neuf.formules, d.nf);
    else if (d.nh) bascule2(neuf.heures, Number(d.nh));
    else if (d.ng) neuf.genre = d.ng;
    else return;
    rend();
    if (d.j && matchMedia("(max-width:919px)").matches) $(".droite")?.scrollIntoView({ behavior: doux(), block: "start" });
  });
  /* ce qu'on écrit est gardé sans réafficher la page (le clavier resterait sinon fermé à chaque lettre) */
  app.addEventListener("input", e => {
    const t = e.target;
    if (t.id === "ref") etat.ref = t.value;
    else if (t.id === "m-places" && modif) modif.places = t.value;
    else if (t.id === "n-places") neuf.places = t.value;
    else if (t.id === "n-autre") neuf.autre = t.value;
  });
  app.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "tout") etat.tout = t.checked;
    else if (t.id === "n-de") { neuf.de = t.value; if (neuf.a && neuf.de && neuf.a < neuf.de) neuf.a = neuf.de; }
    else if (t.id === "n-a") neuf.a = t.value;
    else if (t.id === "n-jour") neuf.jour = t.value;
    else return;
    rend();
  });

  ouvre();
})();

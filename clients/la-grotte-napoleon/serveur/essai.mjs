/* La Grotte Napoléon : essai de l'API contre « wrangler dev » en local (voir LISEZMOI.md).

     node essai.mjs
     URL_ESSAI=http://localhost:8791 URL_FERME=http://localhost:8792 node essai.mjs

   URL_ESSAI : le serveur lancé avec wrangler.essai.jsonc (ESSAI_LOCAL = "oui").
   URL_FERME (facultatif) : un second serveur lancé avec « --var ESSAI_LOCAL:non », pour vérifier que la gestion y est fermée.
   Le script s'arrête en erreur au premier échec. Il nettoie ses séances au début et à la fin : on peut le relancer. */
import { verifierJeton } from "./worker.js";

const URL_ESSAI = (process.env.URL_ESSAI || "http://localhost:8791").replace(/\/$/, "");
const URL_FERME = (process.env.URL_FERME || "").replace(/\/$/, "");
const DE = "2031-06-02", A = "2031-06-08";      // une semaine d'essai, du lundi au dimanche, loin dans le futur
const AUJOURDHUI = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

let reussis = 0;
function verifier(condition, quoi, detail) {
  if (condition) { reussis++; console.log("  ok    " + quoi); return; }
  console.error("  ÉCHEC " + quoi + (detail !== undefined ? "\n        reçu : " + JSON.stringify(detail) : ""));
  console.error(`\nBilan : ${reussis} vérifications réussies, puis 1 échec. Essai arrêté.`);
  process.exit(1);
}
const titre = (t) => console.log("\n" + t);

async function appel(methode, chemin, corps, { base = URL_ESSAI, entetes = {}, brut } = {}) {
  const r = await fetch(base + chemin, {
    method: methode,
    headers: { ...(corps !== undefined || brut !== undefined ? { "Content-Type": "application/json" } : {}), ...entetes },
    body: brut !== undefined ? brut : corps !== undefined ? JSON.stringify(corps) : undefined,
  });
  let d = null;
  const t = await r.text();
  try { d = JSON.parse(t); } catch { d = t; }
  return { code: r.status, d, entetes: r.headers };
}

const client = (plus) => ({ formule: "complete", adultes: 2, enfants: 0, petits: 0, nom: "Essai Local", email: "essai@example.com", telephone: "+33 6 00 00 00 00", langue: "fr", ...plus });
const reserver = (plus) => appel("POST", "/api/reservations", client(plus));
async function libres(id) {
  const r = await appel("GET", `/api/gestion/periode?de=${DE}&a=${A}`);
  return r.d.seances.find((s) => s.id === id)?.libres;
}

async function nettoyer() {
  for (const [de, a] of [[DE, A], [AUJOURDHUI, AUJOURDHUI]]) {
    const r = await appel("GET", `/api/gestion/periode?de=${de}&a=${a}`);
    if (r.code !== 200) throw new Error("Lecture de la gestion impossible : " + JSON.stringify(r.d));
    for (const s of r.d.seances) {
      if (de === AUJOURDHUI && s.heure !== 0) continue;      // on ne touche qu'à la séance d'essai de minuit
      for (const x of s.reservations) {
        if (x.statut === "bloquee") await appel("DELETE", `/api/gestion/blocages/${x.id}`);
        else if (x.statut !== "annulee") await appel("POST", `/api/gestion/reservations/${x.id}/annuler`, {});
      }
      await appel("DELETE", `/api/gestion/seances/${s.id}`);
    }
  }
}

// ---------- 1. le jeton Cloudflare Access (sans serveur : la fonction du Worker, avec de fausses clés) ----------
async function essaiJeton() {
  titre("1. Jeton Cloudflare Access (fonction verifierJeton, clés fabriquées pour l'essai)");
  const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
  const algo = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  const bonne = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]);
  const autre = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", bonne.publicKey);
  let lectures = 0;
  const chercher = async (adresse) => {
    lectures++;
    if (adresse !== "https://equipe-essai.cloudflareaccess.com/cdn-cgi/access/certs") return new Response("non", { status: 404 });
    return Response.json({ keys: [{ kid: "cle-1", kty: "RSA", alg: "RS256", use: "sig", n: jwk.n, e: jwk.e }] });
  };
  const env = { ACCES_EQUIPE: "equipe-essai", ACCES_AUD: "aud-essai" };
  const t = Math.floor(Date.now() / 1000);
  const base = { iss: "https://equipe-essai.cloudflareaccess.com", aud: ["aud-essai"], exp: t + 600, iat: t, nbf: t, email: "gerant@example.com" };
  async function jeton(contenu, { cle = bonne, entete = { alg: "RS256", kid: "cle-1", typ: "JWT" } } = {}) {
    const debut = b64(entete) + "." + b64(contenu);
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cle.privateKey, new TextEncoder().encode(debut));
    return debut + "." + Buffer.from(sig).toString("base64url");
  }
  const refuse = async (j, e = env) => { try { await verifierJeton(j, e, chercher); return false; } catch { return true; } };

  const bon = await jeton(base);
  const lu = await verifierJeton(bon, env, chercher).catch((e) => e.message);
  verifier(lu && lu.email === "gerant@example.com", "un bon jeton est accepté", lu);
  await verifierJeton(bon, env, chercher);
  verifier(lectures === 1, "les clés sont gardées en mémoire (une seule lecture pour deux jetons)", lectures);
  verifier(await refuse(await jeton({ ...base, exp: t - 10 })), "jeton expiré refusé");
  verifier(await refuse(await jeton({ ...base, aud: ["autre-application"] })), "jeton d'une autre application (aud) refusé");
  verifier(await refuse(await jeton({ ...base, iss: "https://ailleurs.cloudflareaccess.com" })), "jeton d'une autre équipe (iss) refusé");
  verifier(await refuse(await jeton(base, { cle: autre })), "jeton signé avec une autre clé refusé");
  const [e1, , s1] = bon.split(".");
  verifier(await refuse(e1 + "." + b64({ ...base, email: "pirate@example.com" }) + "." + s1), "contenu modifié après signature refusé");
  verifier(await refuse(b64({ alg: "none", kid: "cle-1" }) + "." + b64(base) + "."), "jeton sans signature (alg none) refusé");
  verifier(await refuse(await jeton(base, { entete: { alg: "HS256", kid: "cle-1" } })), "autre type de signature (HS256) refusé");
  verifier(await refuse(await jeton(base, { entete: { alg: "RS256", kid: "inconnue" } })), "clé inconnue refusée");
  verifier(await refuse("n'importe quoi"), "texte quelconque refusé");
  verifier(await refuse(bon, { ACCES_EQUIPE: "equipe-essai" }), "sans ACCES_AUD : refusé");
  verifier(await refuse(bon, { ACCES_EQUIPE: "pirate.example.com/x?", ACCES_AUD: "aud-essai" }), "nom d'équipe bizarre refusé");
}

// ---------- 2. l'API ----------
async function essaiApi() {
  await nettoyer();

  titre("2. Séances en série (gérant)");
  let r = await appel("POST", "/api/gestion/seances", { de: DE, a: A, jours: [1, 3, 5], heures: [720, 810], formules: ["complete", "decouverte"], genre: "normale", places: 30 });
  verifier(r.code === 201 && r.d.creees === 6 && r.d.deja_la === 0, "lundi, mercredi, vendredi à 12 h et 13 h 30 : 6 séances créées", r);
  r = await appel("POST", "/api/gestion/seances", { de: DE, a: A, jours: [1, 3, 5, 7], heures: [720], formules: ["complete", "decouverte"] });
  verifier(r.code === 201 && r.d.creees === 1 && r.d.deja_la === 3, "relancer la série ne double rien (1 nouvelle le dimanche, 3 déjà là)", r);
  r = await appel("POST", "/api/gestion/seances", { de: DE, a: "2033-01-01", heures: [720], formules: ["complete"] });
  verifier(r.code === 400, "période de plus de 400 jours refusée", r);
  r = await appel("POST", "/api/gestion/seances", { de: DE, a: A, heures: [720], formules: ["brunch"] });
  verifier(r.code === 400, "formule inconnue refusée", r);
  r = await appel("POST", "/api/gestion/seances", { de: AUJOURDHUI, a: AUJOURDHUI, heures: [0], formules: ["complete"], genre: "essai" });
  verifier(r.code === 201 && r.d.creees === 1, "une séance aujourd'hui à minuit (donc déjà passée) pour la suite", r);

  titre("3. Lecture publique");
  r = await appel("GET", `/api/seances?de=${DE}&a=${A}`);
  const S = r.d.seances || [];
  verifier(r.code === 200 && S.length === 7 && S.every((s) => s.libres === 30 && s.places === 30), "7 séances ouvertes, 30 places libres chacune", r.d);
  verifier(S[0].jour === DE && S[0].heure === 720 && S[0].formules.join() === "complete,decouverte", "première séance : lundi 12 h, deux formules", S[0]);
  const cache = r.entetes.get("cache-control") || "", age = Number((/max-age=(\d+)/.exec(cache) || [])[1]);
  verifier(age > 0 && age <= 60, "cache court (" + cache + ")", cache);
  verifier(!/nom|email|telephone/.test(JSON.stringify(r.d)), "aucune donnée personnelle dans la réponse publique");
  r = await appel("GET", `/api/seances?de=${AUJOURDHUI}&a=${AUJOURDHUI}`);
  verifier(r.code === 200 && !r.d.seances.some((s) => s.heure === 0), "la séance déjà passée n'est pas montrée", r.d);
  r = await appel("GET", "/api/seances?de=2031-13-45");
  verifier(r.code === 400, "date fausse refusée", r);
  r = await appel("GET", "/api/seances?de=2031-01-01&a=2032-12-31");
  verifier(r.code === 400, "période de plus de 400 jours refusée", r);
  const [s1, s2, s3, s4, s5, s6] = S.map((s) => s.id);

  titre("4. Réservation (public)");
  r = await reserver({ seance_id: s1, adultes: 2, enfants: 1, petits: 1, montant: 1 });
  const resa1 = r.d.reservation;
  verifier(r.code === 201 && resa1.statut === "attente" && r.d.paiement === "a-brancher", "réservation créée en « attente », paiement « a-brancher »", r);
  verifier(resa1.montant === 2 * 4800 + 3000, "formule complète, 2 adultes + 1 enfant + 1 petit : 126 € (prix calculé par le serveur, celui envoyé est ignoré)", resa1);
  const reste = resa1.expire - Math.floor(Date.now() / 1000);
  verifier(reste > 14 * 60 && reste <= 15 * 60, "les places sont gardées 15 minutes", reste);
  r = await reserver({ seance_id: s1, formule: "decouverte", adultes: 3, enfants: 1, petits: 1 });
  verifier(r.code === 201 && r.d.reservation.montant === 4 * 1500, "formule découverte, 3 adultes + 1 enfant + 1 petit : 60 €", r);
  verifier((await libres(s1)) === 21, "places communes aux deux formules : 30 − 4 − 5 = 21 libres");
  for (const [plus, quoi] of [
    [{ email: "pas-une-adresse" }, "e-mail faux"],
    [{ nom: "" }, "nom vide"],
    [{ nom: "<script>alert(1)</script>" }, "nom avec des balises"],
    [{ telephone: "abc" }, "téléphone faux"],
    [{ adultes: 0, enfants: 2 }, "enfants sans adulte"],
    [{ adultes: 1.5 }, "nombre à virgule"],
    [{ adultes: -1 }, "nombre négatif"],
    [{ adultes: "2" }, "nombre écrit en texte"],
    [{ formule: "gratuite" }, "formule inconnue"],
    [{ langue: "xx" }, "langue inconnue"],
  ]) {
    r = await reserver({ seance_id: s1, ...plus });
    verifier(r.code === 400 && typeof r.d.erreur === "string", quoi + " : refusé (400)", r);
  }
  r = await reserver({ seance_id: 999999999 });
  verifier(r.code === 404, "séance inconnue : 404", r);
  verifier((await libres(s1)) === 21, "les demandes refusées n'ont pris aucune place");
  const passee = (await appel("GET", `/api/gestion/periode?de=${AUJOURDHUI}&a=${AUJOURDHUI}`)).d.seances.find((s) => s.heure === 0);
  r = await reserver({ seance_id: passee.id });
  verifier(r.code === 409 && /passée/.test(r.d.erreur), "séance déjà passée : refusée", r);

  titre("5. Dépassement de capacité");
  r = await reserver({ seance_id: s1, adultes: 22 });
  verifier(r.code === 409 && r.d.libres === 21, "22 personnes pour 21 places : refusé (409), le message dit ce qui reste", r);
  r = await reserver({ seance_id: s1, adultes: 21 });
  verifier(r.code === 201, "21 personnes pour 21 places : accepté", r);
  r = await reserver({ seance_id: s1, adultes: 1 });
  verifier(r.code === 409 && /complète/.test(r.d.erreur), "séance pleine : une personne de plus est refusée", r);
  r = await appel("GET", `/api/seances?de=${DE}&a=${DE}`);
  verifier(r.d.seances.find((s) => s.id === s1).libres === 0, "le public voit 0 place libre");

  titre("6. Demandes simultanées pour les dernières places");
  r = await appel("POST", "/api/gestion/blocages", { seance_id: s2, origine: "getyourguide", personnes: 28, reference: "GYG-ESSAI-1" });
  verifier(r.code === 201 && r.d.blocage.personnes === 28, "blocage de 28 places (GetYourGuide) : il en reste 2", r);
  let deux = await Promise.all([reserver({ seance_id: s2, adultes: 2, nom: "Client A" }), reserver({ seance_id: s2, adultes: 2, nom: "Client B" })]);
  let codes = deux.map((x) => x.code).sort().join();
  verifier(codes === "201,409", "deux demandes de 2 places en même temps : une seule passe (" + codes + ")", deux);
  verifier((await libres(s2)) === 0, "il reste 0 place, pas −2");
  r = await appel("POST", "/api/gestion/blocages", { seance_id: s3, origine: "telephone", personnes: 27 });
  const douze = await Promise.all(Array.from({ length: 12 }, (_, i) => reserver({ seance_id: s3, adultes: 1, nom: "Client " + (i + 1) })));
  const passees = douze.filter((x) => x.code === 201).length, refusees = douze.filter((x) => x.code === 409).length;
  verifier(passees === 3 && refusees === 9, `douze demandes d'une place en même temps pour 3 places : ${passees} passent, ${refusees} refusées`, douze.map((x) => x.code));
  verifier((await libres(s3)) === 0, "il reste 0 place");

  titre("7. Blocage « toute la séance » et retrait");
  r = await reserver({ seance_id: s4, adultes: 4 });
  const resa4 = r.d.reservation;
  r = await appel("POST", "/api/gestion/blocages", { seance_id: s4, origine: "groupe", toute: true, reference: "Privatisation essai" });
  const bloc4 = r.d.blocage;
  verifier(r.code === 201 && bloc4.personnes === 26, "« toute la séance » prend exactement les 26 places restantes", r);
  verifier((await libres(s4)) === 0, "la séance est pleine");
  r = await appel("POST", "/api/gestion/blocages", { seance_id: s4, origine: "groupe", toute: true });
  verifier(r.code === 409, "bloquer une séance déjà pleine : refusé", r);
  r = await appel("POST", "/api/gestion/blocages", { seance_id: s5, origine: "booking", personnes: 31 });
  verifier(r.code === 409 && r.d.libres === 30, "bloquer 31 places sur 30 : refusé", r);
  r = await appel("POST", "/api/gestion/blocages", { seance_id: s5, origine: "site", personnes: 2 });
  verifier(r.code === 400, "un blocage ne peut pas avoir l'origine « site »", r);
  r = await appel("DELETE", `/api/gestion/blocages/${resa4.id}`);
  verifier(r.code === 409, "« retirer un blocage » refuse de toucher à une réservation de client", r);
  r = await appel("POST", `/api/gestion/reservations/${bloc4.id}/annuler`, {});
  verifier(r.code === 409, "« annuler une réservation » refuse de toucher à un blocage", r);
  r = await appel("DELETE", `/api/gestion/blocages/${bloc4.id}`);
  verifier(r.code === 200 && (await libres(s4)) === 26, "blocage retiré : 26 places libres à nouveau", r);
  r = await appel("DELETE", `/api/gestion/blocages/${bloc4.id}`);
  verifier(r.code === 409, "retirer deux fois le même blocage : refusé", r);
  r = await appel("POST", `/api/gestion/reservations/${resa4.id}/annuler`, {});
  verifier(r.code === 200 && (await libres(s4)) === 30, "réservation annulée : 30 places libres", r);
  r = await appel("GET", `/api/gestion/periode?de=${DE}&a=${A}`);
  const vue2 = r.d.seances.find((s) => s.id === s2);
  verifier(vue2.reservations.some((x) => x.origine === "getyourguide" && x.reference === "GYG-ESSAI-1" && x.statut === "bloquee")
    && vue2.reservations.some((x) => /^Client [AB]$/.test(x.nom) && x.email === "essai@example.com"), "le gérant voit les blocages (origine, note) et les noms des clients", vue2);

  titre("8. Expiration d'une réservation « attente »");
  r = await reserver({ seance_id: s5, adultes: 30 });
  const resa5 = r.d.reservation;
  verifier(r.code === 201 && (await libres(s5)) === 0, "un panier de 30 places remplit la séance", r);
  r = await appel("POST", `/api/gestion/essai/expirer/${resa5.id}`, {});
  verifier(r.code === 200 && r.d.expiree === resa5.id, "(aide d'essai) le panier est vieilli de 15 minutes", r);
  verifier((await libres(s5)) === 30, "panier expiré : les 30 places sont rendues");
  r = await appel("GET", `/api/gestion/periode?de=${DE}&a=${A}`);
  const vieille = r.d.seances.find((s) => s.id === s5).reservations.find((x) => x.id === resa5.id);
  verifier(vieille.statut === "attente" && vieille.active === false, "le gérant la voit comme inactive", vieille);
  r = await reserver({ seance_id: s5, adultes: 30, nom: "Client Suivant" });
  verifier(r.code === 201, "un autre client peut prendre les places rendues", r);

  titre("9. Modifier, fermer, supprimer une séance (gérant)");
  r = await appel("PATCH", `/api/gestion/seances/${s5}`, { places: 20 });
  verifier(r.code === 409 && r.d.prises === 30, "descendre à 20 places quand 30 sont prises : refusé", r);
  r = await appel("PATCH", `/api/gestion/seances/${s6}`, { places: 12, genre: "soir", formules: ["complete"] });
  verifier(r.code === 200 && r.d.seance.places === 12 && r.d.seance.genre === "soir" && r.d.seance.formules.join() === "complete", "séance modifiée : 12 places, genre « soir », formule complète seule", r);
  r = await reserver({ seance_id: s6, formule: "decouverte" });
  verifier(r.code === 409 && /formule/.test(r.d.erreur), "réserver une formule que la séance ne propose pas : refusé", r);
  r = await reserver({ seance_id: s6, adultes: 13 });
  verifier(r.code === 409 && r.d.libres === 12, "13 personnes pour une séance de 12 places : refusé", r);
  r = await appel("PATCH", `/api/gestion/seances/${s6}`, { ouverte: false });
  verifier(r.code === 200 && r.d.seance.ouverte === false, "séance fermée", r);
  r = await appel("GET", `/api/seances?de=${DE}&a=${A}`);
  verifier(!r.d.seances.some((s) => s.id === s6), "la séance fermée n'est plus montrée au public");
  r = await reserver({ seance_id: s6 });
  verifier(r.code === 404, "réserver une séance fermée : refusé", r);
  r = await appel("PATCH", `/api/gestion/seances/999999999`, { ouverte: false });
  verifier(r.code === 404, "modifier une séance inconnue : 404", r);
  r = await appel("DELETE", `/api/gestion/seances/${s5}`);
  verifier(r.code === 409, "supprimer une séance qui a une réservation active : refusé", r);
  r = await appel("DELETE", `/api/gestion/seances/${s4}`);
  verifier(r.code === 200, "supprimer une séance qui n'a que des réservations annulées : accepté", r);
  r = await appel("DELETE", `/api/gestion/seances/${s4}`);
  verifier(r.code === 404, "la supprimer une seconde fois : 404", r);

  titre("10. Garde-fous");
  r = await appel("PUT", "/api/seances", {});
  verifier(r.code === 405 && r.entetes.get("allow") === "GET", "méthode inconnue sur /api/seances : 405", r);
  r = await appel("GET", "/api/reservations");
  verifier(r.code === 405, "GET sur /api/reservations : 405 (aucune lecture publique des réservations)", r);
  r = await appel("PUT", `/api/gestion/seances/${s5}`, {});
  verifier(r.code === 405, "méthode inconnue côté gérant : 405", r);
  r = await appel("GET", "/api/inconnu");
  verifier(r.code === 404, "adresse inconnue sous /api : 404", r);
  r = await appel("GET", "/index.html");
  verifier(r.code === 404, "hors de /api, sans fichiers branchés : 404", r);
  r = await appel("POST", "/api/reservations", client({ seance_id: s5 }), { entetes: { Origin: "https://ailleurs.example" } });
  verifier(r.code === 403, "demande venue d'un autre site (Origin) : refusée", r);
  r = await appel("GET", `/api/seances?de=${DE}&a=${A}`, undefined, { entetes: { Origin: "https://ailleurs.example" } });
  verifier(!r.entetes.get("access-control-allow-origin"), "aucun en-tête CORS");
  r = await appel("POST", "/api/reservations", undefined, { brut: JSON.stringify(client({ seance_id: s5, nom: "x".repeat(6000) })) });
  verifier(r.code === 413, "envoi trop gros : 413", r);
  r = await appel("POST", "/api/reservations", undefined, { brut: "{pas du json" });
  verifier(r.code === 400, "JSON illisible : 400", r);
  r = await appel("POST", "/api/reservations", undefined, { brut: JSON.stringify(client({ seance_id: s5 })), entetes: { "Content-Type": "text/plain" } });
  verifier(r.code === 415, "envoi qui n'est pas du JSON : 415", r);
  r = await reserver({ seance_id: `${s5} OR 1=1` });
  verifier(r.code === 400, "tentative d'injection dans seance_id : refusée", r);
  r = await appel("GET", `/api/seances?de=${DE}&a=${A}'%20OR%201=1--`);
  verifier(r.code === 400, "tentative d'injection dans les dates : refusée", r);

  await nettoyer();
  r = await appel("GET", `/api/gestion/periode?de=${DE}&a=${A}`);
  verifier(r.code === 200 && r.d.seances.length === 0, "ménage fait : plus aucune séance d'essai");
}

// ---------- 3. la gestion fermée quand ESSAI_LOCAL n'est pas là ----------
async function essaiFerme() {
  titre("11. Accès gérant sans ESSAI_LOCAL ni réglages Access");
  if (!URL_FERME) { console.log("  (sauté : URL_FERME n'est pas donnée)"); return false; }
  const base = URL_FERME;
  let r = await appel("GET", "/api/seances", undefined, { base });
  verifier(r.code === 200, "la lecture publique marche", r);
  for (const [m, chemin] of [["GET", "/api/gestion/periode"], ["POST", "/api/gestion/seances"], ["POST", "/api/gestion/blocages"],
    ["DELETE", "/api/gestion/seances/1"], ["POST", "/api/gestion/essai/expirer/1"], ["GET", "/api/gestion"], ["GET", "/api/gestion/nimporte"]]) {
    r = await appel(m, chemin, m === "POST" ? {} : undefined, { base });
    verifier(r.code === 503, `${m} ${chemin} : refusé (503)`, r);
  }
  r = await appel("GET", "/api/gestion/periode", undefined, { base, entetes: { "Cf-Access-Jwt-Assertion": "a.b.c" } });
  verifier(r.code === 503, "même avec un faux jeton : refusé (503)", r);
  return true;
}

try {
  await essaiJeton();
  await essaiApi();
  const ferme = await essaiFerme();
  console.log(`\nBilan : ${reussis} vérifications réussies, aucun échec.` + (ferme ? "" : " (La partie 11 n'a pas été essayée.)"));
} catch (e) {
  console.error("\nEssai interrompu : " + (e && e.message) + `\nBilan : ${reussis} vérifications réussies avant l'arrêt. Le serveur d'essai est-il lancé sur ${URL_ESSAI} ?`);
  process.exit(1);
}

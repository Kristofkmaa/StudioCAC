/* La Grotte Napoléon : essai de l'API contre « wrangler dev » en local (voir LISEZMOI.md).

     node essai.mjs
     URL_ESSAI=http://localhost:8791 URL_FERME=http://localhost:8792 node essai.mjs

   URL_ESSAI : le serveur lancé avec wrangler.essai.jsonc (ESSAI_LOCAL = "oui"), SANS Stripe.
   URL_FERME (facultatif) : un second serveur lancé avec « --var ESSAI_LOCAL:non », pour vérifier que la gestion y est fermée.
   URL_PAIEMENT (facultatif) : un serveur lancé AVEC les réglages Stripe d'essai (voir LISEZMOI.md) :
     --var STRIPE_CLE:sk_test_factice --var STRIPE_WEBHOOK:whsec_factice --var STRIPE_API:http://127.0.0.1:8812
   Le script lance alors lui-même le faux Stripe (faux-stripe.mjs) sur le port PORT_STRIPE (8812). Aucune vraie clé, aucun vrai paiement.
   SEULEMENT=paiement : ne faire que la partie Stripe.
   Le script s'arrête en erreur au premier échec. Il nettoie ses séances au début et à la fin : on peut le relancer. */
import { verifierJeton, verifierSignatureStripe } from "./worker.js";
import { lancerFauxStripe, signer } from "./faux-stripe.mjs";

const URL_ESSAI = (process.env.URL_ESSAI || "http://localhost:8791").replace(/\/$/, "");
const URL_FERME = (process.env.URL_FERME || "").replace(/\/$/, "");
const URL_PAIEMENT = (process.env.URL_PAIEMENT || "").replace(/\/$/, "");
const PORT_STRIPE = Number(process.env.PORT_STRIPE || 8812);
const CLE_FACTICE = "sk_test_factice", SECRET_FACTICE = "whsec_factice";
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

async function nettoyer(base = URL_ESSAI) {
  const appelIci = appel;
  {
    // (les appels de cette fonction vont au serveur « base »)
  }
  return nettoyerSur(base, appelIci);
}
async function nettoyerSur(base, appelIci) {
  const appel = (m, c, corps) => appelIci(m, c, corps, { base });
  for (const [de, a] of [[DE, A], [AUJOURDHUI, AUJOURDHUI]]) {
    const r = await appel("GET", `/api/gestion/periode?de=${de}&a=${a}`);
    if (r.code !== 200) throw new Error("Lecture de la gestion impossible : " + JSON.stringify(r.d));
    for (const s of r.d.seances) {
      if (de === AUJOURDHUI && s.heure !== 0) continue;      // on ne touche qu'à la séance d'essai de minuit
      for (const x of s.reservations) {
        if (x.statut === "bloquee") await appel("DELETE", `/api/gestion/blocages/${x.id}`);
        else if (x.statut !== "annulee") await appel("POST", `/api/gestion/reservations/${x.id}/annuler`, { sans_remboursement: true });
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
  verifier(resa1.jour === DE && resa1.heure === 720, "la réponse donne aussi le jour et l'heure de la séance", resa1);
  verifier(!("url" in r.d) && !("session" in r.d), "sans Stripe : aucune adresse de paiement dans la réponse", r.d);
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
  r = await appel("GET", `/api/seances?de=${DE}&a=${A}`);
  verifier(r.d.paiement === "a-brancher", "sans STRIPE_CLE : /api/seances annonce « a-brancher »", r.d.paiement);
  r = await appel("POST", "/api/stripe/webhook", { type: "checkout.session.completed" }, { entetes: { "Stripe-Signature": signer("{}", SECRET_FACTICE) } });
  verifier(r.code === 503, "sans STRIPE_WEBHOOK : le webhook répond 503", r);
  r = await appel("POST", "/api/reservations/abandon", { session: "cs_test_" + "a".repeat(30) });
  verifier(r.code === 503, "sans STRIPE_CLE : l'abandon répond 503", r);
  r = await appel("GET", "/api/reservations/etat?session=cs_test_" + "a".repeat(30));
  verifier(r.code === 404, "sans Stripe : l'état d'une session inconnue répond 404 (pas d'erreur 500)", r);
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

// ---------- 4. le paiement Stripe, contre le faux Stripe ----------
async function essaiSignature() {
  titre("12. Signature des messages de Stripe (fonction verifierSignatureStripe)");
  const octets = (t) => new TextEncoder().encode(t);
  const corps = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_test_x" } } });
  const t = Math.floor(Date.now() / 1000);
  const bon = (c, e, s = SECRET_FACTICE, quand) => verifierSignatureStripe(octets(c), e, s, quand);
  verifier(await bon(corps, signer(corps, SECRET_FACTICE, t)), "bonne signature acceptée (l'entrée « v0 » est ignorée)");
  verifier(!(await bon(corps, signer(corps, "whsec_autre", t))), "signée avec un autre secret : refusée");
  verifier(!(await bon(corps.replace("evt_1", "evt_2"), signer(corps, SECRET_FACTICE, t))), "corps modifié après signature : refusé");
  verifier(!(await bon(corps + " ", signer(corps, SECRET_FACTICE, t))), "un seul espace ajouté au corps : refusé");
  verifier(!(await bon(corps, signer(corps, SECRET_FACTICE, t - 301))), "horodatage vieux de plus de 5 minutes : refusé");
  verifier(await bon(corps, signer(corps, SECRET_FACTICE, t - 290)), "horodatage vieux de 4 min 50 : accepté");
  verifier(!(await bon(corps, signer(corps, SECRET_FACTICE, t + 400))), "horodatage dans le futur de plus de 5 minutes : refusé");
  const v1 = /v1=([0-9a-f]+)/.exec(signer(corps, SECRET_FACTICE, t))[1];
  verifier(!(await bon(corps, `t=${t - 1},v1=${v1}`)), "horodatage changé sans resigner : refusé");
  verifier(!(await bon(corps, `t=${t},v0=${v1}`)), "signature rangée sous « v0 » seulement : refusée");
  verifier(await bon(corps, `t=${t},v1=${"ab".repeat(32)},v1=${v1},destination=we_x,payload=abcd`), "deux « v1 » (changement de secret) dont une bonne, entrées inconnues : acceptée");
  verifier(!(await bon(corps, `v1=${v1}`)), "sans horodatage : refusée");
  verifier(!(await bon(corps, "n'importe quoi")) && !(await bon(corps, null)) && !(await bon(corps, signer(corps, SECRET_FACTICE, t), "")), "en-tête absent ou illisible, secret vide : refusés");
}

async function essaiPaiement() {
  if (!URL_PAIEMENT) { console.log("\n13 à 20. Paiement Stripe\n  (sauté : URL_PAIEMENT n'est pas donnée)"); return false; }
  const base = URL_PAIEMENT;
  const ap = (m, chemin, corps, o = {}) => appel(m, chemin, corps, { base, ...o });
  const res = (plus) => ap("POST", "/api/reservations", client({ nom: "Essai un", ...plus }));
  const periode = async () => (await ap("GET", `/api/gestion/periode?de=${DE}&a=${A}`)).d.seances;
  const lib = async (id) => (await periode()).find((s) => s.id === id)?.libres;
  const vue = async (id) => (await periode()).flatMap((s) => s.reservations).find((x) => x.id === id);
  const faux = await lancerFauxStripe({ port: PORT_STRIPE, cle: CLE_FACTICE, secretWebhook: SECRET_FACTICE });
  const dernier = (chemin) => faux.etat.journal.filter((x) => x.chemin === chemin).at(-1);
  const sec = () => Math.floor(Date.now() / 1000);
  try {
    await nettoyer(base);
    let r = await ap("POST", "/api/gestion/seances", { de: DE, a: A, jours: [1, 2, 3, 4, 5, 6, 7], heures: [720], formules: ["complete", "decouverte"], places: 30 });
    verifier(r.code === 201 && r.d.creees === 7, "(préparation) 7 séances d'essai sur le serveur « avec Stripe »", r);
    r = await ap("GET", `/api/seances?de=${DE}&a=${A}`);
    verifier(r.d.paiement === "stripe", "avec STRIPE_CLE : /api/seances annonce « stripe »", r.d.paiement);
    const [s1, s2, s3, s4, s5, s6, s7] = r.d.seances.map((s) => s.id);

    titre("13. Création de la session de paiement");
    let avant = sec();
    r = await res({ seance_id: s1, adultes: 2, enfants: 1, petits: 1, langue: "co", montant: 1 });
    const A1 = r.d.reservation, envoi = dernier("/v1/checkout/sessions");
    verifier(r.code === 201 && r.d.paiement === "stripe" && A1.statut === "attente", "réservation « attente », paiement « stripe »", r);
    verifier(typeof r.d.url === "string" && r.d.url.startsWith(faux.base + "/payer/cs_test_") && r.d.url.endsWith(r.d.session), "la réponse donne l'adresse de la page de paiement", r.d);
    verifier(A1.jour === DE && A1.heure === 720 && A1.montant === 12600, "la réponse donne le jour, l'heure et le total (126 €)", A1);
    verifier(!/sk_test|whsec|Bearer/.test(JSON.stringify(r.d)), "aucune clé dans la réponse");
    let garde = A1.expire - sec();
    verifier(garde > 35 * 60 && garde <= 36 * 60, `les places sont gardées 36 minutes (${garde} s), plus longtemps que la session Stripe`, garde);
    verifier(envoi.methode === "POST" && envoi.entetes.authorization === "Bearer " + CLE_FACTICE, "appel à Stripe : POST, clé dans « Authorization: Bearer »", envoi.entetes.authorization);
    verifier(envoi.entetes["content-type"] === "application/x-www-form-urlencoded", "corps en application/x-www-form-urlencoded", envoi.entetes["content-type"]);
    verifier(new RegExp(`^resa-${A1.id}-\\d{10}$`).test(envoi.entetes["idempotency-key"]), "en-tête Idempotency-Key lié à la réservation (" + envoi.entetes["idempotency-key"] + ")");
    const cree = Number(envoi.entetes["idempotency-key"].split("-")[2]);
    const jourFr = new Intl.DateTimeFormat("fr", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(DE + "T00:00:00Z"));
    const detail = `Séance du ${jourFr} à 12:00 · 1 enfant(s) de moins de 7 ans : gratuit`;
    const attendu = [
      ["mode", "payment"], ["locale", "fr"], ["customer_email", "essai@example.com"],
      ["client_reference_id", String(A1.id)], ["metadata[reservation_id]", String(A1.id)], ["payment_intent_data[metadata][reservation_id]", String(A1.id)],
      ["expires_at", String(cree + 31 * 60)],
      ["success_url", `${base}/reserver?essai&lang=co&retour=ok&session={CHECKOUT_SESSION_ID}`],
      ["cancel_url", `${base}/reserver?essai&lang=co&retour=annule&reservation=${A1.id}`],
      ["line_items[0][quantity]", "2"], ["line_items[0][price_data][currency]", "eur"], ["line_items[0][price_data][unit_amount]", "4800"],
      ["line_items[0][price_data][product_data][name]", "Formule complète · adulte"], ["line_items[0][price_data][product_data][description]", detail],
      ["line_items[1][quantity]", "1"], ["line_items[1][price_data][currency]", "eur"], ["line_items[1][price_data][unit_amount]", "3000"],
      ["line_items[1][price_data][product_data][name]", "Formule complète · enfant de 7 à 12 ans"], ["line_items[1][price_data][product_data][description]", detail],
    ];
    verifier(JSON.stringify(envoi.champs) === JSON.stringify(attendu), "corps exact : mode, langue (corse → fr), e-mail, références, retours, 2 adultes à 48 € et 1 enfant à 30 € (le petit gratuit est rappelé, sans ligne payante)", envoi.champs);
    verifier(cree >= avant && cree <= sec() && Number(Object.fromEntries(envoi.champs).expires_at) - cree === 31 * 60, "expires_at = création + 31 minutes (le faux Stripe refuse moins de 30 minutes, comme le vrai)");
    verifier(faux.session(r.d.session).amount_total === 12600, "total vu par Stripe : 126 €, le « montant: 1 » envoyé par le navigateur est ignoré");
    verifier((await vue(A1.id)).statut === "attente" && (await lib(s1)) === 26, "le gérant la voit « attente », 26 places libres");
    r = await res({ seance_id: s1, formule: "decouverte", adultes: 3, enfants: 0, petits: 0, langue: "en" });
    const B1 = r.d.reservation, envoiB = Object.fromEntries(dernier("/v1/checkout/sessions").champs);
    verifier(r.code === 201 && envoiB.locale === "en" && envoiB["line_items[0][quantity]"] === "3" && envoiB["line_items[0][price_data][unit_amount]"] === "1500"
      && envoiB["line_items[0][price_data][product_data][name]"] === "Discovery experience · per person" && !("line_items[1][quantity]" in envoiB), "découverte, 3 personnes, en anglais : une seule ligne à 15 €", envoiB);

    titre("14. Stripe refuse ou ne répond pas");
    faux.etat.refus = "sessions";
    r = await res({ seance_id: s2, adultes: 5 });
    verifier(r.code === 502 && typeof r.d.erreur === "string" && !/sk_test|refus_simule|Bearer/.test(JSON.stringify(r.d)), "refus de Stripe : 502 et un message clair, sans détail technique ni clé", r);
    let la = (await periode()).find((s) => s.id === s2);
    verifier(la.libres === 30 && la.reservations.length === 1 && la.reservations[0].statut === "annulee", "la réservation est annulée et ses 5 places sont rendues", la);
    faux.etat.refus = "muet";
    avant = Date.now();
    r = await res({ seance_id: s2, adultes: 5 });
    verifier(r.code === 502 && (await lib(s2)) === 30, `Stripe muet : abandon après ${Math.round((Date.now() - avant) / 1000)} s, 502, places rendues`, r);
    r = await res({ seance_id: s2, adultes: 5 });
    verifier(r.code === 201 && (await lib(s2)) === 25, "Stripe répond de nouveau : la réservation suivante passe", r);
    const C2 = r.d;

    titre("15. Webhook : paiement confirmé, signatures refusées, doublons");
    const sA = faux.session((await ap("GET", "/api/gestion/periode?de=" + DE + "&a=" + A), r = await res({ seance_id: s3, adultes: 2 }), r.d.session));
    const A3 = r.d.reservation;
    const poster = (corps, entetes) => fetch(base + "/api/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", ...entetes }, body: corps }).then(async (x) => ({ code: x.status, d: await x.json().catch(() => null) }));
    faux.payer(sA);
    const corpsA = JSON.stringify({ id: "evt_essai_A", object: "event", type: "checkout.session.completed", data: { object: { ...sA, url: null } } });
    r = await poster(corpsA, { "Stripe-Signature": signer(corpsA, "whsec_pirate") });
    verifier(r.code === 400 && (await vue(A3.id)).statut === "attente", "signée avec un autre secret : 400, la réservation reste « attente »", r);
    r = await poster(corpsA, { "Stripe-Signature": signer(corpsA, SECRET_FACTICE, sec() - 600) });
    verifier(r.code === 400 && (await vue(A3.id)).statut === "attente", "bonne signature mais vieille de 10 minutes : 400", r);
    r = await poster(corpsA.replace('"amount_total":9600', '"amount_total":1'), { "Stripe-Signature": signer(corpsA, SECRET_FACTICE) });
    verifier(r.code === 400 && (await vue(A3.id)).statut === "attente", "corps modifié après signature : 400", r);
    r = await poster(corpsA, {});
    verifier(r.code === 400, "sans en-tête Stripe-Signature : 400", r);
    r = await ap("GET", "/api/stripe/webhook");
    verifier(r.code === 405, "GET sur le webhook : 405", r);
    const impaye = JSON.stringify({ id: "evt_essai_U", type: "checkout.session.completed", data: { object: { ...sA, payment_status: "unpaid" } } });
    r = await poster(impaye, { "Stripe-Signature": signer(impaye, SECRET_FACTICE) });
    verifier(r.code === 200 && r.d.traite === "ignore" && (await vue(A3.id)).statut === "attente", "session terminée mais pas encore payée (« unpaid ») : 200, rien ne change", r);
    const autre = JSON.stringify({ id: "evt_essai_X", type: "customer.created", data: { object: { id: "cus_x", object: "customer" } } });
    r = await poster(autre, { "Stripe-Signature": signer(autre, SECRET_FACTICE) });
    verifier(r.code === 200 && r.d.traite === "ignore", "événement qui ne nous sert pas, bien signé : 200 quand même", r);
    const etranger = JSON.stringify({ id: "evt_essai_E", type: "checkout.session.completed", data: { object: { ...sA, id: "cs_test_pasanous0000000000" } } });
    r = await poster(etranger, { "Stripe-Signature": signer(etranger, SECRET_FACTICE) });
    verifier(r.code === 200 && r.d.traite === "inconnue", "session qui n'est pas à nous : 200, ignorée", r);
    r = await poster(corpsA, { "Stripe-Signature": signer(corpsA, SECRET_FACTICE), Origin: "https://stripe.example" });
    verifier(r.code === 200 && r.d.traite === "payee", "bonne signature (sans contrôle d'origine) : 200, « payee »", r);
    la = await vue(A3.id);
    verifier(la.statut === "payee" && la.paye === 9600 && la.remboursable === true && la.active === true && !("stripe_paiement" in la), "le gérant la voit payée, 96 € encaissés, remboursable ; l'identifiant du paiement ne sort pas", la);
    r = await poster(corpsA, { "Stripe-Signature": signer(corpsA, SECRET_FACTICE) });
    verifier(r.code === 200 && r.d.traite === "deja" && (await lib(s3)) === 28, "le même événement reçu une seconde fois : 200, rien ne change (28 places libres)", r);

    titre("16. Session expirée : les places sont rendues");
    r = await res({ seance_id: s4, adultes: 6 });
    const A4 = r.d.reservation, sB = faux.session(r.d.session);
    verifier((await lib(s4)) === 24, "6 places gardées pendant le paiement");
    faux.expirer(sB);
    r = await faux.evenement("checkout.session.expired", sB);
    verifier(r.code === 200 && r.d.traite === "annulee" && (await vue(A4.id)).statut === "annulee" && (await lib(s4)) === 30, "« checkout.session.expired » : réservation annulée, 30 places libres", r);
    r = await faux.evenement("checkout.session.expired", sB);
    verifier(r.code === 200 && r.d.traite === "deja", "reçu deux fois : rien ne change", r);
    r = await faux.evenement("checkout.session.expired", sA);
    verifier(r.d.traite === "deja" && (await vue(A3.id)).statut === "payee", "une « expiration » ne défait jamais une réservation payée", r);

    titre("17. Paiement arrivé après l'expiration ou l'annulation");
    r = await res({ seance_id: s5, adultes: 4 });
    const A5 = r.d.reservation, sC = faux.session(r.d.session);
    await ap("POST", `/api/gestion/essai/expirer/${A5.id}`, {});
    verifier((await lib(s5)) === 30, "(aide d'essai) le panier a expiré : 30 places libres");
    faux.payer(sC);
    r = await faux.evenement("checkout.session.completed", sC);
    verifier(r.code === 200 && r.d.traite === "payee" && (await vue(A5.id)).statut === "payee" && (await lib(s5)) === 26, "il reste des places : la réservation est reprise et payée (26 libres)", r);
    r = await res({ seance_id: s5, adultes: 26, nom: "Essai deux" });
    const B5 = r.d.reservation, sD = faux.session(r.d.session);
    await ap("POST", `/api/gestion/essai/expirer/${B5.id}`, {});
    r = await ap("POST", "/api/gestion/blocages", { seance_id: s5, origine: "telephone", personnes: 25 });
    verifier(r.code === 201 && (await lib(s5)) === 1, "le panier de 26 expire, 25 de ses places sont revendues : il en reste 1");
    faux.payer(sD);
    r = await faux.evenement("checkout.session.completed", sD);
    la = await vue(B5.id);
    verifier(r.code === 200 && r.d.traite === "sans-place" && la.statut === "annulee" && la.alerte === "payee-sans-place" && la.paye === 26 * 4800 && la.remboursable === true && la.active === false,
      "plus assez de places : pas de surréservation, la ligne porte l'alerte « payee-sans-place » (à rembourser)", { r, la });
    verifier((await lib(s5)) === 1, "la salle n'est pas dépassée : toujours 1 place libre");
    r = await faux.evenement("checkout.session.completed", sD);
    verifier(r.d.traite === "deja" && (await vue(B5.id)).alerte === "payee-sans-place", "le même paiement tardif reçu deux fois : rien ne change", r);
    r = await ap("GET", "/api/reservations/etat?session=" + sD.id);
    verifier(r.code === 200 && r.d.statut === "annulee" && r.d.sans_place === true, "la page de retour apprend que c'est payé mais sans place", r);
    r = await ap("POST", `/api/gestion/reservations/${B5.id}/annuler`);
    la = await vue(B5.id);
    verifier(r.code === 200 && r.d.rembourse === 26 * 4800 && la.alerte === null && la.rembourse === 26 * 4800 && la.remboursable === false, "le gérant rembourse : 1 248 € rendus, l'alerte disparaît", { r, la });
    r = await res({ seance_id: s5, adultes: 1, nom: "Essai trois" });
    const C5 = r.d.reservation, sE = faux.session(r.d.session);
    r = await ap("POST", `/api/gestion/reservations/${C5.id}/annuler`);
    verifier(r.code === 200 && sE.status === "expired" && (await lib(s5)) === 1, "le gérant annule un panier en cours : sa page de paiement Stripe est fermée", { r, etat: sE.status });

    titre("18. Page de retour (etat) et abandon");
    r = await ap("GET", "/api/reservations/etat?session=pas-un-identifiant");
    verifier(r.code === 400, "identifiant mal écrit : 400", r);
    r = await ap("GET", "/api/reservations/etat?session=cs_test_" + "0".repeat(48));
    verifier(r.code === 404, "session inconnue : 404", r);
    r = await ap("GET", "/api/reservations/etat?session=" + C2.session);
    verifier(r.code === 200 && r.d.statut === "attente", "session ouverte, pas encore payée : « attente »", r);
    verifier(Object.keys(r.d).sort().join() === "adultes,enfants,formule,heure,jour,montant,numero,petits,statut" && !/Essai|example\.com|\+33/.test(JSON.stringify(r.d)), "seulement statut, séance, convives, montant, numéro : aucune donnée personnelle", r.d);
    faux.payer(faux.session(C2.session));
    r = await ap("GET", "/api/reservations/etat?session=" + C2.session);
    verifier(r.code === 200 && r.d.statut === "payee" && r.d.numero === C2.reservation.id && r.d.jour === "2031-06-03" && r.d.heure === 720 && r.d.montant === 5 * 4800, "payée chez Stripe, webhook pas encore arrivé : le serveur demande à Stripe et répond « payee »", r);
    verifier(dernier("/v1/checkout/sessions/" + C2.session)?.methode === "GET" && (await vue(C2.reservation.id)).statut === "payee", "(il a bien lu la session chez Stripe, et la base est à jour)");
    r = await faux.evenement("checkout.session.completed", faux.session(C2.session));
    verifier(r.d.traite === "deja", "le webhook arrive ensuite : rien ne change", r);
    r = await res({ seance_id: s6, adultes: 3 });
    const A6 = r.d;
    r = await ap("POST", "/api/reservations/abandon", { session: A6.session });
    verifier(r.code === 200 && r.d.statut === "annulee" && faux.session(A6.session).status === "expired" && (await lib(s6)) === 30, "abandon : la session Stripe est fermée, les 3 places sont rendues tout de suite", r);
    r = await ap("POST", "/api/reservations/abandon", { session: C2.session });
    verifier(r.code === 200 && r.d.statut === "payee", "« abandonner » une réservation déjà payée ne l'annule pas", r);
    r = await ap("POST", "/api/reservations/abandon", { session: A6.session }, { entetes: { Origin: "https://ailleurs.example" } });
    verifier(r.code === 403, "abandon demandé depuis un autre site : refusé", r);
    r = await ap("POST", "/api/reservations/abandon", { reservation: A6.reservation.id });
    verifier(r.code === 400, "abandon avec le seul numéro de réservation (devinable) : refusé", r);

    titre("19. Annulation par le gérant avec remboursement");
    faux.etat.refus = "refunds";
    r = await ap("POST", `/api/gestion/reservations/${A3.id}/annuler`);
    verifier(r.code === 502 && /refus/i.test(r.d.erreur) && !/sk_test|Bearer/.test(JSON.stringify(r.d)), "Stripe refuse le remboursement : 502, le gérant lit pourquoi", r);
    verifier((await vue(A3.id)).statut === "payee" && (await lib(s3)) === 28, "rien n'est annulé : toujours payée, places toujours prises");
    r = await ap("POST", `/api/gestion/reservations/${A3.id}/annuler`);
    const remb = dernier("/v1/refunds");
    la = await vue(A3.id);
    verifier(r.code === 200 && r.d.rembourse === 9600 && la.statut === "annulee" && la.rembourse === 9600 && (await lib(s3)) === 30, "remboursement accepté : 96 € rendus, réservation annulée, places rendues", { r, la });
    verifier(Object.fromEntries(remb.champs).payment_intent === sA.payment_intent && remb.entetes["idempotency-key"].startsWith(`remb-${A3.id}-`), "appel à Stripe : POST /v1/refunds avec le paiement de cette réservation et une clé d'idempotence", remb.champs);
    r = await ap("POST", `/api/gestion/reservations/${A3.id}/annuler`);
    verifier(r.code === 409 && faux.etat.remboursements.filter((x) => x.payment_intent === sA.payment_intent).length === 1, "annuler une seconde fois : 409, pas de second remboursement", r);
    const nRemb = faux.etat.remboursements.length;
    r = await ap("POST", `/api/gestion/reservations/${C2.reservation.id}/annuler`, { sans_remboursement: true });
    la = await vue(C2.reservation.id);
    verifier(r.code === 200 && r.d.rembourse === 0 && la.statut === "annulee" && la.rembourse === null && faux.etat.remboursements.length === nRemb, "« sans_remboursement » : annulée sans rien demander à Stripe", { r, la });
    r = await faux.evenement("checkout.session.completed", faux.session(C2.session));
    verifier(r.d.traite === "deja" && (await vue(C2.reservation.id)).statut === "annulee", "un vieux message de paiement rejoué ne ressuscite pas une réservation annulée par le gérant", r);
    r = await ap("POST", `/api/gestion/reservations/${A5.id}/annuler`, { sans_remboursement: "oui" });
    verifier(r.code === 400, "« sans_remboursement » mal écrit : 400", r);
    void s7; void B1;

    await nettoyer(base);
    verifier((await periode()).length === 0, "ménage fait sur le serveur « avec Stripe »");
    return true;
  } finally {
    await faux.arreter();
  }
}

try {
  let ferme = false;
  if (process.env.SEULEMENT !== "paiement") {
    await essaiJeton();
    await essaiApi();
    ferme = await essaiFerme();
  }
  await essaiSignature();
  const paiement = await essaiPaiement();
  console.log(`\nBilan : ${reussis} vérifications réussies, aucun échec.` + (ferme ? "" : " (La partie 11 n'a pas été essayée.)") + (paiement ? "" : " (Le paiement Stripe, parties 13 à 19, n'a pas été essayé.)"));
} catch (e) {
  console.error("\nEssai interrompu : " + (e && e.stack || e) + `\nBilan : ${reussis} vérifications réussies avant l'arrêt. Les serveurs d'essai sont-ils lancés (${URL_ESSAI}${URL_PAIEMENT ? ", " + URL_PAIEMENT : ""}) ?`);
  process.exit(1);
}

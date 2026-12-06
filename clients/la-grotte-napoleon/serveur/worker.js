/* La Grotte Napoléon : le programme côté serveur (Cloudflare Worker, module ES, aucune dépendance).
   Il répond sous /api/* et laisse tout le reste aux fichiers du site (env.ASSETS).
   La base est une D1 (env.DB), ses tables sont dans schema.sql.

   Public :
     GET  /api/seances?de=AAAA-MM-JJ&a=AAAA-MM-JJ   séances ouvertes et places libres
     POST /api/reservations                         réservation « attente » ; avec Stripe : renvoie l'adresse de la page de paiement
     GET  /api/reservations/etat?session=cs_…       pour la page de retour du paiement : statut, séance, montant (aucun nom)
     POST /api/reservations/abandon                 le client a quitté la page de paiement : ses places sont rendues tout de suite
     POST /api/stripe/webhook                       Stripe annonce un paiement ou une session expirée (signature vérifiée)
   Gérant (protégé par Cloudflare Access, voir accesGerant) :
     GET    /api/gestion/periode?de=…&a=…           séances et réservations, avec les noms
     POST   /api/gestion/seances                    créer des séances en série
     PATCH  /api/gestion/seances/<id>               modifier, fermer, rouvrir
     DELETE /api/gestion/seances/<id>               supprimer (refusé s'il reste des réservations actives)
     POST   /api/gestion/blocages                   bloquer des places (ou toute la séance)
     DELETE /api/gestion/blocages/<id>              retirer un blocage
     POST   /api/gestion/reservations/<id>/annuler  annuler une réservation ; payée par Stripe : la rembourse d'abord
                                                    (corps facultatif { "sans_remboursement": true } pour ne pas rembourser)

   Le paiement (Stripe Checkout, page de paiement chez Stripe) ne s'allume que si le secret STRIPE_CLE existe.
   Sans lui, rien ne change : la réservation reste « attente » 15 minutes et la réponse dit "paiement": "a-brancher".
     STRIPE_CLE      clé secrète ou, mieux, clé limitée du compte Stripe du client (sk_… ou rk_…)
     STRIPE_WEBHOOK  secret de signature du point de contact webhook (whsec_…)
     STRIPE_API      essai local seulement : adresse d'un faux Stripe (ignorée hors de localhost avec ESSAI_LOCAL = "oui")

   Aucune clé dans ce fichier : les secrets se rangent dans Cloudflare (« Variables and Secrets », type « Secret »).
   Aucune clé non plus dans les réponses, les journaux ou les messages d'erreur. */

// ---------- réglages ----------
const TARIFS = {                       // en centimes
  complete:   { adulte: 4800, enfant: 3000 },   // enfant : 7 à 12 ans
  decouverte: { adulte: 1500, enfant: 1500 },   // 15 € par personne
};                                     // moins de 7 ans : gratuit, mais une place
const FORMULES = ["complete", "decouverte"];
const ORIGINES = ["site", "getyourguide", "booking", "viator", "tripadvisor", "telephone", "sur-place", "groupe", "autre"];
const LANGUES = ["fr", "en", "it", "de", "es", "co"];
const ATTENTE_S = 15 * 60;             // durée d'un panier en cours de paiement (sans Stripe)
/* Avec Stripe : une session de paiement ne peut pas expirer avant 30 minutes (documentation Stripe, « expires_at » :
   « anywhere from 30 minutes to 24 hours after Checkout Session creation »). On demande 31 minutes et non 30 tout juste :
   Stripe compte à partir du moment où IL reçoit la demande, un peu après notre horloge ; à 30 minutes pile on risquerait
   d'être refusé pour quelques dixièmes de seconde. Les places restent gardées 5 minutes de plus que la session,
   pour qu'un paiement fait à la dernière seconde trouve encore ses places. */
const STRIPE_SESSION_S = 31 * 60;
const ATTENTE_STRIPE_S = STRIPE_SESSION_S + 5 * 60;
const STRIPE_VRAI = "https://api.stripe.com";
const STRIPE_DELAI_MS = 12000;         // au-delà, on considère que Stripe ne répond pas
const TOLERANCE_WEBHOOK_S = 5 * 60;    // âge maximal d'un message signé par Stripe (valeur par défaut de leurs bibliothèques)
const CORPS_WEBHOOK = 256 * 1024;
/* Où Stripe renvoie le client après le paiement. Tant que seul le mode essai de la page Réserver utilise ce programme,
   l'adresse garde « essai » ; le jour où la page normale y passe, mettre "" ici et rien d'autre ne change. */
const RETOUR_ESSAI = "essai&";
const PAGE_RETOUR = "/reserver";
/* Langues de la page de paiement Stripe : le corse n'existe pas chez Stripe, on y met le français. */
const LANGUE_STRIPE = { fr: "fr", en: "en", it: "it", de: "de", es: "es", co: "fr" };
/* Les mots écrits sur la page de paiement Stripe (le corse suit le français). */
const MOTS = {
  fr: { complete: "Formule complète", decouverte: "Formule découverte", adulte: "adulte", enfant: "enfant de 7 à 12 ans", personne: "par personne", seance: "Séance du {jour} à {heure}", petits: "{n} enfant(s) de moins de 7 ans : gratuit" },
  en: { complete: "Full experience", decouverte: "Discovery experience", adulte: "adult", enfant: "child aged 7 to 12", personne: "per person", seance: "Show on {jour} at {heure}", petits: "{n} child(ren) under 7: free" },
  it: { complete: "Formula completa", decouverte: "Formula scoperta", adulte: "adulto", enfant: "bambino da 7 a 12 anni", personne: "a persona", seance: "Proiezione di {jour} alle {heure}", petits: "{n} bambino/i sotto i 7 anni: gratis" },
  de: { complete: "Komplettangebot", decouverte: "Entdeckerangebot", adulte: "Erwachsener", enfant: "Kind von 7 bis 12 Jahren", personne: "pro Person", seance: "Vorstellung am {jour} um {heure}", petits: "{n} Kind(er) unter 7 Jahren: kostenlos" },
  es: { complete: "Fórmula completa", decouverte: "Fórmula descubrimiento", adulte: "adulto", enfant: "niño de 7 a 12 años", personne: "por persona", seance: "Sesión del {jour} a las {heure}", petits: "{n} niño(s) menor(es) de 7 años: gratis" },
};
const PERIODE_MAX = 400;               // jours
const PLACES_MAX = 200;
const CORPS_PUBLIC = 4 * 1024;         // taille maximale d'un envoi, en octets
const CORPS_GERANT = 16 * 1024;
const FUSEAU = "Europe/Paris";

/* Les places prises d'une séance « s » : payées, bloquées, et paniers pas encore expirés.
   « ?1 » est toujours l'heure actuelle (secondes). */
const PRISES = `(SELECT COALESCE(SUM(r.adultes + r.enfants + r.petits), 0) FROM reservations r
  WHERE r.seance_id = s.id AND (r.statut IN ('payee', 'bloquee') OR (r.statut = 'attente' AND r.expire > ?1)))`;
/* Une réservation active (même règle, pour la table seule). */
const ACTIVE = `(statut IN ('payee', 'bloquee') OR (statut = 'attente' AND expire > ?1))`;

// ---------- petites aides ----------
class Refus extends Error {
  constructor(code, message, plus) { super(message); this.code = code; this.plus = plus; }
}

function json(donnees, code = 200, entetes = {}) {
  return new Response(JSON.stringify(donnees), {
    status: code,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...entetes,
    },
  });
}

const maintenant = () => Math.floor(Date.now() / 1000);

/* Le jour et l'heure qu'il est à Ajaccio. */
function iciMaintenant() {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSEAU, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date())) p[x.type] = x.value;
  return { jour: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

function estJour(t) {
  if (typeof t !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const d = new Date(t + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === t;
}
const ajouterJours = (jour, n) => new Date(Date.parse(jour + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const ecartJours = (de, a) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 86400000);
/* 1 = lundi … 7 = dimanche */
const jourSemaine = (jour) => new Date(jour + "T00:00:00Z").getUTCDay() || 7;

function entier(v, min, max) {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

/* Un texte court, sans caractères de commande ; rend null s'il n'est pas bon. */
function texte(v, min, max) {
  if (typeof v !== "string") return null;
  const t = v.normalize("NFC").replace(/\s+/g, " ").trim();
  if (t.length < min || t.length > max || /[\u0000-\u001f\u007f<>]/.test(t)) return null;
  return t;
}

function periode(url, defautDe) {
  const de = url.searchParams.get("de") || defautDe;
  const a = url.searchParams.get("a") || ajouterJours(de && estJour(de) ? de : defautDe, PERIODE_MAX);
  if (!estJour(de) || !estJour(a)) throw new Refus(400, "Les dates doivent être écrites AAAA-MM-JJ.");
  if (a < de) throw new Refus(400, "La date de fin est avant la date de début.");
  if (ecartJours(de, a) > PERIODE_MAX) throw new Refus(400, `La période ne peut pas dépasser ${PERIODE_MAX} jours.`);
  return { de, a };
}

/* Lit le corps JSON d'une demande, sans jamais lire plus que « max » octets. */
async function lireCorps(request, max) {
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new Refus(415, "Le corps doit être du JSON (Content-Type: application/json).");
  if (Number(request.headers.get("Content-Length") || 0) > max) throw new Refus(413, "Envoi trop gros.");
  if (!request.body) throw new Refus(400, "Le corps de la demande est vide.");
  const lecteur = request.body.getReader();
  const morceaux = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await lecteur.cancel(); throw new Refus(413, "Envoi trop gros."); }
    morceaux.push(value);
  }
  const tout = new Uint8Array(total);
  let pos = 0;
  for (const m of morceaux) { tout.set(m, pos); pos += m.byteLength; }
  let donnees;
  try { donnees = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(tout)); }
  catch { throw new Refus(400, "Le corps de la demande n'est pas du JSON lisible."); }
  if (!donnees || typeof donnees !== "object" || Array.isArray(donnees)) throw new Refus(400, "Le corps de la demande doit être un objet JSON.");
  return donnees;
}

function formulesDe(liste) {
  if (!Array.isArray(liste) || !liste.length || liste.some((f) => !FORMULES.includes(f))) return null;
  return FORMULES.filter((f) => liste.includes(f)).join(",");   // toujours dans le même ordre
}

function seancePublique(s) {
  return { id: s.id, jour: s.jour, heure: s.heure, formules: s.formules.split(","), genre: s.genre, places: s.places, libres: Math.max(0, s.libres) };
}

// ---------- public ----------
async function listeSeances(url, env) {
  const ici = iciMaintenant();
  let { de, a } = periode(url, ici.jour);
  if (de < ici.jour) de = ici.jour;                      // le passé ne regarde pas le public
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.jour, s.heure, s.formules, s.genre, s.places, s.places - ${PRISES} AS libres
       FROM seances s
      WHERE s.ouverte = 1 AND s.jour BETWEEN ?2 AND ?3 AND (s.jour > ?4 OR s.heure > ?5)
      ORDER BY s.jour, s.heure`
  ).bind(maintenant(), de, a, ici.jour, ici.minutes).all();
  // « paiement » dit à la page si Stripe est branché, pour qu'elle n'annonce pas « sans paiement » à tort.
  return json({ de, a, tarifs: TARIFS, paiement: env.STRIPE_CLE ? "stripe" : "a-brancher", seances: results.map(seancePublique) }, 200, { "Cache-Control": "public, max-age=30" });
}

async function creerReservation(request, env, url) {
  const c = await lireCorps(request, CORPS_PUBLIC);
  const fautes = [];
  if (!entier(c.seance_id, 1, Number.MAX_SAFE_INTEGER)) fautes.push("Choisissez une séance.");
  if (!FORMULES.includes(c.formule)) fautes.push("Choisissez une formule : complète ou découverte.");
  const adultes = c.adultes ?? 0, enfants = c.enfants ?? 0, petits = c.petits ?? 0;
  if (!entier(adultes, 0, PLACES_MAX) || !entier(enfants, 0, PLACES_MAX) || !entier(petits, 0, PLACES_MAX)) {
    fautes.push("Le nombre de personnes n'est pas bon.");
  } else if (adultes < 1) {
    fautes.push("Il faut au moins un adulte.");
  }
  const nom = texte(c.nom, 2, 80);
  if (!nom) fautes.push("Écrivez votre nom (2 à 80 caractères).");
  const email = texte(c.email, 6, 120);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fautes.push("L'adresse e-mail n'est pas bonne.");
  const telephone = texte(c.telephone, 6, 24);
  if (!telephone || !/^\+?[0-9 .()\-]+$/.test(telephone) || telephone.replace(/\D/g, "").length < 6) fautes.push("Le numéro de téléphone n'est pas bon.");
  const langue = c.langue ?? "fr";
  if (!LANGUES.includes(langue)) fautes.push("Langue inconnue.");
  if (fautes.length) throw new Refus(400, fautes[0], { fautes });

  const personnes = adultes + enfants + petits;
  const tarif = TARIFS[c.formule];
  const montant = adultes * tarif.adulte + enfants * tarif.enfant;   // calculé ici, jamais envoyé par le client
  const avecStripe = !!env.STRIPE_CLE;
  const t = maintenant(), expire = t + (avecStripe ? ATTENTE_STRIPE_S : ATTENTE_S), ici = iciMaintenant();

  /* Le contrôle des places et l'écriture se font dans UNE requête : la ligne n'est écrite que si la séance
     existe, est ouverte, propose la formule, n'est pas passée et qu'il reste assez de places.
     Deux clients qui demandent les dernières places en même temps ne peuvent donc pas les avoir tous les deux. */
  const ligne = await env.DB.prepare(
    `INSERT INTO reservations (seance_id, origine, formule, adultes, enfants, petits, statut, expire, nom, email, telephone, langue, montant, cree)
     SELECT s.id, 'site', ?3, ?4, ?5, ?6, 'attente', ?7, ?8, ?9, ?10, ?11, ?12, ?1
       FROM seances s
      WHERE s.id = ?2 AND s.ouverte = 1
        AND instr(',' || s.formules || ',', ',' || ?3 || ',') > 0
        AND (s.jour > ?13 OR (s.jour = ?13 AND s.heure > ?14))
        AND s.places - ${PRISES} >= ?15
     RETURNING id`
  ).bind(t, c.seance_id, c.formule, adultes, enfants, petits, expire, nom, email, telephone, langue, montant, ici.jour, ici.minutes, personnes).first();

  if (!ligne) {
    // Rien d'écrit : on regarde pourquoi, pour le dire simplement.
    const s = await env.DB.prepare(
      `SELECT s.jour, s.heure, s.formules, s.ouverte, s.places - ${PRISES} AS libres FROM seances s WHERE s.id = ?2`
    ).bind(t, c.seance_id).first();
    if (!s || !s.ouverte) throw new Refus(404, "Cette séance n'existe pas ou n'est plus ouverte.");
    if (!s.formules.split(",").includes(c.formule)) throw new Refus(409, "Cette séance ne propose pas cette formule.");
    if (s.jour < ici.jour || (s.jour === ici.jour && s.heure <= ici.minutes)) throw new Refus(409, "Cette séance est déjà passée.");
    const libres = Math.max(0, s.libres);
    throw new Refus(409, libres ? `Il ne reste que ${libres} place${libres > 1 ? "s" : ""} à cette séance.` : "Cette séance est complète.", { libres });
  }

  const seance = await env.DB.prepare(`SELECT jour, heure FROM seances WHERE id = ?1`).bind(c.seance_id).first();
  const reservation = { id: ligne.id, seance_id: c.seance_id, jour: seance?.jour, heure: seance?.heure, formule: c.formule, adultes, enfants, petits, statut: "attente", expire, montant, langue };
  if (!avecStripe) return json({ reservation, paiement: "a-brancher" }, 201);

  /* Stripe est branché : on ouvre une session de paiement. Si Stripe refuse ou ne répond pas, la réservation est
     annulée tout de suite (ses places sont rendues) et la page reçoit une erreur 502. */
  let session;
  try {
    session = await stripe(env, url, "POST", "/v1/checkout/sessions",
      corpsSession({ ...reservation, email, cree: t }, url.origin), `resa-${ligne.id}-${t}`);
    if (typeof session.id !== "string" || !/^cs_[A-Za-z0-9_]{6,250}$/.test(session.id) || !adressePaiement(session.url, env, url)) {
      throw new ErreurStripe("réponse de Stripe incomplète");
    }
    await env.DB.prepare(`UPDATE reservations SET stripe_session = ?2 WHERE id = ?1`).bind(ligne.id, session.id).run();
  } catch (e) {
    await env.DB.prepare(`UPDATE reservations SET statut = 'annulee' WHERE id = ?1 AND statut = 'attente'`).bind(ligne.id).run();
    console.error("Stripe, ouverture du paiement :", e instanceof ErreurStripe ? e.message : "erreur du serveur : " + (e && e.message));
    throw new Refus(502, "Le paiement n'a pas pu être ouvert. Vos places n'ont pas été gardées et rien n'a été débité. Réessayez dans un instant.");
  }
  return json({ reservation, paiement: "stripe", url: session.url, session: session.id }, 201);
}

// ---------- Stripe ----------
/* Une erreur venue de Stripe. Son message ne contient jamais de clé : seulement le code HTTP et le code d'erreur de Stripe. */
class ErreurStripe extends Error {
  constructor(message, code, public_) { super(message); this.codeStripe = code; this.pourGerant = public_; }
}

/* L'adresse de Stripe. Le faux Stripe de l'essai n'est écouté que sur l'ordinateur lui-même (même garde que la gestion). */
function adresseStripe(env, url) {
  return essaiLocal(env, url) && env.STRIPE_API ? String(env.STRIPE_API).replace(/\/+$/, "") : STRIPE_VRAI;
}

/* La page de paiement doit être chez Stripe, en https (ou chez le faux Stripe pendant l'essai local). */
function adressePaiement(adresse, env, url) {
  if (typeof adresse !== "string" || adresse.length > 2000) return false;
  let u;
  try { u = new URL(adresse); } catch { return false; }
  if (essaiLocal(env, url) && env.STRIPE_API) return u.origin === new URL(adresseStripe(env, url)).origin;
  return u.protocol === "https:";
}

/* Un appel à Stripe. « corps » est une liste de paires [nom, valeur], envoyée en application/x-www-form-urlencoded.
   « cle » (Idempotency-Key) : si la même demande part deux fois, Stripe ne la fait qu'une fois. */
async function stripe(env, url, methode, chemin, corps, cle) {
  const entetes = { Authorization: "Bearer " + env.STRIPE_CLE };
  let envoi;
  if (corps) {
    entetes["Content-Type"] = "application/x-www-form-urlencoded";
    envoi = new URLSearchParams(corps).toString();
  }
  if (cle) entetes["Idempotency-Key"] = cle;
  let r, d = null;
  try {
    r = await fetch(adresseStripe(env, url) + chemin, { method: methode, headers: entetes, body: envoi, signal: AbortSignal.timeout(STRIPE_DELAI_MS) });
    d = await r.json().catch(() => null);
  } catch {
    throw new ErreurStripe("Stripe ne répond pas");            // jamais le détail : il pourrait contenir l'en-tête envoyé
  }
  if (!r.ok || !d || typeof d !== "object") {
    const code = d && d.error && typeof d.error.code === "string" ? d.error.code.slice(0, 60) : "";
    const type = d && d.error && typeof d.error.type === "string" ? d.error.type.slice(0, 40) : "";
    const texte = d && d.error && typeof d.error.message === "string" ? d.error.message.replace(/\b[rs]k_[A-Za-z0-9_*]+/g, "…").slice(0, 300) : "";
    // 401 / 403 : la clé est mauvaise ou il lui manque une autorisation ; le message de Stripe dit laquelle, on le garde pour le journal.
    throw new ErreurStripe(`Stripe a répondu ${r.status} ${type} ${code}`.trim() + (r.status === 401 || r.status === 403 ? " : " + texte : ""), code, texte);
  }
  return d;
}

const jourEcrit = (jour, langue) => {
  try { return new Intl.DateTimeFormat(langue, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(jour + "T00:00:00Z")); }
  catch { return jour; }
};
const heureEcrite = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

/* Le corps de la demande « créer une session Checkout ». Tous les montants viennent d'ici (TARIFS), jamais du navigateur. */
function corpsSession(r, origine) {
  const langue = LANGUE_STRIPE[r.langue] || "fr", mots = MOTS[langue], tarif = TARIFS[r.formule];
  const quand = mots.seance.replace("{jour}", jourEcrit(r.jour, langue)).replace("{heure}", heureEcrite(r.heure));
  // les moins de 7 ans ne paient pas : pas de ligne, mais ils sont rappelés dans la description
  const detail = quand + (r.petits ? " · " + mots.petits.replace("{n}", r.petits) : "");
  const retour = `${origine}${PAGE_RETOUR}?${RETOUR_ESSAI}lang=${r.langue}&retour=`;
  const p = [
    ["mode", "payment"],
    ["locale", langue],
    ["customer_email", r.email],
    ["client_reference_id", String(r.id)],
    ["metadata[reservation_id]", String(r.id)],
    ["payment_intent_data[metadata][reservation_id]", String(r.id)],
    ["expires_at", String(r.cree + STRIPE_SESSION_S)],
    ["success_url", retour + "ok&session={CHECKOUT_SESSION_ID}"],
    ["cancel_url", retour + "annule&reservation=" + r.id],
  ];
  const memeTarif = tarif.adulte === tarif.enfant;
  const lignes = [[r.adultes, tarif.adulte, memeTarif ? mots.personne : mots.adulte], [r.enfants, tarif.enfant, memeTarif ? mots.personne : mots.enfant]];
  let i = 0;
  for (const [nombre, prix, qui] of lignes) {
    if (!nombre) continue;
    p.push([`line_items[${i}][quantity]`, String(nombre)],
      [`line_items[${i}][price_data][currency]`, "eur"],
      [`line_items[${i}][price_data][unit_amount]`, String(prix)],
      [`line_items[${i}][price_data][product_data][name]`, `${mots[r.formule]} · ${qui}`],
      [`line_items[${i}][price_data][product_data][description]`, detail]);
    i++;
  }
  return p;
}

/* Lit le corps BRUT d'un message (les octets tels que Stripe les a signés), sans jamais lire plus que « max ». */
async function lireBrut(request, max) {
  if (Number(request.headers.get("Content-Length") || 0) > max || !request.body) return null;
  const lecteur = request.body.getReader(), morceaux = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await lecteur.cancel(); return null; }
    morceaux.push(value);
  }
  const tout = new Uint8Array(total);
  let pos = 0;
  for (const m of morceaux) { tout.set(m, pos); pos += m.byteLength; }
  return tout;
}

/* Vérifie l'en-tête « Stripe-Signature » comme le demande la documentation Stripe (« Verify webhook signatures manually ») :
   1. on garde « t » (l'heure) et toutes les valeurs « v1 », on ignore le reste (v0, secret, destination, payload…) ;
   2. le texte signé est « t », un point, puis le corps reçu, sans y toucher ;
   3. signature attendue = HMAC-SHA256 de ce texte avec le secret du point de contact ;
   4. comparaison à temps constant (crypto.subtle.verify), puis refus si l'heure est trop loin de la nôtre.
   Exportée pour pouvoir être essayée seule (essai.mjs). */
export async function verifierSignatureStripe(brut, entete, secret, t = maintenant()) {
  if (typeof entete !== "string" || entete.length > 4096 || typeof secret !== "string" || !secret) return false;
  let heure = null;
  const signatures = [];
  for (const morceau of entete.split(",")) {
    const i = morceau.indexOf("=");
    if (i < 1) continue;
    const nom = morceau.slice(0, i).trim(), valeur = morceau.slice(i + 1).trim();
    if (nom === "t" && /^\d{1,12}$/.test(valeur)) heure = valeur;
    else if (nom === "v1" && /^[0-9a-f]{64}$/i.test(valeur)) signatures.push(valeur);
  }
  if (heure === null || !signatures.length) return false;
  const codeur = new TextEncoder(), debut = codeur.encode(heure + ".");
  const signe = new Uint8Array(debut.byteLength + brut.byteLength);
  signe.set(debut, 0); signe.set(brut, debut.byteLength);
  const cle = await crypto.subtle.importKey("raw", codeur.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let bonne = false;
  for (const hex of signatures.slice(0, 8)) {
    const octets = Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16));
    if (await crypto.subtle.verify("HMAC", cle, octets, signe)) bonne = true;      // pas d'arrêt au premier : temps égal
  }
  if (!bonne) return false;
  return Math.abs(t - Number(heure)) <= TOLERANCE_WEBHOOK_S;
}

/* Un paiement confirmé par Stripe pour la session « session » (objet Checkout Session venu de Stripe, jamais du navigateur).
   Rend "payee", "deja", "sans-place" ou "inconnue". On peut l'appeler dix fois pour le même paiement : seul le premier
   appel change quelque chose (c'est l'état de la ligne qui protège, pas une liste d'événements déjà vus).

   CAS LIMITE : le paiement arrive alors que la réservation a déjà été annulée ou a expiré (possible si le gérant l'a
   annulée pendant que le client payait, si le client a « abandonné » dans un onglet et payé dans un autre, ou avec
   un moyen de paiement lent). Le client a payé : on lui REND ses places s'il en reste assez, dans la même requête
   que le contrôle (deux paiements tardifs ne peuvent pas prendre les mêmes places). S'il n'en reste pas assez, on ne
   surcharge jamais la salle : la ligne reste « annulee », on note le paiement et alerte = 'payee-sans-place', que
   le gérant voit en tête de sa page avec un bouton « Rembourser ». Le remboursement n'est pas automatique : c'est
   au gérant de décider (il peut préférer appeler le client et lui proposer une autre séance). */
async function confirmerPaiement(env, session) {
  const paiement = typeof session.payment_intent === "string" ? session.payment_intent.slice(0, 250) : null;
  const paye = Number.isInteger(session.amount_total) && session.amount_total >= 0 ? session.amount_total : null;
  // Sans identifiant de paiement, on ne pourrait ni rembourser ni reconnaître un message reçu deux fois : on ne confirme pas.
  if (!paiement) { console.error("Stripe : session payée sans identifiant de paiement, ignorée."); return "ignore"; }
  const t = maintenant();
  const r = await env.DB.prepare(
    `UPDATE reservations SET statut = 'payee', stripe_paiement = ?3, paye = ?4, alerte = NULL
      WHERE stripe_session = ?2 AND stripe_paiement IS NULL
        AND ( (statut = 'attente' AND expire > ?1)
           OR ( (statut = 'annulee' OR (statut = 'attente' AND expire <= ?1))
                AND (SELECT s.places - ${PRISES} FROM seances s WHERE s.id = reservations.seance_id) >= adultes + enfants + petits ) )`
  ).bind(t, session.id, paiement, paye).run();
  if (r.meta.changes) return "payee";
  // Rien n'a changé : déjà traité, ou payé sans place.
  const la = await env.DB.prepare(`SELECT id, statut, stripe_paiement FROM reservations WHERE stripe_session = ?1`).bind(session.id).first();
  if (!la) return "inconnue";                      // une session qui n'est pas à nous (autre usage du compte Stripe)
  if (la.stripe_paiement || la.statut === "payee" || la.statut === "bloquee") return "deja";   // déjà enregistré (ou déjà signalé sans place)
  await env.DB.prepare(
    `UPDATE reservations SET statut = 'annulee', stripe_paiement = ?2, paye = ?3, alerte = 'payee-sans-place'
      WHERE id = ?1 AND stripe_paiement IS NULL AND statut IN ('attente', 'annulee')`
  ).bind(la.id, paiement, paye).run();
  console.error(`Réservation ${la.id} : payée sans place, à rembourser.`);
  return "sans-place";
}

/* La session Stripe a expiré (ou le paiement lent a échoué) : les places sont rendues, si elles étaient encore gardées. */
async function sessionFinie(env, idSession) {
  const r = await env.DB.prepare(`UPDATE reservations SET statut = 'annulee' WHERE stripe_session = ?1 AND statut = 'attente'`).bind(idSession).run();
  return r.meta.changes ? "annulee" : "deja";
}

/* Applique ce que dit un objet Checkout Session de Stripe. Sert au webhook, à la page de retour et à l'abandon. */
async function appliquerSession(env, session) {
  if (!session || typeof session.id !== "string") return "ignore";
  if (session.status === "expired") return sessionFinie(env, session.id);
  // « paid » seulement : « unpaid » (paiement lent pas encore arrivé) ne confirme rien.
  if (session.status === "complete" && session.payment_status === "paid") return confirmerPaiement(env, session);
  return "ignore";
}

/* POST /api/stripe/webhook : Stripe nous écrit. Pas de contrôle d'origine ici (Stripe n'envoie pas d'en-tête Origin) :
   c'est la signature qui prouve que le message vient de Stripe. */
async function webhookStripe(request, env) {
  if (!env.STRIPE_WEBHOOK) return json({ erreur: "Le webhook Stripe n'est pas réglé sur ce site." }, 503);
  const brut = await lireBrut(request, CORPS_WEBHOOK);
  if (!brut || !(await verifierSignatureStripe(brut, request.headers.get("Stripe-Signature"), String(env.STRIPE_WEBHOOK)))) {
    return json({ erreur: "Signature refusée." }, 400);
  }
  let ev;
  try { ev = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(brut)); } catch { return json({ recu: true, traite: "illisible" }); }
  const objet = ev && ev.data && ev.data.object, type = ev && ev.type;
  let traite = "ignore";
  if (objet && objet.object === "checkout.session" && typeof objet.id === "string") {
    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
      if (objet.payment_status === "paid") traite = await confirmerPaiement(env, objet);
    } else if (type === "checkout.session.expired" || type === "checkout.session.async_payment_failed") {
      traite = await sessionFinie(env, objet.id);
    }
  }
  // Signature bonne : toujours 200, même pour un événement qui ne nous sert pas (sinon Stripe le renverrait pendant des jours).
  return json({ recu: true, traite });
}

const ID_SESSION = /^cs_[A-Za-z0-9_]{6,250}$/;

/* Si la réservation est encore « attente », on demande à Stripe où en est la session, pour ne pas dépendre du délai du webhook. */
async function rattraper(env, url, idSession) {
  if (!env.STRIPE_CLE) return;
  try { await appliquerSession(env, await stripe(env, url, "GET", "/v1/checkout/sessions/" + encodeURIComponent(idSession))); }
  catch (e) { console.error("Stripe, lecture d'une session :", e instanceof ErreurStripe ? e.message : "erreur du serveur"); }
}

const LIRE_ETAT = `SELECT r.id, r.statut, r.expire, r.formule, r.adultes, r.enfants, r.petits, r.montant, r.alerte, s.jour, s.heure
                     FROM reservations r JOIN seances s ON s.id = r.seance_id WHERE r.stripe_session = ?1`;

/* GET /api/reservations/etat?session=cs_… : pour la page où le client revient après avoir payé.
   Seul celui qui a l'identifiant de la session (long, impossible à deviner) peut lire, et il ne lit aucun nom. */
async function etatReservation(url, env) {
  const id = url.searchParams.get("session") || "";
  if (!ID_SESSION.test(id)) throw new Refus(400, "Identifiant de paiement mal écrit.");
  let r;
  try { r = await env.DB.prepare(LIRE_ETAT).bind(id).first(); }
  catch (e) { if (/no such column/i.test(String(e && e.message))) r = null; else throw e; }   // base pas encore migrée : rien à lire
  if (r && r.statut === "attente") { await rattraper(env, url, id); r = await env.DB.prepare(LIRE_ETAT).bind(id).first(); }
  if (!r) throw new Refus(404, "Réservation introuvable.");
  const expiree = r.statut === "attente" && r.expire <= maintenant();
  return json({
    numero: r.id, statut: expiree ? "annulee" : r.statut, jour: r.jour, heure: r.heure, formule: r.formule,
    adultes: r.adultes, enfants: r.enfants, petits: r.petits, montant: r.montant,
    ...(r.alerte === "payee-sans-place" ? { sans_place: true } : {}),
  });
}

/* POST /api/reservations/abandon { "session": "cs_…" } : le client est revenu de la page de paiement sans payer.
   On ferme la session chez Stripe (elle ne peut plus être payée), puis on rend les places. Si Stripe refuse de la
   fermer (déjà payée, déjà expirée), on applique simplement son état réel. */
async function abandonReservation(request, env, url) {
  const c = await lireCorps(request, CORPS_PUBLIC);
  if (typeof c.session !== "string" || !ID_SESSION.test(c.session)) throw new Refus(400, "Identifiant de paiement mal écrit.");
  if (!env.STRIPE_CLE) throw new Refus(503, "Le paiement n'est pas réglé sur ce site.");
  const la = await env.DB.prepare(`SELECT id, statut FROM reservations WHERE stripe_session = ?1`).bind(c.session).first();
  if (!la) throw new Refus(404, "Réservation introuvable.");
  if (la.statut === "attente") {
    try { await appliquerSession(env, await stripe(env, url, "POST", `/v1/checkout/sessions/${encodeURIComponent(c.session)}/expire`)); }
    catch { await rattraper(env, url, c.session); }
  }
  const r = await env.DB.prepare(`SELECT statut FROM reservations WHERE id = ?1`).bind(la.id).first();
  return json({ numero: la.id, statut: r.statut });
}

// ---------- gérant : l'accès ----------
const CLES = new Map();   // équipe -> { quand, cles: Map(kid -> clé) } : gardées en mémoire entre deux demandes

function decoder64(t) {
  const b = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function clesAccess(equipe, forcer, chercher) {
  const garde = CLES.get(equipe), t = Date.now();
  // gardées une heure ; une clé inconnue (rotation) fait relire, au plus une fois par minute
  if (garde && t - garde.quand < (forcer ? 60_000 : 3_600_000)) return garde.cles;
  const r = await chercher(`https://${equipe}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error("clés Access illisibles");
  const cles = new Map();
  for (const k of (await r.json()).keys || []) {
    if (k.kty !== "RSA" || !k.kid) continue;
    cles.set(k.kid, await crypto.subtle.importKey("jwk", { kty: "RSA", n: k.n, e: k.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
  }
  CLES.set(equipe, { quand: t, cles });
  return cles;
}

/* Vérifie un jeton Cloudflare Access (JWT signé RS256). Rend son contenu, ou lance une erreur.
   Exportée pour pouvoir être essayée seule (essai.mjs). */
export async function verifierJeton(jeton, env, chercher = fetch) {
  const equipe = String(env.ACCES_EQUIPE || "").toLowerCase(), aud = String(env.ACCES_AUD || "");
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(equipe) || !aud) throw new Error("réglages Access manquants");
  const parts = typeof jeton === "string" && jeton.length < 8192 ? jeton.split(".") : [];
  if (parts.length !== 3) throw new Error("jeton mal formé");
  let entete, contenu, signature;
  try {
    entete = JSON.parse(new TextDecoder().decode(decoder64(parts[0])));
    contenu = JSON.parse(new TextDecoder().decode(decoder64(parts[1])));
    signature = decoder64(parts[2]);
  } catch { throw new Error("jeton illisible"); }
  if (!entete || entete.alg !== "RS256" || typeof entete.kid !== "string") throw new Error("signature d'un type refusé");
  let cle = (await clesAccess(equipe, false, chercher)).get(entete.kid);
  if (!cle) cle = (await clesAccess(equipe, true, chercher)).get(entete.kid);
  if (!cle) throw new Error("clé de signature inconnue");
  const bon = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cle, signature, new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!bon) throw new Error("signature fausse");
  if (!contenu || typeof contenu !== "object") throw new Error("jeton vide");
  const t = maintenant();
  if (typeof contenu.exp !== "number" || contenu.exp <= t) throw new Error("jeton expiré");
  if (typeof contenu.nbf === "number" && contenu.nbf > t + 60) throw new Error("jeton pas encore valable");
  if (contenu.iss !== `https://${equipe}.cloudflareaccess.com`) throw new Error("jeton d'une autre équipe");
  const pour = Array.isArray(contenu.aud) ? contenu.aud : [contenu.aud];
  if (!pour.includes(aud)) throw new Error("jeton d'une autre application");
  return contenu;
}

/* Rend null si le gérant peut passer, sinon la réponse de refus. */
async function accesGerant(request, env, url) {
  if (!env.ACCES_AUD || !env.ACCES_EQUIPE) {
    // ESSAI_LOCAL n'existe que dans wrangler.essai.jsonc ; par prudence, il ne vaut que sur l'ordinateur lui-même.
    if (essaiLocal(env, url)) return null;
    return json({ erreur: "La gestion n'est pas encore réglée sur ce site (accès Cloudflare Access manquant)." }, 503);
  }
  const jeton = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!jeton) return json({ erreur: "Connectez-vous pour accéder à la gestion." }, 401);
  try { await verifierJeton(jeton, env); }
  catch { return json({ erreur: "Accès refusé : la connexion n'est pas valable ou a expiré." }, 403); }
  return null;
}

function essaiLocal(env, url) {
  return env.ESSAI_LOCAL === "oui" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

// ---------- gérant : les séances ----------
async function gestionPeriode(url, env) {
  const { de, a } = periode(url, iciMaintenant().jour);
  const t = maintenant();
  const lire = (plus) => env.DB.batch([
    env.DB.prepare(
      `SELECT s.id, s.jour, s.heure, s.formules, s.genre, s.places, s.ouverte, s.places - ${PRISES} AS libres
         FROM seances s WHERE s.jour BETWEEN ?2 AND ?3 ORDER BY s.jour, s.heure`
    ).bind(t, de, a),
    env.DB.prepare(
      `SELECT r.id, r.seance_id, r.origine, r.formule, r.adultes, r.enfants, r.petits, r.statut, r.expire,
              r.nom, r.email, r.telephone, r.langue, r.montant, r.reference, r.cree,${plus}
              CASE WHEN r.statut IN ('payee', 'bloquee') OR (r.statut = 'attente' AND r.expire > ?1) THEN 1 ELSE 0 END AS active
         FROM reservations r JOIN seances s ON s.id = r.seance_id
        WHERE s.jour BETWEEN ?2 AND ?3 ORDER BY r.id`
    ).bind(t, de, a),
  ]);
  /* Les colonnes du paiement (migration-2-stripe.sql). Si la base en ligne ne les a pas encore, on lit sans elles :
     le programme continue de marcher comme avant. L'identifiant du paiement ne sort pas : seulement « remboursable ». */
  let seances, reservations;
  try {
    [seances, reservations] = await lire(` r.paye, r.rembourse, r.alerte, CASE WHEN r.stripe_paiement IS NULL THEN 0 ELSE 1 END AS remboursable,`);
  } catch (e) {
    if (!/no such column/i.test(String(e && e.message))) throw e;
    [seances, reservations] = await lire("");
  }
  for (const r of reservations.results) if ("remboursable" in r) r.remboursable = !!r.remboursable && r.rembourse == null && !!env.STRIPE_CLE;
  const par = new Map();
  for (const s of seances.results) {
    par.set(s.id, { ...s, formules: s.formules.split(","), ouverte: !!s.ouverte, reservations: [] });
  }
  for (const r of reservations.results) par.get(r.seance_id)?.reservations.push({ ...r, active: !!r.active });
  return json({ de, a, seances: [...par.values()] });
}

async function creerSeances(request, env) {
  const c = await lireCorps(request, CORPS_GERANT);
  const a = c.a ?? c.de;
  if (!estJour(c.de) || !estJour(a) || a < c.de) throw new Refus(400, "Donnez une période : « de » et « a », écrits AAAA-MM-JJ.");
  if (ecartJours(c.de, a) > PERIODE_MAX) throw new Refus(400, `La période ne peut pas dépasser ${PERIODE_MAX} jours.`);
  const jours = c.jours ?? [1, 2, 3, 4, 5, 6, 7];
  if (!Array.isArray(jours) || !jours.length || jours.some((j) => !entier(j, 1, 7))) throw new Refus(400, "Les jours de la semaine vont de 1 (lundi) à 7 (dimanche).");
  if (!Array.isArray(c.heures) || !c.heures.length || c.heures.length > 12 || c.heures.some((h) => !entier(h, 0, 1439))) {
    throw new Refus(400, "Les heures sont en minutes depuis minuit (720 pour 12 h), douze au plus.");
  }
  const formules = formulesDe(c.formules);
  if (!formules) throw new Refus(400, "Choisissez les formules : complète, découverte ou les deux.");
  const genre = texte(c.genre ?? "normale", 1, 30);
  if (!genre) throw new Refus(400, "Le genre de séance est un mot court (normale, soir, groupe…).");
  const places = c.places ?? 30;
  if (!entier(places, 0, PLACES_MAX)) throw new Refus(400, `Le nombre de places va de 0 à ${PLACES_MAX}.`);

  const dates = [];
  for (let j = c.de; j <= a; j = ajouterJours(j, 1)) if (jours.includes(jourSemaine(j))) dates.push(j);
  const heures = [...new Set(c.heures)];
  if (!dates.length) return json({ creees: 0, deja_la: 0 });
  // Une seule requête pour toute la série ; une séance qui existe déjà (même jour, même heure) est laissée telle quelle.
  const r = await env.DB.prepare(
    `INSERT OR IGNORE INTO seances (jour, heure, formules, genre, places, ouverte)
     SELECT j.value, h.value, ?3, ?4, ?5, 1 FROM json_each(?1) j, json_each(?2) h`
  ).bind(JSON.stringify(dates), JSON.stringify(heures), formules, genre, places).run();
  const creees = r.meta.changes;
  return json({ creees, deja_la: dates.length * heures.length - creees }, 201);
}

async function modifierSeance(id, request, env) {
  const c = await lireCorps(request, CORPS_GERANT);
  let formules = null, genre = null, places = null, ouverte = null;
  if (c.formules !== undefined && !(formules = formulesDe(c.formules))) throw new Refus(400, "Choisissez les formules : complète, découverte ou les deux.");
  if (c.genre !== undefined && !(genre = texte(c.genre, 1, 30))) throw new Refus(400, "Le genre de séance est un mot court.");
  if (c.places !== undefined) { if (!entier(c.places, 0, PLACES_MAX)) throw new Refus(400, `Le nombre de places va de 0 à ${PLACES_MAX}.`); places = c.places; }
  if (c.ouverte !== undefined) { if (typeof c.ouverte !== "boolean") throw new Refus(400, "« ouverte » vaut true ou false."); ouverte = c.ouverte ? 1 : 0; }
  if (formules === null && genre === null && places === null && ouverte === null) throw new Refus(400, "Rien à modifier.");
  const t = maintenant();
  // On ne peut pas descendre sous le nombre de places déjà prises (contrôlé dans la même requête).
  const s = await env.DB.prepare(
    `UPDATE seances AS s SET formules = COALESCE(?3, formules), genre = COALESCE(?4, genre),
            places = COALESCE(?5, places), ouverte = COALESCE(?6, ouverte)
      WHERE s.id = ?2 AND (?5 IS NULL OR ?5 >= ${PRISES})
     RETURNING id, jour, heure, formules, genre, places, ouverte`
  ).bind(t, id, formules, genre, places, ouverte).first();
  if (!s) {
    const la = await env.DB.prepare(`SELECT ${PRISES} AS prises FROM seances s WHERE s.id = ?2`).bind(t, id).first();
    if (!la) throw new Refus(404, "Cette séance n'existe pas.");
    throw new Refus(409, `Impossible : ${la.prises} places sont déjà prises à cette séance.`, { prises: la.prises });
  }
  return json({ seance: { ...s, formules: s.formules.split(","), ouverte: !!s.ouverte } });
}

async function supprimerSeance(id, env) {
  const t = maintenant();
  /* Les deux requêtes passent ensemble (batch = une transaction) : s'il reste une réservation active,
     aucune ne fait rien. Sinon les anciennes lignes (annulées, paniers expirés) partent avec la séance. */
  const r = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM reservations WHERE seance_id = ?2
          AND NOT EXISTS (SELECT 1 FROM reservations WHERE seance_id = ?2 AND ${ACTIVE})`
    ).bind(t, id),
    env.DB.prepare(`DELETE FROM seances WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM reservations WHERE seance_id = ?1)`).bind(id),
  ]);
  if (r[1].meta.changes) return json({ supprimee: id });
  const la = await env.DB.prepare(`SELECT id FROM seances WHERE id = ?1`).bind(id).first();
  if (!la) throw new Refus(404, "Cette séance n'existe pas.");
  throw new Refus(409, "Impossible de supprimer : il y a des réservations à cette séance. Annulez-les d'abord, ou fermez la séance.");
}

// ---------- gérant : blocages et annulations ----------
async function creerBlocage(request, env) {
  const c = await lireCorps(request, CORPS_GERANT);
  if (!entier(c.seance_id, 1, Number.MAX_SAFE_INTEGER)) throw new Refus(400, "Choisissez une séance.");
  if (!ORIGINES.includes(c.origine) || c.origine === "site") throw new Refus(400, "Dites d'où vient la réservation (getyourguide, booking, téléphone…).");
  const toute = c.toute === true;
  if (!toute && !entier(c.personnes, 1, PLACES_MAX)) throw new Refus(400, "Donnez le nombre de personnes, ou « toute » la séance.");
  let reference = null;
  if (c.reference !== undefined && c.reference !== null && c.reference !== "" && !(reference = texte(c.reference, 1, 200))) {
    throw new Refus(400, "La note est trop longue (200 caractères au plus).");
  }
  const t = maintenant();
  /* Même contrôle atomique que pour le public. « Toute la séance » : on prend exactement ce qui reste,
     calculé dans la requête elle-même. Le gérant peut bloquer une séance fermée ou passée. */
  const requete = toute
    ? `INSERT INTO reservations (seance_id, origine, adultes, statut, reference, cree)
       SELECT s.id, ?3, s.places - ${PRISES}, 'bloquee', ?4, ?1 FROM seances s
        WHERE s.id = ?2 AND s.places - ${PRISES} >= 1
       RETURNING id, adultes`
    : `INSERT INTO reservations (seance_id, origine, adultes, statut, reference, cree)
       SELECT s.id, ?3, ?5, 'bloquee', ?4, ?1 FROM seances s
        WHERE s.id = ?2 AND s.places - ${PRISES} >= ?5
       RETURNING id, adultes`;
  const liens = [t, c.seance_id, c.origine, reference];
  if (!toute) liens.push(c.personnes);
  const ligne = await env.DB.prepare(requete).bind(...liens).first();
  if (!ligne) {
    const s = await env.DB.prepare(`SELECT s.places - ${PRISES} AS libres FROM seances s WHERE s.id = ?2`).bind(t, c.seance_id).first();
    if (!s) throw new Refus(404, "Cette séance n'existe pas.");
    const libres = Math.max(0, s.libres);
    throw new Refus(409, libres ? `Il ne reste que ${libres} place${libres > 1 ? "s" : ""} à cette séance.` : "Cette séance est déjà complète.", { libres });
  }
  return json({ blocage: { id: ligne.id, seance_id: c.seance_id, origine: c.origine, personnes: ligne.adultes, statut: "bloquee", reference } }, 201);
}

/* Retirer un blocage : la ligne reste (statut « annulee ») pour garder la trace, les places sont rendues. */
async function retirerBlocage(id, env) {
  const r = await env.DB.prepare(`UPDATE reservations SET statut = 'annulee' WHERE id = ?1 AND statut = 'bloquee'`).bind(id).run();
  if (r.meta.changes) return json({ retire: id });
  const la = await env.DB.prepare(`SELECT statut FROM reservations WHERE id = ?1`).bind(id).first();
  if (!la) throw new Refus(404, "Ce blocage n'existe pas.");
  throw new Refus(409, "Ce n'est pas un blocage : pour une réservation d'un client, utilisez « annuler ».");
}

/* Annuler une réservation d'un client.
   - « attente » : annulée, places rendues ; si une session Stripe est ouverte, on la ferme pour qu'elle ne puisse plus être payée.
   - « payee » par Stripe : on rembourse d'abord tout le paiement (POST /v1/refunds), et seulement si Stripe accepte on annule.
     Si Stripe refuse, RIEN n'est annulé et le gérant lit pourquoi. { "sans_remboursement": true } annule sans rembourser
     (par exemple si le remboursement a déjà été fait à la main dans Stripe).
   - « annulee » avec l'alerte « payee-sans-place » : même route, elle rembourse et efface l'alerte.
   La ligne est lue avec « SELECT * » : cela marche aussi sur une base qui n'a pas encore les colonnes du paiement. */
async function annulerReservation(id, request, env, url) {
  let c = {};
  if ((request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json") && request.body) c = await lireCorps(request, CORPS_GERANT);
  if (c.sans_remboursement !== undefined && typeof c.sans_remboursement !== "boolean") throw new Refus(400, "« sans_remboursement » vaut true ou false.");
  const la = await env.DB.prepare(`SELECT * FROM reservations WHERE id = ?1`).bind(id).first();
  if (!la) throw new Refus(404, "Cette réservation n'existe pas.");
  if (la.statut === "bloquee") throw new Refus(409, "C'est un blocage : utilisez « retirer le blocage ».");
  const aRembourser = !!la.stripe_paiement && la.rembourse == null && (la.statut === "payee" || la.alerte === "payee-sans-place");
  if (la.statut === "annulee" && !aRembourser) throw new Refus(409, "Cette réservation est déjà annulée.");

  if (aRembourser && c.sans_remboursement !== true) {
    if (!env.STRIPE_CLE) throw new Refus(503, "Cette réservation a été payée par Stripe, mais Stripe n'est plus réglé sur ce site : le remboursement est impossible d'ici. Rien n'a été annulé.");
    let remb;
    try {
      remb = await stripe(env, url, "POST", "/v1/refunds", [["payment_intent", la.stripe_paiement], ["reason", "requested_by_customer"], ["metadata[reservation_id]", String(id)]], `remb-${id}-${la.cree}`);
    } catch (e) {
      if (!(e instanceof ErreurStripe)) throw e;
      console.error("Stripe, remboursement :", e.message);
      throw new Refus(502, "Stripe a refusé le remboursement, rien n'a été annulé." + (e.pourGerant ? " Réponse de Stripe : " + e.pourGerant : " Réessayez dans un instant."), { stripe: e.codeStripe || null });
    }
    const montant = Number.isInteger(remb.amount) && remb.amount >= 0 ? remb.amount : (la.paye ?? la.montant);
    await env.DB.prepare(`UPDATE reservations SET statut = 'annulee', rembourse = ?2, alerte = NULL WHERE id = ?1`).bind(id, montant).run();
    return json({ annulee: id, rembourse: montant });
  }
  if (aRembourser) {
    // annulation voulue sans remboursement ; l'alerte « sans place », s'il y en avait une, est levée par le gérant
    await env.DB.prepare(`UPDATE reservations SET statut = 'annulee', alerte = NULL WHERE id = ?1`).bind(id).run();
    return json({ annulee: id, rembourse: 0 });
  }
  const r = await env.DB.prepare(`UPDATE reservations SET statut = 'annulee' WHERE id = ?1 AND statut IN ('attente', 'payee')`).bind(id).run();
  if (!r.meta.changes) throw new Refus(409, "Cette réservation est déjà annulée.");
  if (la.statut === "attente" && la.stripe_session && env.STRIPE_CLE) {
    // On ferme la page de paiement. Si cela échoue (déjà payée…), le paiement qui arriverait suit le cas limite décrit plus haut.
    try { await stripe(env, url, "POST", `/v1/checkout/sessions/${encodeURIComponent(la.stripe_session)}/expire`); } catch { /* sans gravité */ }
  }
  return json({ annulee: id });
}

/* Pour l'essai local seulement : fait expirer tout de suite un panier « attente ». */
async function essaiExpirer(id, env) {
  const r = await env.DB.prepare(`UPDATE reservations SET expire = ?1 WHERE id = ?2 AND statut = 'attente'`).bind(maintenant() - 1, id).run();
  return json({ expiree: r.meta.changes ? id : null });
}

// ---------- l'aiguillage ----------
function refusMethode(...permises) {
  return json({ erreur: "Cette action n'est pas possible à cette adresse." }, 405, { Allow: permises.join(", ") });
}

async function api(request, env, url) {
  const chemin = url.pathname.replace(/\/+$/, ""), m = request.method;
  if (!env.DB) return json({ erreur: "La base de données n'est pas branchée." }, 503);

  // Avant le contrôle d'origine : Stripe n'est pas une page de ce site, c'est sa signature qui est vérifiée.
  if (chemin === "/api/stripe/webhook") return m === "POST" ? webhookStripe(request, env) : refusMethode("POST");

  // Pas de CORS : une page d'un autre site ne peut rien écrire ici.
  const origine = request.headers.get("Origin");
  if (m !== "GET" && origine && origine !== url.origin) return json({ erreur: "Demande refusée : elle ne vient pas de ce site." }, 403);

  if (chemin === "/api/seances") return m === "GET" ? listeSeances(url, env) : refusMethode("GET");
  if (chemin === "/api/reservations") return m === "POST" ? creerReservation(request, env, url) : refusMethode("POST");

  if (chemin === "/api/reservations/etat") return m === "GET" ? etatReservation(url, env) : refusMethode("GET");
  if (chemin === "/api/reservations/abandon") return m === "POST" ? abandonReservation(request, env, url) : refusMethode("POST");

  if (chemin === "/api/gestion" || chemin.startsWith("/api/gestion/")) {
    const refus = await accesGerant(request, env, url);
    if (refus) return refus;
    const reste = chemin.slice("/api/gestion".length);
    let r;
    if (reste === "/periode") return m === "GET" ? gestionPeriode(url, env) : refusMethode("GET");
    if (reste === "/seances") return m === "POST" ? creerSeances(request, env) : refusMethode("POST");
    if ((r = /^\/seances\/([1-9]\d{0,14})$/.exec(reste))) {
      if (m === "PATCH") return modifierSeance(Number(r[1]), request, env);
      if (m === "DELETE") return supprimerSeance(Number(r[1]), env);
      return refusMethode("PATCH", "DELETE");
    }
    if (reste === "/blocages") return m === "POST" ? creerBlocage(request, env) : refusMethode("POST");
    if ((r = /^\/blocages\/([1-9]\d{0,14})$/.exec(reste))) return m === "DELETE" ? retirerBlocage(Number(r[1]), env) : refusMethode("DELETE");
    if ((r = /^\/reservations\/([1-9]\d{0,14})\/annuler$/.exec(reste))) return m === "POST" ? annulerReservation(Number(r[1]), request, env, url) : refusMethode("POST");
    if (essaiLocal(env, url) && (r = /^\/essai\/expirer\/([1-9]\d{0,14})$/.exec(reste))) return m === "POST" ? essaiExpirer(Number(r[1]), env) : refusMethode("POST");
  }
  return json({ erreur: "Adresse inconnue." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      try {
        return await api(request, env, url);
      } catch (e) {
        if (e instanceof Refus) return json({ erreur: e.message, ...e.plus }, e.code);
        console.error("Erreur du serveur :", e && e.message);
        return json({ erreur: "Le serveur a eu un problème. Réessayez dans un instant." }, 500);
      }
    }
    // Tout le reste : les fichiers du site.
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Page introuvable.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  },
};

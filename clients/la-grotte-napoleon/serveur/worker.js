/* La Grotte Napoléon : le programme côté serveur (Cloudflare Worker, module ES, aucune dépendance).
   Il répond sous /api/* et laisse tout le reste aux fichiers du site (env.ASSETS).
   La base est une D1 (env.DB), ses tables sont dans schema.sql.

   Public :
     GET  /api/seances?de=AAAA-MM-JJ&a=AAAA-MM-JJ   séances ouvertes et places libres
     POST /api/reservations                         réservation « attente » (15 minutes pour payer)
   Gérant (protégé par Cloudflare Access, voir accesGerant) :
     GET    /api/gestion/periode?de=…&a=…           séances et réservations, avec les noms
     POST   /api/gestion/seances                    créer des séances en série
     PATCH  /api/gestion/seances/<id>               modifier, fermer, rouvrir
     DELETE /api/gestion/seances/<id>               supprimer (refusé s'il reste des réservations actives)
     POST   /api/gestion/blocages                   bloquer des places (ou toute la séance)
     DELETE /api/gestion/blocages/<id>              retirer un blocage
     POST   /api/gestion/reservations/<id>/annuler  annuler une réservation

   Aucune clé dans ce fichier : les secrets se rangent dans Cloudflare (« Variables and Secrets »). */

// ---------- réglages ----------
const TARIFS = {                       // en centimes
  complete:   { adulte: 4800, enfant: 3000 },   // enfant : 7 à 12 ans
  decouverte: { adulte: 1500, enfant: 1500 },   // 15 € par personne
};                                     // moins de 7 ans : gratuit, mais une place
const FORMULES = ["complete", "decouverte"];
const ORIGINES = ["site", "getyourguide", "booking", "viator", "tripadvisor", "telephone", "sur-place", "groupe", "autre"];
const LANGUES = ["fr", "en", "it", "de", "es", "co"];
const ATTENTE_S = 15 * 60;             // durée d'un panier en cours de paiement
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
  return json({ de, a, tarifs: TARIFS, seances: results.map(seancePublique) }, 200, { "Cache-Control": "public, max-age=30" });
}

async function creerReservation(request, env) {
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
  const t = maintenant(), expire = t + ATTENTE_S, ici = iciMaintenant();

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

  /* ICI VIENDRA STRIPE CHECKOUT (pas encore fait) :
     1. créer une session Stripe Checkout (compte Stripe du client, clé dans les secrets Cloudflare, jamais ici)
        avec le montant calculé ci-dessus, l'e-mail, la langue, et l'identifiant de la réservation en « client_reference_id » ;
     2. écrire son identifiant dans reservations.stripe_session ;
     3. renvoyer l'adresse de paiement à la page à la place de « a-brancher ».
     Le webhook Stripe (une route POST /api/stripe, signature vérifiée avec le secret du webhook) passera ensuite
     la réservation de « attente » à « payee » (checkout.session.completed), ou la laissera expirer.
     À régler à ce moment-là : Stripe ne laisse pas une session de paiement expirer avant 30 minutes (à vérifier),
     alors que les places ne sont gardées que 15 minutes ; il faudra donc soit garder 30 minutes, soit, à l'arrivée
     d'un paiement après l'expiration, revérifier les places (même requête atomique) et rembourser s'il n'y en a plus. */
  return json({
    reservation: { id: ligne.id, seance_id: c.seance_id, formule: c.formule, adultes, enfants, petits, statut: "attente", expire, montant, langue },
    paiement: "a-brancher",
  }, 201);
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
  const [seances, reservations] = await env.DB.batch([
    env.DB.prepare(
      `SELECT s.id, s.jour, s.heure, s.formules, s.genre, s.places, s.ouverte, s.places - ${PRISES} AS libres
         FROM seances s WHERE s.jour BETWEEN ?2 AND ?3 ORDER BY s.jour, s.heure`
    ).bind(t, de, a),
    env.DB.prepare(
      `SELECT r.id, r.seance_id, r.origine, r.formule, r.adultes, r.enfants, r.petits, r.statut, r.expire,
              r.nom, r.email, r.telephone, r.langue, r.montant, r.reference, r.cree,
              CASE WHEN r.statut IN ('payee', 'bloquee') OR (r.statut = 'attente' AND r.expire > ?1) THEN 1 ELSE 0 END AS active
         FROM reservations r JOIN seances s ON s.id = r.seance_id
        WHERE s.jour BETWEEN ?2 AND ?3 ORDER BY r.id`
    ).bind(t, de, a),
  ]);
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

/* Annuler une réservation d'un client. Le remboursement Stripe n'est PAS fait ici (à brancher avec Stripe). */
async function annulerReservation(id, env) {
  const r = await env.DB.prepare(`UPDATE reservations SET statut = 'annulee' WHERE id = ?1 AND statut IN ('attente', 'payee')`).bind(id).run();
  if (r.meta.changes) return json({ annulee: id });
  const la = await env.DB.prepare(`SELECT statut FROM reservations WHERE id = ?1`).bind(id).first();
  if (!la) throw new Refus(404, "Cette réservation n'existe pas.");
  if (la.statut === "bloquee") throw new Refus(409, "C'est un blocage : utilisez « retirer le blocage ».");
  throw new Refus(409, "Cette réservation est déjà annulée.");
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

  // Pas de CORS : une page d'un autre site ne peut rien écrire ici.
  const origine = request.headers.get("Origin");
  if (m !== "GET" && origine && origine !== url.origin) return json({ erreur: "Demande refusée : elle ne vient pas de ce site." }, 403);

  if (chemin === "/api/seances") return m === "GET" ? listeSeances(url, env) : refusMethode("GET");
  if (chemin === "/api/reservations") return m === "POST" ? creerReservation(request, env) : refusMethode("POST");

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
    if ((r = /^\/reservations\/([1-9]\d{0,14})\/annuler$/.exec(reste))) return m === "POST" ? annulerReservation(Number(r[1]), env) : refusMethode("POST");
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

/* La Grotte Napoléon : un FAUX Stripe pour les essais en local. Il ne parle jamais au vrai Stripe et ne sert jamais en ligne.
   Il répond comme l'API de Stripe pour ce dont worker.js a besoin :
     POST /v1/checkout/sessions              créer une session de paiement
     GET  /v1/checkout/sessions/<id>         la relire
     POST /v1/checkout/sessions/<id>/expire  la fermer
     POST /v1/refunds                        rembourser
   et il montre une page de paiement minimale (GET /payer/<id>) avec « Payer » et « Abandonner ».
   Il vérifie ce qu'il reçoit comme le ferait Stripe : clé dans « Authorization: Bearer », corps en
   application/x-www-form-urlencoded, champs obligatoires, « expires_at » entre 30 minutes et 24 heures, clé d'idempotence.

   Seul :      node faux-stripe.mjs            (port 8812 ; réglages par variables : PORT_STRIPE, CLE_STRIPE, SECRET_WEBHOOK)
   Dans essai.mjs : import { lancerFauxStripe } from "./faux-stripe.mjs"

   Pour simuler une panne (essais) : POST /_essai/refus {"quoi": "sessions" | "refunds" | "muet" | null}
   Pour voir ce qu'il a reçu :       GET  /_essai/journal */
import http from "node:http";
import crypto from "node:crypto";

const LANGUES_STRIPE = ["auto", "bg", "cs", "da", "de", "el", "en", "en-GB", "es", "es-419", "et", "fi", "fil", "fr", "fr-CA", "hr", "hu", "id", "it", "ja", "ko", "lt", "lv", "ms", "mt", "nb", "nl", "pl", "pt", "pt-BR", "ro", "ru", "sk", "sl", "sv", "th", "tr", "vi", "zh", "zh-HK", "zh-TW"];

/* La signature d'un message webhook, comme Stripe la fait : « t=…,v1=HMAC-SHA256(t + "." + corps) ». */
export function signer(corps, secret, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${corps}`).digest("hex");
  // v0 : Stripe en ajoute une fausse dans ses environnements de test, il faut savoir l'ignorer
  return `t=${t},v1=${v1},v0=${"0".repeat(64)}`;
}

export function lancerFauxStripe({ port = 8812, cle = "sk_test_factice", secretWebhook = "whsec_factice" } = {}) {
  const etat = {
    sessions: new Map(),      // id -> session
    remboursements: [],
    journal: [],              // chaque demande reçue : { methode, chemin, entetes, champs }
    idempotence: new Map(),   // clé -> { corps, code, reponse }
    refus: null,              // "sessions", "refunds" : la prochaine demande de ce genre est refusée ; "muet" : ne répond pas
    evenements: 0,
  };
  const base = `http://127.0.0.1:${port}`;   // 127.0.0.1 et non « localhost » : le Worker local ne trouve pas toujours ::1
  const erreur = (res, code, type, message, codeErreur) => repondre(res, code, { error: { type, message, ...(codeErreur ? { code: codeErreur } : {}) } });
  function repondre(res, code, donnees) {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(donnees));
    return { code, donnees };
  }
  const lire = (req) => new Promise((ok) => { const m = []; req.on("data", (x) => m.push(x)); req.on("end", () => ok(Buffer.concat(m).toString("utf8"))); });

  /* Envoie un événement signé au site (son adresse est celle de « success_url »). */
  async function evenement(type, session, { secret = secretWebhook, t, id } = {}) {
    const corps = JSON.stringify({ id: id || `evt_faux_${++etat.evenements}`, object: "event", type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object: publique(session) } });
    const r = await fetch(new URL(session.success_url).origin + "/api/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": signer(corps, secret, t) }, body: corps });
    return { code: r.status, d: await r.json().catch(() => null), corps };
  }
  const publique = (s) => ({ ...s, url: s.status === "open" ? s.url : null });
  function payer(s) {
    if (s.status !== "open") return false;
    s.status = "complete"; s.payment_status = "paid"; s.payment_intent = "pi_faux_" + s.id.slice(-12);
    return true;
  }
  function expirer(s) { if (s.status !== "open") return false; s.status = "expired"; return true; }

  const serveur = http.createServer(async (req, res) => {
    const url = new URL(req.url, base), chemin = url.pathname, corps = await lire(req);

    // ----- la page de paiement, vue par le client -----
    let m;
    if ((m = /^\/payer\/(cs_test_[A-Za-z0-9]+)$/.exec(chemin)) && req.method === "GET") {
      const s = etat.sessions.get(m[1]);
      res.writeHead(s ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
      if (!s) return res.end("<p>Session inconnue.</p>");
      const lignes = s.lignes.map((l) => `<li>${l.quantite} × ${l.nom} : ${(l.quantite * l.prix / 100).toFixed(2)} €<br><small>${l.description || ""}</small></li>`).join("");
      return res.end(`<!doctype html><html lang="${s.locale || "fr"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Faux Stripe : page de paiement d'essai</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:440px;margin:40px auto;padding:0 16px">
<h1 style="font-size:20px">Faux Stripe (essai local)</h1>
<p>${s.customer_email || ""}</p><ul>${lignes}</ul>
<p><b id="total">Total : ${(s.amount_total / 100).toFixed(2)} €</b> · état : ${s.status}</p>
<form method="post" action="/payer/${s.id}/payer" style="display:inline"><button id="payer" style="font-size:16px;padding:10px 18px">Payer</button></form>
<form method="post" action="/payer/${s.id}/payer?sans-webhook=1" style="display:inline"><button id="payerSansWebhook" style="font-size:16px;padding:10px 18px">Payer (webhook en retard)</button></form>
<p><a id="abandonner" href="${s.cancel_url}">Abandonner</a></p></body></html>`);
    }
    if ((m = /^\/payer\/(cs_test_[A-Za-z0-9]+)\/payer$/.exec(chemin)) && req.method === "POST") {
      const s = etat.sessions.get(m[1]);
      if (!s || !payer(s)) { res.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Cette session n'est plus ouverte."); }
      if (!url.searchParams.has("sans-webhook")) await evenement("checkout.session.completed", s).catch(() => {});
      res.writeHead(303, { Location: s.success_url.replace("{CHECKOUT_SESSION_ID}", s.id) });
      return res.end();
    }

    // ----- les commandes des essais -----
    if (chemin === "/_essai/refus" && req.method === "POST") { etat.refus = JSON.parse(corps || "{}").quoi || null; return repondre(res, 200, { refus: etat.refus }); }
    if (chemin === "/_essai/journal") return repondre(res, 200, { journal: etat.journal, sessions: [...etat.sessions.values()], remboursements: etat.remboursements });

    // ----- l'API -----
    if (!chemin.startsWith("/v1/")) return erreur(res, 404, "invalid_request_error", "Unrecognized request URL.");
    const champs = [...new URLSearchParams(corps)], lu = Object.fromEntries(champs);
    etat.journal.push({ methode: req.method, chemin, entetes: req.headers, champs, corps });
    if (req.headers.authorization !== "Bearer " + cle) return erreur(res, 401, "invalid_request_error", "Invalid API Key provided: " + String(req.headers.authorization || "").slice(7, 15) + "********");
    if (req.method === "POST" && corps && !/^application\/x-www-form-urlencoded/.test(req.headers["content-type"] || "")) return erreur(res, 400, "invalid_request_error", "Invalid request: unsupported Content-Type.");
    if (etat.refus === "muet") { etat.refus = null; return; }   // ne répond jamais : le Worker doit abandonner tout seul

    // la même clé d'idempotence rend la même réponse ; avec d'autres champs, c'est une erreur
    const cleIdem = req.method === "POST" ? req.headers["idempotency-key"] : null;
    if (cleIdem && etat.idempotence.has(cleIdem)) {
      const deja = etat.idempotence.get(cleIdem);
      if (deja.corps !== corps) return erreur(res, 400, "idempotency_error", "Keys for idempotent requests can only be used with the same parameters they were first used with.");
      return repondre(res, deja.code, deja.reponse);
    }
    const garder = (r) => { if (cleIdem) etat.idempotence.set(cleIdem, { corps, code: r.code, reponse: r.donnees }); return r; };

    if (chemin === "/v1/checkout/sessions" && req.method === "POST") {
      if (etat.refus === "sessions") { etat.refus = null; return erreur(res, 402, "api_error", "Refus simulé par le faux Stripe.", "refus_simule"); }
      const t = Math.floor(Date.now() / 1000), faute = (p, quoi) => erreur(res, 400, "invalid_request_error", `${quoi} (${p})`, "parameter_invalid");
      if (lu.mode !== "payment") return faute("mode", "Invalid mode");
      if (!lu.success_url || !/^https?:\/\//.test(lu.success_url)) return faute("success_url", "Missing required param");
      if (lu.cancel_url && !/^https?:\/\//.test(lu.cancel_url)) return faute("cancel_url", "Not a valid URL");
      if (lu.locale && !LANGUES_STRIPE.includes(lu.locale)) return faute("locale", "Invalid locale");
      if (lu.customer_email && !/^[^\s@]+@[^\s@]+$/.test(lu.customer_email)) return faute("customer_email", "Invalid email address");
      if ((lu.client_reference_id || "").length > 200) return faute("client_reference_id", "Too long");
      const exp = lu.expires_at === undefined ? t + 86400 : Number(lu.expires_at);
      if (!Number.isInteger(exp) || exp < t + 30 * 60 || exp > t + 24 * 3600) return faute("expires_at", "The `expires_at` timestamp must be between 30 minutes and 24 hours from Checkout Session creation.");
      const lignes = [];
      for (let i = 0; lu[`line_items[${i}][quantity]`] !== undefined || lu[`line_items[${i}][price_data][currency]`] !== undefined; i++) {
        const l = (k) => lu[`line_items[${i}]${k}`];
        const quantite = Number(l("[quantity]")), prix = Number(l("[price_data][unit_amount]")), nom = l("[price_data][product_data][name]");
        if (!Number.isInteger(quantite) || quantite < 1) return faute(`line_items[${i}][quantity]`, "Invalid integer");
        if (!/^[a-z]{3}$/.test(l("[price_data][currency]") || "")) return faute(`line_items[${i}][price_data][currency]`, "Invalid currency");
        if (!/^\d+$/.test(l("[price_data][unit_amount]") || "")) return faute(`line_items[${i}][price_data][unit_amount]`, "Invalid integer");
        if (!nom) return faute(`line_items[${i}][price_data][product_data][name]`, "Missing required param");
        lignes.push({ quantite, prix, nom, description: l("[price_data][product_data][description]"), devise: l("[price_data][currency]") });
      }
      if (!lignes.length) return faute("line_items", "Missing required param");
      const connus = /^(mode|locale|customer_email|client_reference_id|expires_at|success_url|cancel_url|metadata\[[a-z_]+\]|payment_intent_data\[metadata\]\[[a-z_]+\]|line_items\[\d+\]\[quantity\]|line_items\[\d+\]\[price_data\]\[(currency|unit_amount)\]|line_items\[\d+\]\[price_data\]\[product_data\]\[(name|description)\])$/;
      const inconnu = champs.find(([k]) => !connus.test(k));
      if (inconnu) return faute(inconnu[0], "Received unknown parameter");
      const id = "cs_test_" + crypto.randomBytes(24).toString("hex");
      const total = lignes.reduce((n, l) => n + l.quantite * l.prix, 0);
      const metadata = Object.fromEntries(champs.filter(([k]) => /^metadata\[/.test(k)).map(([k, v]) => [k.slice(9, -1), v]));
      const s = {
        id, object: "checkout.session", mode: "payment", status: "open", payment_status: "unpaid", payment_intent: null, livemode: false,
        amount_subtotal: total, amount_total: total, currency: lignes[0].devise, created: t, expires_at: exp,
        client_reference_id: lu.client_reference_id ?? null, customer_email: lu.customer_email ?? null, locale: lu.locale ?? null, metadata,
        success_url: lu.success_url, cancel_url: lu.cancel_url ?? null, url: `${base}/payer/${id}`, lignes,
      };
      etat.sessions.set(id, s);
      return garder(repondre(res, 200, publique(s)));
    }
    if ((m = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(chemin)) && req.method === "GET") {
      const s = etat.sessions.get(decodeURIComponent(m[1]));
      return s ? repondre(res, 200, publique(s)) : erreur(res, 404, "invalid_request_error", "No such checkout.session", "resource_missing");
    }
    if ((m = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(chemin)) && req.method === "POST") {
      const s = etat.sessions.get(decodeURIComponent(m[1]));
      if (!s) return erreur(res, 404, "invalid_request_error", "No such checkout.session", "resource_missing");
      if (!expirer(s)) return erreur(res, 400, "invalid_request_error", "Only Checkout Sessions with a status in [\"open\"] can be expired.", "checkout_session_not_expireable");
      return garder(repondre(res, 200, publique(s)));
    }
    if (chemin === "/v1/refunds" && req.method === "POST") {
      if (etat.refus === "refunds") { etat.refus = null; return erreur(res, 402, "api_error", "Refus simulé par le faux Stripe.", "refus_simule"); }
      const s = [...etat.sessions.values()].find((x) => x.payment_intent && x.payment_intent === lu.payment_intent);
      if (!s) return erreur(res, 404, "invalid_request_error", "No such payment_intent", "resource_missing");
      if (s.rembourse) return erreur(res, 400, "invalid_request_error", "Charge has already been refunded.", "charge_already_refunded");
      s.rembourse = true;
      const remb = { id: "re_faux_" + (etat.remboursements.length + 1), object: "refund", amount: s.amount_total, currency: s.currency, payment_intent: s.payment_intent, reason: lu.reason ?? null, status: "succeeded" };
      etat.remboursements.push(remb);
      return garder(repondre(res, 200, remb));
    }
    return erreur(res, 404, "invalid_request_error", `Unrecognized request URL (${req.method}: ${chemin}).`);
  });

  return new Promise((ok, non) => {
    serveur.once("error", non);
    serveur.listen(port, "127.0.0.1", () => ok({
      etat, base, evenement, payer, expirer, signer: (corps, t, secret = secretWebhook) => signer(corps, secret, t),
      session: (id) => etat.sessions.get(id),
      arreter: () => new Promise((fin) => { serveur.closeAllConnections?.(); serveur.close(() => fin()); }),
    }));
  });
}

// lancé seul : un faux Stripe qui tourne jusqu'à ce qu'on l'arrête
if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  const port = Number(process.env.PORT_STRIPE || 8812);
  await lancerFauxStripe({ port, cle: process.env.CLE_STRIPE || "sk_test_factice", secretWebhook: process.env.SECRET_WEBHOOK || "whsec_factice" });
  console.log(`Faux Stripe lancé sur http://127.0.0.1:${port} (essai local seulement).`);
}

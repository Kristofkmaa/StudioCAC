/* La Grotte Napoléon : le script commun (langues, séances, chapeau, réservation). */
(() => {
  const $ = id => document.getElementById(id);
  const T = window.TEXTES, LANGUES = ["fr", "en", "it", "de", "es", "co"];
  const calme = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* on arrive toujours tout en haut de la page, même en revenant en arrière ou en rechargeant (sauf un lien vers une section, #…) */
  history.scrollRestoration = "manual";
  /* sans glisser (le défilement doux du site ne doit pas jouer ici) ; et quand le site est affiché dans un cadre (l'aperçu dans Claude),
     scrollIntoView remonte aussi la page qui l'entoure, sinon on arriverait à la hauteur où l'on était sur la page d'avant */
  const enHaut = () => { scrollTo({ top: 0, left: 0, behavior: "instant" }); if (window.top !== window) document.documentElement.scrollIntoView({ block: "start", behavior: "instant" }); };
  let bouge = false;
  ["wheel", "touchstart", "keydown"].forEach(t => addEventListener(t, () => bouge = true, { once: true, passive: true }));
  if (!location.hash) { enHaut(); requestAnimationFrame(enHaut); addEventListener("load", () => { if (!bouge) enHaut(); }); }
  addEventListener("pageshow", e => { if (e.persisted && !location.hash) enHaut(); });

  /* ---------- la langue : l'adresse (?lang=), le dernier choix, puis celle du téléphone ---------- */
  let L = new URLSearchParams(location.search).get("lang");
  if (LANGUES.includes(L)) { try { localStorage.setItem("grotte-langue", L); } catch (e) {} }  /* ?lang= vaut pour les pages suivantes */
  else { try { L = localStorage.getItem("grotte-langue"); } catch (e) {} }
  if (!LANGUES.includes(L)) L = (navigator.languages || [navigator.language || "fr"]).map(x => x.slice(0, 2).toLowerCase()).find(x => LANGUES.includes(x)) || "fr";
  /* la langue suit aussi dans l'adresse de chaque lien du site : elle reste la même d'une page à l'autre même quand l'appareil
     ne garde rien (navigation privée, aperçu dans Claude) */
  document.addEventListener("click", e => {
    const a = e.target.closest("a[href]"); if (!a || /^(https?:|mailto:|tel:|#)/.test(a.getAttribute("href"))) return;
    const u = new URL(a.getAttribute("href"), location.href);
    if (u.origin !== location.origin || u.pathname === location.pathname) return;  /* une ancre de la même page : rien à changer */
    u.searchParams.set("lang", L); a.href = u.href;
  }, true);
  const t = (k, n) => { const s = (T[L] && T[L][k]) ?? T.fr[k] ?? ""; return n == null ? s : s.replace("{n}", n); };
  const locale = () => L === "co" ? "fr" : L;

  /* les dates : le corse a ses propres noms de jours et de mois */
  const D = window.DATES_CORSE;
  const jourLong = d => L === "co" ? `${D.jours[d.getDay()]} ${d.getDate()} ${D.mois[d.getMonth()]}` : d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
  const moisAn = d => L === "co" ? `${D.mois[d.getMonth()]} ${d.getFullYear()}` : d.toLocaleDateString(locale(), { month: "long", year: "numeric" });
  const jourCourt = i => { const d = new Date(2024, 0, 1 + i); return L === "co" ? D.jours[d.getDay()].slice(0, 2) : d.toLocaleDateString(locale(), { weekday: "short" }).replace(".", "").slice(0, 3); };
  const heure = m => { const h = Math.floor(m / 60), mn = m % 60; return L === "fr" ? `${h}&nbsp;h${mn ? `&nbsp;${String(mn).padStart(2, "0")}` : ""}` : `${h}:${String(mn).padStart(2, "0")}`; };
  const euros = n => `${n.toLocaleString("fr-FR").replace(/\s/g, "&nbsp;")}&nbsp;€`;  /* 1&nbsp;000&nbsp;€ */
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const plus = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const auj = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

  /* ---------- les séances : une seule salle de 30 places ; les heures sont celles du calendrier de réservation de la Grotte ---------- */
  const PLACES = 30;
  const HEURES = { complete: [720, 810], decouverte: [720, 810, 900, 960] };
  const PRIX = { complete: { adulte: 48, enfant: 30 }, decouverte: { adulte: 15, enfant: 15 } };
  const toutes = [...new Set([...HEURES.complete, ...HEURES.decouverte])].sort((a, b) => a - b);
  /* ---------- les vraies places, en direct : le calendrier WooCommerce Bookings du site de la Grotte (lagrottenapoleon.fr), le même qui
     reçoit aujourd'hui les réservations. Une seule demande pour les douze mois à venir (environ 5 s), gardée 5 minutes dans l'onglet.
     dispo = { complete: { "2027-04-15": { 720: 30, 810: 28 } }, decouverte: {…} } ; null tant que ça charge ---------- */
  const GROTTE = "https://lagrottenapoleon.fr";
  const SEANCES = {
    complete: { id: 13049, page: "/produit/seance-grotte-napoleon-formule-complete/", adulte: 13055, enfant: 13075 },
    decouverte: { id: 17438, page: "/produit/seance-grotte-napoleon-formule-decouverte/", adulte: 17446, enfant: 17446 }
  };
  let dispo = null, dispoErreur = false;
  /* ---------- le mode essai (page Réserver seulement) : « ?essai » dans l'adresse l'allume pour la visite, « ?essai=non » l'éteint.
     Les séances et les places viennent alors de notre programme (/api/seances, sur le même site) au lieu de l'ancien site, et la
     réservation part à /api/reservations. Si le serveur a Stripe (il répond "paiement": "stripe" et une adresse), le visiteur va payer
     sur la page de Stripe puis revient ici (?retour=ok ou ?retour=annule) ; sinon rien n'est payé et la page le dit.
     Sans « ?essai », rien de tout cela ne joue. ---------- */
  const ESSAI = (() => {
    const v = new URLSearchParams(location.search).get("essai"); let garde = false;
    try { if (v === "non") sessionStorage.removeItem("grotte-essai"); else if (v != null) sessionStorage.setItem("grotte-essai", "oui"); garde = sessionStorage.getItem("grotte-essai") === "oui"; } catch (e) {}
    return !!$("panneau") && v !== "non" && (v != null || garde);
  })();
  let numeros = {};  /* "2027-04-15 720" -> le numéro de la séance, à renvoyer pour réserver */
  let paiementServeur = null;  /* ce que dit le serveur : "stripe" (paiement branché) ou "a-brancher" ; null tant qu'on ne sait pas */
  /* même rangement que « dispo » : les places d'une séance sont communes à ses formules, et une séance n'est rangée que sous les formules qu'elle propose */
  const lisSeances = recu => {
    if (!Array.isArray(recu.seances)) throw 0;
    const d = { complete: {}, decouverte: {} }; numeros = {};
    for (const s of recu.seances) {
      numeros[s.jour + " " + s.heure] = s.id;
      for (const f of s.formules || []) if (d[f]) (d[f][s.jour] = d[f][s.jour] || {})[s.heure] = s.libres;
    }
    paiementServeur = recu.paiement === "stripe" ? "stripe" : "a-brancher"; bandeauEssai();
    for (const f in recu.tarifs || {}) if (PRIX[f]) PRIX[f] = { adulte: recu.tarifs[f].adulte / 100, enfant: recu.tarifs[f].enfant / 100 };  /* les tarifs du serveur (en centimes) */
    return d;
  };
  /* frais : sans passer par la mémoire du navigateur (après une réservation ou un refus) */
  function chargeSeances(fin, frais) {
    const a = auj();
    fetch(`/api/seances?de=${iso(a)}&a=${iso(plus(a, 366))}`, frais ? { cache: "no-store" } : {})
      .then(r => { if (!r.ok) throw 0; return r.json(); })
      .then(r => { dispo = lisSeances(r); dispoErreur = false; fin(); })
      .catch(() => { dispoErreur = true; fin(); });
  }
  const lisDispo = recu => {
    const d = { complete: {}, decouverte: {} }, f = { 13049: "complete", 17438: "decouverte" };
    for (const r of recu.records || []) {
      const k = f[r.product_id], [j, hm] = r.date.split("T"); if (!k || hm === "00:00") continue;
      const [hh, mm] = hm.split(":").map(Number); (d[k][j] = d[k][j] || {})[hh * 60 + mm] = r.available;
    }
    return d;
  };
  function chargeDispo(fin) {
    try { const c = JSON.parse(sessionStorage.getItem("grotte-dispo")); if (c && Date.now() - c.t < 3e5) { dispo = c.d; return fin(); } } catch (e) {}
    const a = auj(), b = plus(a, 366);
    fetch(`${GROTTE}/wp-json/wc-bookings/v1/products/slots?product_ids=13049,17438&min_date=${iso(a)}&max_date=${iso(b)}&limit=3000`)
      .then(r => { if (!r.ok) throw 0; return r.json(); })
      .then(r => { dispo = lisDispo(r); try { sessionStorage.setItem("grotte-dispo", JSON.stringify({ t: Date.now(), d: dispo })); } catch (e) {} fin(); })
      .catch(() => { dispoErreur = true; fin(); });
  }
  /* les heures d'un jour pour une formule, et les places qui restent */
  const heuresDe = (f, j) => dispo ? Object.keys(dispo[f][j] || {}).map(Number).sort((x, y) => x - y) : [];
  const libres = (j, h, f = etat.formule) => dispo ? (dispo[f][j]?.[h] ?? 0) : 0;
  const passee = (j, h) => { const d = new Date(j + "T00:00"); d.setMinutes(h - 10); return d < new Date(); };

  function dessineSeances() {
    if (!$("joursSeances")) return;
    const a = auj(); let jours = [a, plus(a, 1)];
    if (toutes.every(h => passee(iso(a), h))) jours = [plus(a, 1), plus(a, 2)];
    $("joursSeances").innerHTML = jours.map((d, k) => {
      const j = iso(d), nom = iso(d) === iso(a) ? t("sea-auj") : iso(d) === iso(plus(a, 1)) ? t("sea-demain") : "";
      const hs = toutes.filter(h => !passee(j, h));
      return `<div class="jour-seance"><h3>${nom || jourLong(d)}${nom ? ` <span>${jourLong(d)}</span>` : ""}</h3><div class="creneaux">${hs.map(h => {
        const n = libres(j, h), f = [HEURES.complete.includes(h) ? `<i class="c">${t("fo-o1")}</i>` : "", HEURES.decouverte.includes(h) ? `<i>${t("fo-o2")}</i>` : ""].join("");
        return `<button type="button" class="creneau" data-j="${j}" data-h="${h}" ${n ? "" : "disabled"}><b>${HEURES.complete.includes(h) ? '<span class="losange" aria-hidden="true"></span>' : ""}${heure(h)}</b><span class="f">${f}</span><small class="${n && n <= 8 ? "peu" : ""}">${n ? (n === 1 ? t("sea-place") : t("sea-places", n)) : t("sea-complet")}</small></button>`;
      }).join("")}</div></div>`;
    }).join("");
  }
  /* toucher une heure : la page « Réserver » s'ouvre avec cette séance déjà choisie */
  $("joursSeances")?.addEventListener("click", e => { const b = e.target.closest(".creneau"); if (b && !b.disabled) location.href = versReserver({ jour: b.dataset.j, heure: b.dataset.h }); });

  /* ---------- les drapeaux des langues (dessinés ici : les drapeaux emoji ne s'affichent pas partout) ---------- */
  const DRAPEAUX = {
    fr: '<rect width="10" height="20" fill="#0055A4"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#EF4135"/>',
    en: '<rect width="30" height="20" fill="#012169"/><path d="M0 0l30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0l30 20M30 0L0 20" stroke="#C8102E" stroke-width="1.5"/><path d="M15 0v20M0 10h30" stroke="#fff" stroke-width="6"/><path d="M15 0v20M0 10h30" stroke="#C8102E" stroke-width="3.4"/>',
    it: '<rect width="10" height="20" fill="#009246"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#CE2B37"/>',
    de: '<rect width="30" height="7" fill="#000"/><rect y="6.67" width="30" height="7" fill="#DD0000"/><rect y="13.33" width="30" height="6.67" fill="#FFCE00"/>',
    es: '<rect width="30" height="20" fill="#AA151B"/><rect y="5" width="30" height="10" fill="#F1BF00"/>',
    co: '<rect width="30" height="20" fill="#fff"/><path d="M10.5 18.5c0-3.2 1.2-4.9 2.6-5.7-1.7-1.1-2.6-2.9-2.3-4.9.4-2.7 2.7-4.5 5.3-4.3 2.8.3 4.8 2.8 4.4 5.6-.2 1.3-.8 2.4-1.7 3.2 1.8.9 2.9 3 2.9 6.1z" fill="#111"/><path d="M10.6 8.6l10.6-2.2" stroke="#fff" stroke-width="1.4"/>'
  };
  const drapeau = l => `<svg class="drapeau" viewBox="0 0 30 20" aria-hidden="true">${DRAPEAUX[l]}</svg>`;

  /* ---------- appliquer la langue ---------- */
  function langue(l, garder) {
    L = l; if (garder) { try { localStorage.setItem("grotte-langue", l); } catch (e) {} }
    document.documentElement.lang = l === "co" ? "co" : l;
    document.title = t(document.body.dataset.titre || "meta-titre"); document.querySelector('meta[name="description"]').content = t("meta-desc");
    document.querySelectorAll("[data-t]").forEach(el => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll("[data-t-aria]").forEach(el => el.setAttribute("aria-label", t(el.dataset.tAria)));
    document.querySelectorAll("[data-t-alt]").forEach(el => el.alt = t(el.dataset.tAlt));
    document.querySelectorAll("[data-heures]").forEach(el => el.innerHTML = HEURES[el.dataset.heures].map(heure).join(" · "));
    document.querySelectorAll("[data-pied-langues]").forEach(el => el.innerHTML = LANGUES.map(x => `<button type="button" data-l="${x}" aria-current="${x === l}" aria-label="${T[x]["nom-langue"]}">${drapeau(x)}</button>`).join(""));
    document.querySelectorAll("[data-langue]").forEach(el => el.innerHTML = `<button type="button" aria-expanded="false" aria-haspopup="true" aria-label="${t("nav-langue")} : ${t("nom-langue")}">${drapeau(l)}<svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1 1l4 4 4-4"/></svg></button><div class="langues">${LANGUES.map(x => `<button type="button" data-l="${x}" aria-current="${x === l}"><span>${T[x]["nom-langue"]}</span>${drapeau(x)}</button>`).join("")}</div>`);
    $("langueMenu").innerHTML = LANGUES.map(x => `<button type="button" data-l="${x}" aria-current="${x === l}" aria-label="${T[x]["nom-langue"]}">${drapeau(x)}</button>`).join("");
    dessineFlotte();
    dessineSeances(); if (etat.ouvert) dessinePanneau(); dessineFiche(); dessinePanier();
  }
  document.addEventListener("click", e => {
    const ouvre = e.target.closest("[data-langue]>button");
    document.querySelectorAll(".langues.ouvertes").forEach(m => { if (!ouvre || m !== ouvre.nextElementSibling) { m.classList.remove("ouvertes"); m.previousElementSibling.setAttribute("aria-expanded", "false"); } });
    if (ouvre) { const m = ouvre.nextElementSibling, o = !m.classList.contains("ouvertes"); m.classList.toggle("ouvertes", o); ouvre.setAttribute("aria-expanded", o); return; }
    const b = e.target.closest("[data-l]"); if (b && LANGUES.includes(b.dataset.l)) langue(b.dataset.l, true);
  });

  /* les blocs apparaissent en montant ; la vidéo de la séance se lance quand on la voit */
  const ioR = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("on"); ioR.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  document.querySelectorAll(".rise").forEach(el => calme ? el.classList.add("on") : ioR.observe(el));
  const vid = $("video");
  /* la salle en 3D : son script ne se charge que quand on s’en approche (et pas si le mouvement réduit est demandé) */
  if ($("salle3d") && !calme) new IntersectionObserver(([e], io) => { if (!e.isIntersecting) return; io.disconnect(); const sc = document.createElement("script"), v = (document.querySelector('script[src^="grotte.js"]') || {}).src || ""; sc.src = "salle.js" + (v.includes("?") ? "?" + v.split("?")[1] : ""); document.body.append(sc); }, { rootMargin: "500px" }).observe($("salle3d"));

  /* les âges : chacun compte depuis zéro quand il arrive à l’écran */
  document.querySelectorAll(".age").forEach(li => {
    const b = li.querySelector("[data-n]"), n = +b.dataset.n;
    if (calme) { li.classList.add("vu"); return; }
    b.textContent = "0";
    new IntersectionObserver(([e], io) => {
      if (!e.isIntersecting) return; io.disconnect(); li.classList.add("vu");
      const t0 = performance.now(), duree = 900 + n * 25;
      const pas = now => { const t = Math.min(1, (now - t0) / duree), e2 = 1 - Math.pow(1 - t, 3); b.textContent = Math.round(n * e2); if (t < 1) requestAnimationFrame(pas); };
      requestAnimationFrame(pas);
    }, { rootMargin: "0px 0px -18% 0px" }).observe(li);
  });

  if (vid) new IntersectionObserver(([e]) => { if (calme) return; if (e.isIntersecting) vid.play().catch(() => {}); else vid.pause(); }, { threshold: .3 }).observe(vid);

  /* ---------- sur téléphone : une petite flèche en bas à droite qui s'ouvre sur l'essentiel (réserver, appeler, plan, panier, langue),
     à la place de la barre du bas et du coin gauche de l'en-tête ---------- */
  const flotte = document.createElement("div");
  flotte.className = "flotte"; flotte.id = "flotte";
  document.body.append(flotte);
  let flotteOuverte = false, langueOuverte = false;  /* sur ordinateur, un petit drapeau accroché à la flèche ouvre les langues */
  function dessineFlotte() {
    /* le menu ne garde que l’essentiel (demande de l’utilisateur) : réserver, la boutique, le contact ; le panier seulement s’il n’est pas vide */
    flotte.innerHTML = `<div class="flotte-panneau" id="flottePanneau" ${flotteOuverte ? "" : "hidden"}>
        <a class="entree principale" href="reserver.html" data-reserver><span><b>${t("ouv-reserver")}</b><small>${t("menu-r-sous")}</small></span><svg class="fl" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5"/></svg></a>
        <a class="entree" href="boutique.html"><span><b>${t("nav-boutique")}</b><small>${t("b-h")}</small></span><svg class="fl" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5"/></svg></a>
        <a class="entree" href="./#venir"><span><b>${t("nav-contact")}</b><small>${t("menu-c-sous")}</small></span><svg class="fl" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5"/></svg></a>
        <a class="entree flotte-panier" href="panier.html"><span><b>${t("nav-panier")}</b></span><span class="nb-panier" hidden></span><svg class="fl" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5"/></svg></a>
        <div class="flotte-langues" role="group" aria-label="${t("nav-langue")}">${LANGUES.map(x => `<button type="button" data-l="${x}" aria-current="${x === L}" aria-label="${T[x]["nom-langue"]}">${drapeau(x)}</button>`).join("")}</div>
      </div>
      <div class="flotte-langue-liste" id="flotteLangues" ${langueOuverte ? "" : "hidden"} role="group" aria-label="${t("nav-langue")}">${LANGUES.map(x => `<button type="button" data-l="${x}" aria-current="${x === L}">${drapeau(x)}<span>${T[x]["nom-langue"]}</span></button>`).join("")}</div>
      <button type="button" class="flotte-drapeau" aria-expanded="${langueOuverte}" aria-controls="flotteLangues" aria-label="${t("nav-langue")} : ${t("nom-langue")}">${drapeau(L)}</button>
      <button type="button" class="flotte-btn" aria-expanded="${flotteOuverte}" aria-controls="flottePanneau" aria-label="${t("nav-menu")}"><span class="flotte-mot">${t("nav-menu")}</span><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 11.5l5-5 5 5"/></svg></button>`;
    if (typeof compteurPanier === "function") compteurPanier();
  }
  const ouvreFlotte = o => { flotteOuverte = o; const p = $("flottePanneau"); flotte.querySelector(".flotte-btn").setAttribute("aria-expanded", o); flotte.classList.toggle("ouverte", o); if (o) { p.hidden = false; } else setTimeout(() => { if (!flotteOuverte) p.hidden = true; }, 250); };
  const ouvreLangues = o => { langueOuverte = o; $("flotteLangues").hidden = !o; flotte.querySelector(".flotte-drapeau").setAttribute("aria-expanded", o); };
  flotte.addEventListener("click", e => {
    if (e.target.closest(".flotte-btn")) { ouvreLangues(false); ouvreFlotte(!flotteOuverte); }
    else if (e.target.closest(".flotte-drapeau")) { if (flotteOuverte) ouvreFlotte(false); ouvreLangues(!langueOuverte); }
    else if (e.target.closest(".flotte-langue-liste [data-l]")) langueOuverte = false;
  });
  document.addEventListener("click", e => { if (!e.composedPath().includes(flotte)) { if (flotteOuverte) ouvreFlotte(false); if (langueOuverte) ouvreLangues(false); } });  /* composedPath : le panneau est redessiné quand on change de langue */
  addEventListener("keydown", e => { if (e.key === "Escape") { if (flotteOuverte) ouvreFlotte(false); if (langueOuverte) ouvreLangues(false); } });

  /* « Entrer dans la Grotte » : on descend vers la suite du site sans laisser de #… dans l'adresse (le rechargement repart de l'enfant) */
  document.querySelectorAll("[data-entrer]").forEach(b => b.onclick = e => { e.preventDefault(); $("seance").scrollIntoView({ block: "start" }); });

  /* ---------- en-tête, menu du téléphone, barre du bas ---------- */
  const tete = $("tete"), barre = $("barre");
  /* la barre du bas : dès qu'on descend, sauf quand les boutons de l'ouverture sont à l'écran */
  let boutonsVus = false;
  if ($("boutonsOuv")) new IntersectionObserver(([e]) => { boutonsVus = e.isIntersecting; haut(); }).observe($("boutonsOuv"));
  const haut = () => { barre.classList.toggle("vue", scrollY > 120 && !boutonsVus); tete.classList.toggle("pleine", scrollY > 10); };

  /* ---------- le bicorne tombe sur sa tête, le titre repart de chaque côté ---------- */
  const chapeau = $("chapeau"), bicorne = $("bicorne"), enfant = $("enfant"), portrait = chapeau && chapeau.querySelector(".portrait"), scene = chapeau && chapeau.querySelector(".scene"), chapeaux = chapeau ? [...chapeau.querySelectorAll(".bicorne")] : [], couronne = !!document.querySelector(".portrait.sacre, .portrait.josephine"), lignes = chapeau ? [...chapeau.querySelectorAll("#t-titre .ln")] : [], lignes2 = chapeau ? [...chapeau.querySelectorAll("#titreEmpereur .ln")] : [], titreEmpereur = $("titreEmpereur"), sensTel = [-1, 1, -1], ordi = matchMedia("(min-width: 981px)");
  const borne = x => Math.min(1, Math.max(0, x));
  /* la transformation (le chapeau tombe, l'enfant devient l'Empereur, les titres changent) se joue d'elle-même, à sa vitesse : à l'accueil
     quand on touche « Découvrir » (ou qu'on essaie de descendre), à la boutique dès qu'on commence à défiler. Elle ne se joue qu'une fois :
     en remontant on garde l'Empereur, l'enfant ne revient qu'en rechargeant la page. Le défilement ne règle que l'arrivée du site et
     l'effacement de Napoléon en fond. */
  const DUREE = couronne ? 1600 : 2500, intro = $("decouvrir"), accroche = $("accroche"), concept = $("concept"), bloc = chapeau && chapeau.querySelector(".ouverture-texte"), racine = document.documentElement;
  let a = 0, cible = 0, joue = false, avant = 0, tic = false, vu = false;
  const lance = () => { if (vu) return; vu = true; cible = 1; if (!joue) { joue = true; requestAnimationFrame(boucle); } };
  /* arrivé par un lien (#seance…) ou déjà plus bas : on saute l'ouverture */
  const saute = () => { vu = true; a = cible = 1; racine.classList.remove("verrou"); dessine(); };
  function dessine() {
    const p = a;
    /* la chute : de tout en haut jusqu'à la tête, en se balançant un peu, et elle se pose en douceur, sans rebond (demande de l'utilisateur) */
    const q = borne(p / .82), r = 1 - q;
    /* jamais plus bas que sa place : le balancement et l'inclinaison s'éteignent en douceur juste avant l'arrivée (r * r), rien ne cogne */
    const y = -innerHeight * 1.05 * Math.pow(r, 1.5), x = 34 * Math.sin(q * Math.PI * 2.2) * r * r;
    const rot = -26 * r * r + 9 * Math.sin(q * Math.PI * 1.6) * r * r;
    /* l'enfant devient l'Empereur sous le bicorne : une ligne au bord doux descend de la tête (quand le chapeau la touche) jusqu'au bas du portrait ;
       au-dessus l'adulte, en dessous l'enfant, jamais les deux visages l'un sur l'autre */
    /* l'enfant devient l'Empereur dans un fondu doux qui descend de la tête aux pieds, à partir du moment où le bicorne la touche :
       une large bande (30 % de la hauteur) où les deux se mêlent, sans ligne marquée ; l'enfant disparaît tout à fait à la fin */
    if (enfant) {
      const x = borne((p - .6) / .36), d = x * x * (3 - 2 * x), l = -.2 + 1.45 * d;
      portrait.style.setProperty("--l", l.toFixed(4)); portrait.style.setProperty("--le", l.toFixed(4));
      enfant.style.visibility = x >= 1 ? "hidden" : "";
    }
    if (accroche) { const f = borne(p / .14); accroche.style.opacity = (1 - f).toFixed(3); accroche.style.transform = `translate3d(0,${(f * -10).toFixed(1)}px,0)`; accroche.style.visibility = f >= 1 ? "hidden" : ""; }
    /* puis, l'Empereur en place, ce qu'on vit à la Grotte et les boutons pour réserver */
    if (concept) concept.classList.toggle("vu", p > .82);
    $("ombreChapeau").style.opacity = (Math.pow(q, 6) * (1 - voile() * .5)).toFixed(3);
    const pose = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${rot.toFixed(2)}deg)`;
    chapeaux.forEach(c => c.style.transform = pose);
    const sens = ordi.matches ? [-1, -1, -1] : sensTel;  /* sur ordinateur le titre est dans le coin gauche : tout part et revient par la gauche */
    const e = Math.pow(borne((p - .04) / .7), 2);
    if (titreEmpereur) lignes.forEach((l, i) => { l.style.transform = `translate3d(${(sens[i] * e * 110).toFixed(2)}vw,0,0)`; l.style.opacity = (1 - e * .85).toFixed(3); });
    /* quand l'Empereur apparaît, « Napoléon, empereur des Français » revient des côtés et reste en entier */
    const e2 = 1 - Math.pow(1 - borne((p - .74) / .2), 3);
    lignes2.forEach((l, i) => { l.style.transform = `translate3d(${((ordi.matches ? 1 : -sens[i]) * (1 - e2) * 110).toFixed(2)}vw,0,0)`;  /* sur ordinateur il arrive par la droite, où il se pose */ l.style.opacity = e2.toFixed(3); });
  }
  function boucle(t) {
    const dt = avant ? t - avant : 16; avant = t;
    a = cible > a ? Math.min(cible, a + dt / DUREE) : Math.max(cible, a - dt / DUREE * 1.6);
    dessine();
    if (a !== cible) requestAnimationFrame(boucle); else { joue = false; avant = 0; setTimeout(() => racine.classList.remove("verrou"), couronne ? 200 : 0); }  /* la boutique : on attend que la phrase soit là */
  }
  /* une fois l'animation jouée, le site remonte par-dessus Napoléon, resté en fond : il s'efface doucement dans la roche pour les textes */
  const fin = () => chapeau.offsetTop + chapeau.offsetHeight - innerHeight;
  const voile = () => borne((scrollY - fin()) / (innerHeight * .5));
  function anime() {
    tic = false; haut();
    if (calme || !chapeau) return;
    scene.style.setProperty("--voile", (voile() * (couronne ? 1 : .5)).toFixed(3));  /* l’Empereur reste deviné en fond de l’accueil, ordinateur compris (demande de l’utilisateur) ; à la boutique (les produits passent sur lui), il s’efface tout à fait */
    /* le titre de l'Empereur et le bloc du concept remontent ensuite avec la page, comme s'ils en faisaient partie */
    if (bloc) bloc.style.transform = `translate3d(0,${(-Math.max(0, scrollY - fin())).toFixed(1)}px,0)`;
    if (bloc && couronne) bloc.style.opacity = (1 - voile()).toFixed(3);  /* à la boutique, le titre et la phrase s'effacent avec l'Empereur */
    if (!vu && scrollY > 24) intro ? saute() : lance();
    if (a !== cible && !joue) { joue = true; requestAnimationFrame(boucle); }
    if (!joue) dessine();
  }
  addEventListener("scroll", () => { if (!tic) { tic = true; requestAnimationFrame(anime); } }, { passive: true });
  addEventListener("resize", anime);
  /* la page Réserver : la barre du total (téléphone) n'arrive qu'une fois Joséphine passée */
  const barreResa = chapeau && $("rBarre");
  if (barreResa) { const cache = () => barreResa.classList.toggle("cachee", scrollY < innerHeight * .55); cache(); addEventListener("scroll", cache, { passive: true }); }
  if (chapeau && !calme) {
    /* la boutique : la couronne se pose d'elle-même peu après l'arrivée, le titre reste en place ; on ne descend qu'une fois
       la couronne posée et la phrase arrivée (au plus tard après 6 s, au cas où l'animation ne pourrait pas se jouer) */
    if (couronne) {
      if (location.hash || scrollY > 0) saute();
      else { racine.classList.add("verrou"); setTimeout(lance, 150); setTimeout(() => racine.classList.remove("verrou"), 3500); }
    }
    if (intro) {
      /* l'accueil repart toujours d'en haut, sur l'enfant ; on ne peut pas descendre avant la transformation, mais toute tentative la lance */
      if (location.hash || scrollY > 0) saute();
      else {
        racine.classList.add("verrou"); enHaut();
        intro.onclick = lance;
        /* « Entrer dans la Grotte » : on descend vers la suite du site sans laisser de #… dans l'adresse (le rechargement repart de l'enfant) */
        const essai = () => { if (racine.classList.contains("verrou")) lance(); };
        addEventListener("wheel", e => { if (e.deltaY > 0) essai(); }, { passive: true });
        addEventListener("touchmove", essai, { passive: true });
        addEventListener("keydown", e => { if (["ArrowDown", "PageDown", "End", " "].includes(e.key) && e.target === document.body) essai(); });
        addEventListener("hashchange", () => { if (!vu) saute(); });
      }
    }
  }
  anime();
  /* ---------- la carte Google Maps de « Venir » : chargée seulement quand on la demande, dans la langue du site ---------- */
  if ($("carteBtn")) $("carteBtn").onclick = () => {
    const f = document.createElement("iframe");
    f.src = "https://www.google.com/maps?q=" + encodeURIComponent("La Grotte Napoléon, 4 rue Saint-Charles, 20000 Ajaccio") + "&z=17&output=embed&hl=" + (L === "co" ? "fr" : L);
    f.title = t("carte-titre"); f.loading = "lazy"; f.referrerPolicy = "no-referrer-when-downgrade"; f.allowFullscreen = true;
    $("carte").replaceChildren(f);
  };
  const menu = $("menuTel");
  const ouvreMenu = o => { if (o) { menu.hidden = false; requestAnimationFrame(() => menu.classList.add("ouverte")); } else { menu.classList.remove("ouverte"); setTimeout(() => menu.hidden = true, 300); } $("menuBtn").setAttribute("aria-expanded", o); document.body.style.overflow = o ? "hidden" : ""; };
  $("menuBtn").onclick = () => ouvreMenu(true);
  $("menuFerme").onclick = () => ouvreMenu(false);
  menu.addEventListener("click", e => { if (e.target.closest("nav a")) ouvreMenu(false); });

  /* la vidéo de la séance : muette au départ, le son au toucher */
  if ($("son")) $("son").onclick = () => { const v = $("video"), on = v.muted; v.muted = !on; if (on) { v.currentTime = 0; v.play().catch(() => {}); } $("son").setAttribute("aria-pressed", on); };

  /* ---------- le film : la vidéo n'est chargée qu'au toucher ---------- */

  /* ---------- les formules en onglets ---------- */
  const onglets = [...document.querySelectorAll('[role="tab"]')];
  const choisit = b => { onglets.forEach(o => { const v = o === b; o.setAttribute("aria-selected", v); o.tabIndex = v ? 0 : -1; $(o.getAttribute("aria-controls")).hidden = !v; }); };
  onglets.forEach((o, i) => { o.onclick = () => choisit(o); o.onkeydown = e => { const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (k) { const n = onglets[(i + k + onglets.length) % onglets.length]; choisit(n); n.focus(); } }; });

  /* ---------- la boutique : filtrer les souvenirs par catégorie ---------- */
  const filtres = [...document.querySelectorAll("[data-filtre]")], produits = [...document.querySelectorAll(".produit")];
  function filtre(cat) {
    filtres.forEach(f => f.setAttribute("aria-pressed", f.dataset.filtre === cat));
    produits.forEach(p => { p.hidden = cat !== "tout" && p.dataset.cat !== cat; if (!p.hidden) p.classList.add("on"); });
    if ($("compte")) $("compte").textContent = produits.filter(p => !p.hidden).length;
  }
  filtres.forEach(f => f.onclick = () => filtre(f.dataset.filtre));
  document.querySelectorAll("[data-filtre-va]").forEach(b => b.onclick = () => { filtre(b.dataset.filtreVa); $("souvenirs").scrollIntoView({ behavior: calme ? "auto" : "smooth" }); });

  /* ---------- la boutique en ligne : fiche produit, panier, commande ----------
     Le panier reste sur l'appareil (localStorage) : [{ id, c: couleur, t: taille, q: quantité }]. Le paiement (Stripe) sera branché
     plus tard : pour l'instant « Payer » affiche la commande comme confirmée, avec une mention de démonstration, sans rien envoyer. */
  const PRODUITS = window.PRODUITS || [], produit = id => PRODUITS.find(p => p.id === id);
  const lirePanier = () => { try { return JSON.parse(localStorage.getItem("grotte-panier")) || []; } catch (e) { return []; } };
  const ecrirePanier = p => { try { localStorage.setItem("grotte-panier", JSON.stringify(p)); } catch (e) {} compteurPanier(); };
  function compteurPanier() {
    const n = lirePanier().reduce((s, l) => s + l.q, 0);
    document.querySelectorAll(".nb-panier").forEach(b => { b.hidden = !n; b.textContent = n; });
    document.querySelectorAll(".flotte-panier").forEach(a => { a.hidden = !n; });
  }
  compteurPanier();
  addEventListener("storage", e => { if (e.key === "grotte-panier") { compteurPanier(); dessinePanier(); } });

  /* la fiche : grande photo et vignettes, couleur, taille, quantité, « Ajouter au panier » */
  const choix = { id: new URLSearchParams(location.search).get("id"), vue: 0, c: "", t: "", q: 1, erreur: false };
  function dessineFiche() {
    const f = $("fiche"); if (!f) return;
    const p = produit(choix.id) || PRODUITS[0]; if (!p) return;
    choix.id = p.id;
    if (!choix.c && p.coloris.length) choix.c = p.coloris[0].nom;
    document.title = p.nom + " · La Grotte Napoléon";
    const vues = [{ src: p.photo, fond: !p.plein }, ...p.photos.slice(p.plein ? 1 : 0).map(src => ({ src, fond: false }))];
    const v = vues[choix.vue] || vues[0];
    const commandable = p.prix != null && !p.epuise;
    f.innerHTML = `
      <div class="galerie">
        <div class="vue-p${v.fond ? " fond" : ""}"><img src="${v.src}" alt="${esc(p.nom)}"></div>
        ${vues.length > 1 ? `<div class="vignettes" role="group" aria-label="Photos">${vues.map((x, i) => `<button type="button" data-vue="${i}" aria-pressed="${i === choix.vue}" class="${x.fond ? "fond" : ""}"><img src="${x.src}" alt=""></button>`).join("")}</div>` : ""}
      </div>
      <div class="infos">
        <p class="eyebrow">${t("btq-f-" + p.cat)}</p>
        <h1>${esc(p.nom)}</h1>
        <p class="prix-fiche">${p.prix != null ? euros(p.prix) : `<span class="sans">${t("p-prix-boutique")}</span>`}</p>
        <p class="desc">${esc(p.desc)}</p>
        ${p.coloris.length ? `<div class="option"><p class="libelle">${t("p-coloris")} <b>${esc(choix.c)}</b></p><div class="pastilles" role="radiogroup" aria-label="${t("p-coloris")}">${p.coloris.map(c => `<button type="button" role="radio" data-c="${esc(c.nom)}" aria-checked="${c.nom === choix.c}" aria-label="${esc(c.nom)}" style="--c:${c.hex}"></button>`).join("")}</div></div>` : ""}
        ${p.tailles.length ? `<div class="option"><p class="libelle">${t("p-taille")}${choix.erreur ? ` <em class="erreur">${t("p-choisir-taille")}</em>` : ""}</p><div class="tailles-choix" role="radiogroup" aria-label="${t("p-taille")}">${p.tailles.map(x => `<button type="button" role="radio" data-t-choix="${x}" aria-checked="${x === choix.t}">${x}</button>`).join("")}</div></div>` : ""}
        ${commandable ? `<div class="option"><p class="libelle">${t("p-quantite")}</p><div class="pas quantite"><button type="button" data-q="-1" aria-label="−" ${choix.q <= 1 ? "disabled" : ""}>−</button><output>${choix.q}</output><button type="button" data-q="1" aria-label="+" ${choix.q >= 20 ? "disabled" : ""}>+</button></div></div>
          <button type="button" class="btn lg ajouter" id="ajouter">${t("p-ajouter")} · ${euros(p.prix * choix.q)}</button>`
        : p.epuise ? `<button type="button" class="btn lg ajouter" disabled>${t("p-epuise")}</button>`
        : `<p class="note">${t("p-prix-boutique-t")}</p><a class="btn lg ajouter" href="mailto:grotte@napoleon1769.corsica?subject=${encodeURIComponent("Boutique : " + p.nom)}">${t("btq-demander")}</a>`}
        <ul class="assurances"><li>${t("p-retrait")}</li><li>${t("p-paiement")}</li></ul>
      </div>`;
    const aussi = $("aussi");
    if (aussi) {
      const memes = PRODUITS.filter(x => x.cat === p.cat && x.id !== p.id).slice(0, 4);
      $("aussiSec").hidden = !memes.length;
      aussi.innerHTML = memes.map(x => `<article class="produit on"><a class="carte-p" href="produit.html?id=${x.id}"><span class="img${x.plein ? " plein" : ""}"><img src="${x.photo}" alt="" loading="lazy"></span><span class="nom-prix"><span class="nom">${esc(x.nom)}</span>${x.prix != null ? `<span class="prix-p">${euros(x.prix)}</span>` : `<span class="prix-p sans">${t("p-prix-boutique")}</span>`}</span></a></article>`).join("");
    }
  }
  if ($("fiche")) {
    $("fiche").addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b || b.disabled) return;
      const p = produit(choix.id);
      if (b.dataset.vue) choix.vue = +b.dataset.vue;
      else if (b.dataset.c) choix.c = b.dataset.c;
      else if (b.dataset.tChoix) { choix.t = b.dataset.tChoix; choix.erreur = false; }
      else if (b.dataset.q) choix.q = Math.min(20, Math.max(1, choix.q + +b.dataset.q));
      else if (b.id === "ajouter") {
        if (p.tailles.length && !choix.t) { choix.erreur = true; dessineFiche(); return; }
        const panier = lirePanier(), c = choix.c, ta = choix.t, l = panier.find(x => x.id === p.id && x.c === c && x.t === ta);
        if (l) l.q = Math.min(20, l.q + choix.q); else panier.push({ id: p.id, c, t: ta, q: choix.q });
        ecrirePanier(panier);
        $("ajouteImg").innerHTML = `<img src="${p.photo}" alt="">`; $("ajouteNom").textContent = [p.nom, c, ta].filter(Boolean).join(" · ") + " × " + choix.q;
        $("ajoute").hidden = false; requestAnimationFrame(() => $("ajoute").classList.add("vu"));
        choix.q = 1;
      }
      dessineFiche();
    });
    $("ajouteFerme").onclick = () => { $("ajoute").classList.remove("vu"); setTimeout(() => $("ajoute").hidden = true, 300); };
  }

  /* le panier : les lignes, retrait ou livraison, les coordonnées, le total ; puis la commande confirmée */
  const commande = { mode: "retrait", nom: "", email: "", tel: "", adresse: "", cp: "", ville: "", erreurs: [], faite: null };
  function dessinePanier() {
    const z = $("panier"); if (!z) return;
    if (commande.faite) {
      const c = commande.faite;
      z.innerHTML = `<div class="resa-ok"><h2 class="ok-titre">${t("pa-ok")}</h2><p class="ok-texte">${t("pa-ok-t")}</p>
        <div class="papier billet-final"><p class="billet-tete"><span>${t("pa-numero")} ${c.numero}</span></p>
        <dl>${c.lignes.map(l => `<div><dt>${esc(l.nom)}${l.opt ? ` · ${esc(l.opt)}` : ""} × ${l.q}</dt><dd>${euros(l.prix * l.q)}</dd></div>`).join("")}<div><dt>${t("pa-mode")}</dt><dd>${c.mode === "retrait" ? t("pa-retrait") : t("pa-envoi") + " · " + esc(c.adresse)}</dd></div></dl>
        <div class="pied-panneau"><div class="total"><small>${t("pa-total")}</small><b>${euros(c.total)}</b></div></div></div>
        <p class="note-maquette">${t("pa-ok-maquette")}</p>
        <a class="btn creux" id="rFin" href="boutique.html#souvenirs">${t("p-retour")}</a></div>`;
      return;
    }
    const lignes = lirePanier().map(l => ({ ...l, p: produit(l.id) })).filter(l => l.p && l.p.prix != null);
    if (!lignes.length) { z.innerHTML = `<div class="panier-vide"><p>${t("pa-vide")}</p><a class="btn lg" href="boutique.html#souvenirs">${t("pa-vide-lien")}</a></div>`; return; }
    const sous = lignes.reduce((s, l) => s + l.p.prix * l.q, 0), n = lignes.reduce((s, l) => s + l.q, 0), err = k => commande.erreurs.includes(k);
    const champ = (k, type, auto, large) => `<label class="champ${large ? " large" : ""}${err(k) ? " faux" : ""}"><span>${t("pa-" + k)}</span><input type="${type}" data-champ="${k}" autocomplete="${auto}" value="${esc(commande[k])}"></label>`;
    /* comme la page Réserver : trois étapes numérotées sur la roche, et le bon de commande sur parchemin à côté */
    const radio = '<i class="rond-choix" aria-hidden="true"></i>', chap = (n, k) => `<header class="chap-tete"><span class="chap-num">${n}</span><h2>${t(k)}</h2></header>`;
    z.innerHTML = `<div class="resa panier-resa">
      <div class="panier-gauche">
        <section class="chap">${chap("I", "pa-souvenirs")}
          <ul class="lignes">${lignes.map((l, i) => `<li class="ligne-p">
            <a class="vi${l.p.plein ? " plein" : ""}" href="produit.html?id=${l.p.id}"><img src="${l.p.photo}" alt=""></a>
            <div class="quoi"><a href="produit.html?id=${l.p.id}">${esc(l.p.nom)}</a><small>${[l.c, l.t].filter(Boolean).map(esc).join(" · ")}</small>
              <div class="pas quantite"><button type="button" data-ligne="${i}" data-dq="-1" aria-label="−" ${l.q <= 1 ? "disabled" : ""}>−</button><output>${l.q}</output><button type="button" data-ligne="${i}" data-dq="1" aria-label="+" ${l.q >= 20 ? "disabled" : ""}>+</button></div></div>
            <div class="combien"><b>${euros(l.p.prix * l.q)}</b><button type="button" class="retirer" data-ligne="${i}" data-retirer>${t("pa-retirer")}</button></div></li>`).join("")}</ul>
        </section>
        <section class="chap">${chap("II", "pa-mode")}
          <div class="options">${["retrait", "envoi"].map(m => `<button type="button" data-mode="${m}" aria-pressed="${commande.mode === m}">${radio}<span class="opt-txt"><b>${t("pa-" + m)}</b><small>${t("pa-" + m + "-t")}</small></span><span class="opt-prix petit">${m === "retrait" ? t("pa-gratuit") : t("pa-a-confirmer")}</span></button>`).join("")}</div>
        </section>
        <section class="chap">${chap("III", "pa-coord")}
          <div class="champs-ligne panneau-champs">${champ("nom", "text", "name", true)}${champ("email", "email", "email")}${champ("tel", "tel", "tel")}
          ${commande.mode === "envoi" ? champ("adresse", "text", "street-address", true) + champ("cp", "text", "postal-code") + champ("ville", "text", "address-level2") : ""}</div>
          ${commande.erreurs.length ? `<p class="erreur" role="alert">${commande.erreurs.map(k => t({ nom: "pa-err-nom", email: "pa-err-email", adresse: "pa-err-adresse" }[k])).join(" ")}</p>` : ""}
        </section>
      </div>
      <aside class="resa-billet"><div class="papier">
        <p class="billet-tete"><span>${t("pa-recap")}</span></p>
        <dl class="bon">${lignes.map(l => `<div><dt>${esc(l.p.nom)}${l.q > 1 ? ` × ${l.q}` : ""}</dt><dd>${euros(l.p.prix * l.q)}</dd></div>`).join("")}
          <div><dt>${t("pa-livraison")}</dt><dd>${commande.mode === "retrait" ? t("pa-gratuit") : t("pa-a-confirmer")}</dd></div></dl>
        <div class="pied-panneau"><div class="total"><small>${t("pa-total")} · ${n} ${t(n > 1 ? "pa-articles" : "pa-article")}</small><b>${euros(sous)}</b></div><button type="button" class="btn" id="payer">${t("pa-payer")}</button></div>
        <p class="note-papier">${t("pa-cgv")} <a href="cgv.html">${t("r-cgv-lien")}</a>. ${t("pa-securise")}.</p>
      </div></aside></div>`;
  }
  if ($("panier")) {
    $("panier").addEventListener("input", e => { const k = e.target.dataset.champ; if (k) commande[k] = e.target.value; });
    $("panier").addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b || b.disabled) return;
      const panier = lirePanier().filter(l => produit(l.id) && produit(l.id).prix != null);
      if (b.dataset.dq) { const l = panier[+b.dataset.ligne]; l.q = Math.min(20, Math.max(1, l.q + +b.dataset.dq)); ecrirePanier(panier); }
      else if (b.hasAttribute("data-retirer")) { panier.splice(+b.dataset.ligne, 1); ecrirePanier(panier); }
      else if (b.dataset.mode) { commande.mode = b.dataset.mode; commande.erreurs = []; }
      else if (b.id === "payer") {
        commande.erreurs = [];
        if (!commande.nom.trim()) commande.erreurs.push("nom");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(commande.email.trim())) commande.erreurs.push("email");
        if (commande.mode === "envoi" && !(commande.adresse.trim() && commande.cp.trim() && commande.ville.trim())) commande.erreurs.push("adresse");
        if (!commande.erreurs.length) {
          const lignes = panier.map(l => { const p = produit(l.id); return { nom: p.nom, opt: [l.c, l.t].filter(Boolean).join(" · "), q: l.q, prix: p.prix }; });
          commande.faite = { numero: "GN-" + Date.now().toString(36).slice(-6).toUpperCase(), lignes, total: lignes.reduce((s, l) => s + l.prix * l.q, 0), mode: commande.mode, adresse: [commande.adresse, commande.cp, commande.ville].join(", ") };
          ecrirePanier([]);
          scrollTo({ top: 0, behavior: calme ? "auto" : "smooth" });
        }
      }
      dessinePanier();
      if (commande.erreurs.length && b.id === "payer") { const x = $("panier").querySelector(".faux input"); if (x) x.focus(); }
    });
  }

  /* ---------- la réservation ---------- */
  const etat = { ouvert: false, formule: "complete", jour: null, heure: null, adultes: 2, enfants: 0, petits: 0, paiement: "enligne", mois: null, fait: null, nom: "", tel: "", email: "", note: "", langueFilm: null, faux: {}, erreur: null, envoi: false, essaiFait: null, retour: null, avis: null };
  /* la réservation se fait sur sa propre page (reserver.html) ; ailleurs, les boutons « Réserver » et les heures y mènent, avec la langue */
  const panneau = $("panneau"), enPage = !!panneau;
  function versReserver(o = {}) { const q = new URLSearchParams(o); q.set("lang", L); return "reserver.html?" + q; }
  function ouvrir(o = {}) {
    Object.assign(etat, { fait: null }, o);
    /* comme sur l'ancien site : aucun jour choisi d'avance, les heures apparaissent une fois la date touchée */
    if (!etat.jour) etat.heure = null;
    if (!ESSAI && etat.heure != null && !HEURES[etat.formule].includes(etat.heure)) etat.formule = HEURES.complete.includes(etat.heure) ? "complete" : "decouverte";
    etat.mois = (etat.jour || iso(auj())).slice(0, 7); etat.langueFilm = etat.langueFilm || L;
    ouvreMenu(false);
    panneau.hidden = false; etat.ouvert = true; dessinePanneau();
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-reserver]"); if (!b) return;
    e.preventDefault();
    if (!enPage) { location.href = versReserver(b.dataset.reserver ? { formule: b.dataset.reserver } : {}); return; }
    /* déjà sur la page : on remonte au formulaire, avec la formule demandée */
    if (b.dataset.reserver) { etat.formule = b.dataset.reserver; etat.heure = null; redessine(); }
    ouvreMenu(false); panneau.scrollIntoView({ behavior: calme ? "auto" : "smooth", block: "start" });
  });
  if (enPage) $("rFerme").onclick = () => { location.href = "./?lang=" + L; };
  addEventListener("keydown", e => { if (e.key === "Escape" && !menu.hidden) ouvreMenu(false); });

  const total = () => etat.formule === "complete" ? etat.adultes * PRIX.complete.adulte + etat.enfants * PRIX.complete.enfant : (etat.adultes + etat.enfants) * PRIX.decouverte.adulte;
  const nbPers = () => etat.adultes + etat.enfants + etat.petits;
  function dessinePanneau() {
    const c = $("rCorps");
    if (ESSAI && (etat.essaiFait || etat.retour)) {
      /* mode essai, réservation enregistrée (ou payée), ou retour de la page de paiement : un mot ici, et tout le détail sur le billet */
      const R = etat.retour || (etat.essaiFait.paye ? { titre: "es-paye-titre", texte: "es-paye-texte", bouton: "es-autre" } : { titre: "r-ok", texte: "es-ok-texte", bouton: "es-autre" });
      c.innerHTML = `<div class="resa-ok essai-ok"><h2 class="ok-titre" id="rOk" tabindex="-1">${t(R.titre)}</h2><p class="ok-texte" role="status">${t(R.texte)}</p>
        ${R.bouton ? `<button type="button" class="btn creux" id="rAutre">${t(R.bouton)}</button>` : ""}</div>`;
      if (R.bouton) $("rAutre").onclick = R.bouton === "es-reverifier" ? () => verifiePaiement(R.session, R.garde) : () => {
        Object.assign(etat, { essaiFait: null, retour: null, avis: null, heure: null, erreur: null, faux: {} }); nettoieAdresse();
        dessinePanneau(); panneau.scrollIntoView({ behavior: calme ? "auto" : "smooth", block: "start" });
      };
      dessineBillet(); return;
    }
    if (etat.fait) {
      const r = etat.fait;
      /* la réservation faite : le même billet sur parchemin, complet */
      c.innerHTML = `<div class="resa-ok"><h2 class="ok-titre">${t("r-ok")}</h2><p class="ok-texte">${t("r-ok-texte")}</p>
        <div class="papier billet-final"><p class="billet-tete"><span>${t("r-votre-billet")}</span></p>
        <dl><div><dt>${t("r-nom")}</dt><dd>${esc(r.nom)}</dd></div><div><dt>${t("r-formule")}</dt><dd>${t(r.formule === "complete" ? "f-complete" : "f-decouverte")}</dd></div><div><dt>${t("r-jour")}</dt><dd>${jourLong(new Date(r.jour + "T00:00"))}</dd></div><div><dt>${t("r-heure")}</dt><dd>${heure(r.heure)}</dd></div><div><dt>${t("r-personnes")}</dt><dd>${r.n}</dd></div><div><dt>${t("r-langue")}</dt><dd>${drapeau(r.langue)} ${T[r.langue]["nom-langue"]}</dd></div></dl>
        <div class="pied-panneau"><div class="total"><small>${t(r.paiement === "enligne" ? "r-billet-place" : "r-billet-sur")}</small><b>${euros(r.total)}</b></div></div></div>
        <p class="note-maquette">${t("r-ok-maquette")}</p></div>`;
      $("rPied").innerHTML = ""; $("rBarre").innerHTML = ""; panneau.closest(".resa").classList.add("faite");
      c.insertAdjacentHTML("beforeend", `<button type="button" class="btn creux" id="rFin">${t("r-fermer")}</button>`);
      $("rFin").onclick = () => { location.href = "./?lang=" + L; }; return;
    }
    const [an, mo] = etat.mois.split("-").map(Number), prem = new Date(an, mo - 1, 1), nbJ = new Date(an, mo, 0).getDate(), decal = (prem.getDay() + 6) % 7, a = auj();
    const moisMin = iso(a).slice(0, 7), moisMax = iso(plus(a, 365)).slice(0, 7), hs = etat.jour ? heuresDe(etat.formule, etat.jour) : [];
    const reste = etat.heure != null ? libres(etat.jour, etat.heure) : null;
    const radio = '<i class="rond-choix" aria-hidden="true"></i>';
    c.innerHTML = `${ESSAI && etat.avis ? `<p class="essai-avis" id="rAvis" role="status" tabindex="-1">${t(etat.avis)}</p>` : ""}
      <section class="chap"><header class="chap-tete"><span class="chap-num">I</span><h2>${t("r-ch-1")}</h2></header>
        <div class="options" id="rFormule">${["complete", "decouverte"].map(f => `<button type="button" data-f="${f}" aria-pressed="${f === etat.formule}">${radio}<span class="opt-txt"><b>${t(f === "complete" ? "f-complete" : "f-decouverte")}</b><small>${t(f === "complete" ? "fo-c-sous" : "fo-d-sous")}</small></span><span class="opt-prix">${f === "complete" ? `${euros(PRIX.complete.adulte)}<small>${euros(PRIX.complete.enfant)} ${t("r-n-enfants")}</small>` : euros(PRIX.decouverte.adulte)}</span></button>`).join("")}</div>
      </section>
      <section class="chap"><header class="chap-tete"><span class="chap-num">II</span><h2>${t("r-ch-2")}</h2></header>
        ${ESSAI && !heuresFormule().length ? "" : `<p class="cal-horaires">${t("r-horaires")} ${heuresFormule().map(heure).join(" · ")}</p>`}
        <div class="calendrier">
          <div class="mois-nav"><button type="button" id="rMoisAv" aria-label="${t("r-mois-prec")}" ${etat.mois <= moisMin ? "disabled" : ""}><svg width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 1L1 8l7 7"/></svg></button><p>${moisAn(prem)}</p><button type="button" id="rMoisAp" aria-label="${t("r-mois-suiv")}" ${etat.mois >= moisMax ? "disabled" : ""}><svg width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M1 1l7 7-7 7"/></svg></button></div>
          <div class="jours-noms" aria-hidden="true">${[0, 1, 2, 3, 4, 5, 6].map(i => `<span>${jourCourt(i)}</span>`).join("")}</div>
          <div class="jours-grille" id="rJours">${[...Array(decal)].map((_, i) => `<span>${new Date(an, mo - 1, i - decal + 1).getDate()}</span>`).join("")}${[...Array(nbJ)].map((_, i) => { const d = new Date(an, mo - 1, i + 1), j = iso(d), fini = heuresDe(etat.formule, j).every(h => passee(j, h) || !libres(j, h)); return `<button type="button" data-j="${j}" aria-pressed="${j === etat.jour}" class="${j === iso(a) ? "auj" : ""}" ${fini ? "disabled" : ""} aria-label="${jourLong(d)}">${i + 1}</button>`; }).join("")}${[...Array((7 - (decal + nbJ) % 7) % 7)].map((_, i) => `<span>${i + 1}</span>`).join("")}</div>
        </div>
        ${!dispo ? `<p class="cal-invite ${dispoErreur ? "alerte" : "charge"}">${dispoErreur ? t("r-dispo-err") : t("r-dispo-charge")}</p>` : !moisOuvert() ? `<p class="cal-invite">${t("r-mois-ferme")}</p>` : ""}
        ${dispo && etat.jour ? `<p class="sous-titre">${jourLong(new Date(etat.jour + "T00:00"))}</p>
        <div class="heures-choix" id="rHeures">${hs.map(h => { const n = libres(etat.jour, h), p = passee(etat.jour, h); return `<button type="button" data-h="${h}" aria-pressed="${h === etat.heure}" ${n && !p ? "" : "disabled"}><b>${heure(h)}</b><span>${p ? "–" : n ? (n === 1 ? t("sea-place") : t("sea-places", n)) : t("sea-complet")}</span></button>`; }).join("")}</div>` : dispo && moisOuvert() ? `<p class="cal-invite">${t("r-choisir-date")}</p>` : ""}
      </section>
      <section class="chap"><header class="chap-tete"><span class="chap-num">III</span><h2>${t("r-ch-3")}</h2></header>
        ${compteur("adultes", etat.formule === "complete" ? t("r-adultes") : t("r-personnes"), euros(PRIX[etat.formule].adulte))}
        ${etat.formule === "complete" ? compteur("enfants", t("r-enfants"), euros(PRIX.complete.enfant)) : ""}
        ${compteur("petits", t("r-petits"), t("r-gratuit"))}
        ${reste != null ? `<p class="reste ${nbPers() > reste ? "alerte" : ""}">${nbPers() > reste ? t("r-trop", reste) : t("r-reste", reste)}</p>` : ""}
      </section>
      ${ESSAI ? `<section class="chap"><header class="chap-tete"><span class="chap-num">IV</span><h2>${t("r-ch-4")}</h2></header>
        <div class="champs-ligne">${champEssai("nom", "r-nom", "text", "name", 'maxlength="80" autocapitalize="words"', true)}${champEssai("email", "r-email", "email", "email", 'maxlength="120" inputmode="email" autocapitalize="off" spellcheck="false"')}${champEssai("tel", "r-tel", "tel", "tel", 'maxlength="24" inputmode="tel"')}</div>
        ${paiementServeur ? `<p class="paiement-note">${t(paiementServeur === "stripe" ? "es-note-paie" : "es-note")}</p>` : ""}
        <p class="erreur" id="rErreur" role="alert">${etat.erreur ? t(...etat.erreur) : ""}</p>
      </section>` : `<section class="chap"><header class="chap-tete"><span class="chap-num">IV</span><h2>${t("r-ch-4b")}</h2></header>
        <p class="paiement-note">${t("r-suite")}</p>
        <p class="paiement-note">${t("r-cgv")} <a href="cgv.html" target="_blank">${t("r-cgv-lien")}</a>.</p>
        <p class="erreur" id="rErreur" role="alert"></p>
      </section>`}`;
    dessineBillet();
  }
  /* le billet sur parchemin, à côté : ce qui est choisi s’y écrit à mesure ; le total et le bouton en bas (et dans la barre du bas sur téléphone) */
  function dessineBillet() {
    const convives = (f, a, e, p) => [a && `${a} ${t(f === "complete" ? "r-n-adultes" : "r-personnes").toLowerCase()}`, e && `${e} ${t("r-n-enfants")}`, p && `${p} ${t("r-n-petits")}`].filter(Boolean).join(", ");
    const mot = $("rNote"); if (mot) mot.hidden = true;
    if (ESSAI && (etat.essaiFait || etat.retour)) {
      /* mode essai : la confirmation, avec le total calculé par le serveur et la phrase qui dit ce qui est vrai
         (payé seulement si le serveur l'a confirmé ; sans Stripe : rien n'est payé). Au retour du paiement, le billet
         montre ce que le serveur sait de la réservation, sans bouton. */
      const f = etat.essaiFait || etat.retour.f, r = f && f.r;
      $("rBillet").innerHTML = !f ? "" : `<div><dt>${t("r-formule")}</dt><dd>${t(r.formule === "complete" ? "f-complete" : "f-decouverte")}</dd></div>
      <div><dt>${t("r-jour")}</dt><dd>${jourLong(new Date(f.jour + "T00:00"))}</dd></div>
      <div><dt>${t("r-heure")}</dt><dd>${heure(f.heure)}</dd></div>
      <div><dt>${t("r-personnes")}</dt><dd>${convives(r.formule, r.adultes, r.enfants, r.petits)}</dd></div>
      ${f.nom ? `<div><dt>${t("r-nom")}</dt><dd>${esc(f.nom)}</dd></div>` : ""}
      <div><dt>${t("es-numero")}</dt><dd>${esc(r.id)}</dd></div>
      ${f.paye ? `<div class="billet-paye"><dt>${t("es-paiement")}</dt><dd>${t("es-paye")}</dd></div>` : ""}`;
      $("rPied").innerHTML = !f ? "" : `<div class="total"><small>${t("r-total")}</small><b id="rTotal">${euros(r.montant / 100)}</b></div>`;
      $("rBarre").innerHTML = "";
      const phrase = f ? (f.note || "es-ok-phrase") : null;
      if (mot && phrase) { mot.textContent = t(phrase); mot.hidden = false; }
      return;
    }
    const vide = `<em>${t("r-a-choisir")}</em>`, pers = convives(etat.formule, etat.adultes, etat.enfants, etat.petits);
    $("rBillet").innerHTML = `<div><dt>${t("r-formule")}</dt><dd>${t(etat.formule === "complete" ? "f-complete" : "f-decouverte")}</dd></div>
      <div><dt>${t("r-jour")}</dt><dd>${etat.jour ? jourLong(new Date(etat.jour + "T00:00")) : vide}</dd></div>
      <div><dt>${t("r-heure")}</dt><dd>${etat.heure != null ? heure(etat.heure) : vide}</dd></div>
      <div><dt>${t("r-personnes")}</dt><dd>${pers || vide}</dd></div>
`;
    const bouton = id => `<button type="button" class="btn" id="${id}"${ESSAI && etat.envoi ? " disabled" : ""}>${t(ESSAI ? (etat.envoi ? "es-envoi" : paiementServeur === "stripe" ? "r-continuer" : "r-valider") : "r-continuer")}</button>`;
    $("rPied").innerHTML = `<div class="total"><small>${t("r-total")}</small><b id="rTotal">${euros(total())}</b></div>${bouton("rValider")}`;
    $("rBarre").innerHTML = `<div class="total"><small>${t("r-total")}</small><b>${euros(total())}</b></div>${bouton("rValider2")}`;
    $("rValider").onclick = valider; $("rValider2").onclick = valider;
  }
  /* le décalage horaire de Paris ce jour-là (+0100 l'hiver, +0200 l'été), comme l'attend le calendrier de la Grotte */
  const decalage = (j, h) => { const z = new Date(Date.UTC(+j.slice(0, 4), +j.slice(5, 7) - 1, +j.slice(8, 10), Math.floor(h / 60), h % 60)).toLocaleString("en-US", { timeZone: "Europe/Paris", timeZoneName: "longOffset" }).match(/GMT([+-]\d\d):?(\d\d)?/); return z ? z[1] + (z[2] || "00") : "+0100"; };
  /* le mois affiché a-t-il au moins une séance ? */
  const moisOuvert = () => Object.keys(dispo?.[etat.formule] || {}).some(j => j.startsWith(etat.mois) && heuresDe(etat.formule, j).some(h => !passee(j, h) && libres(j, h)));
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  /* en essai : les heures de la formule sont celles des séances reçues ; on ne peut pas ajouter plus de convives qu'il ne reste de places */
  const heuresFormule = () => ESSAI ? [...new Set(Object.values(dispo?.[etat.formule] || {}).flatMap(o => Object.keys(o).map(Number)))].sort((x, y) => x - y) : HEURES[etat.formule];
  const maxPers = () => ESSAI && dispo && etat.jour && etat.heure != null ? libres(etat.jour, etat.heure) : PLACES;
  /* un champ des coordonnées (mode essai) : souligné, son message juste dessous s'il est faux */
  const champEssai = (k, cle, type, auto, plus, large) => `<label class="champ${large ? " large" : ""}${etat.faux[k] ? " faux" : ""}"><span>${t(cle)}</span><input type="${type}" name="${auto}" data-coord="${k}" autocomplete="${auto}" ${plus} required value="${esc(etat[k])}"${etat.faux[k] ? ` aria-invalid="true" aria-describedby="rFaux-${k}"` : ""}>${etat.faux[k] ? `<small class="champ-faux" id="rFaux-${k}">${t(etat.faux[k])}</small>` : ""}</label>`;
  const compteur = (k, nom, prix) => `<div class="compteur"><span>${nom}<small>${prix}</small></span><div class="pas"><button type="button" data-moins="${k}" aria-label="−" ${etat[k] ? "" : "disabled"}>−</button><output aria-live="polite">${etat[k]}</output><button type="button" data-plus="${k}" aria-label="+" ${nbPers() >= maxPers() ? "disabled" : ""}>+</button></div></div>`;
  /* garder la place dans le panneau quand on le redessine */
  const redessine = () => { if (!etat.ouvert) return; const c = $("rCorps"), y = c.scrollTop, w = scrollY; dessinePanneau(); c.scrollTop = y; if (enPage) scrollTo(0, w); };
  if (enPage) $("rCorps").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    if (b.dataset.f) { etat.formule = b.dataset.f; if (etat.heure != null && !libres(etat.jour, etat.heure)) etat.heure = null; if (etat.formule === "decouverte") { etat.adultes += etat.enfants; etat.enfants = 0; } }
    else if (b.dataset.j) { etat.jour = b.dataset.j; if (etat.heure != null && (passee(etat.jour, etat.heure) || !libres(etat.jour, etat.heure))) etat.heure = null; }
    else if (b.dataset.h) etat.heure = +b.dataset.h;
    else if (b.dataset.moins) etat[b.dataset.moins] = Math.max(0, etat[b.dataset.moins] - 1);
    else if (b.dataset.plus) etat[b.dataset.plus]++;
    else if (b.dataset.p) etat.paiement = b.dataset.p;
    else if (b.dataset.lf) etat.langueFilm = b.dataset.lf;
    else if (b.id === "rMoisAv" || b.id === "rMoisAp") { const [y, m] = etat.mois.split("-").map(Number), d = new Date(y, m - 1 + (b.id === "rMoisAp" ? 1 : -1), 1); etat.mois = iso(d).slice(0, 7); }
    else return;
    if (ESSAI) etat.erreur = null;
    redessine();
  });
  if (enPage && ESSAI) {
    /* les coordonnées se gardent à mesure, sans redessiner (on ne perd pas le curseur) ; le message d'un champ s'efface dès qu'on le corrige */
    $("rCorps").addEventListener("input", e => {
      const k = e.target.dataset.coord; if (!k) return;
      etat[k] = e.target.value;
      if (etat.faux[k]) { delete etat.faux[k]; const l = e.target.closest(".champ"); l.classList.remove("faux"); l.querySelector(".champ-faux")?.remove(); e.target.removeAttribute("aria-invalid"); e.target.removeAttribute("aria-describedby"); }
    });
    $("rCorps").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset.coord) { e.preventDefault(); valider(); } });
    const b = $("essaiBandeau"); if (b) b.hidden = false;
    bandeauEssai();
    if ($("essaiQuitter")) $("essaiQuitter").onclick = e => { e.preventDefault(); location.href = location.pathname + "?essai=non&lang=" + L; };
  }
  /* ---------- mode essai : le paiement Stripe (seulement si le serveur l'a branché) ---------- */
  const ID_SESSION = /^cs_[A-Za-z0-9_]{6,250}$/;
  /* le bandeau ne dit « sans paiement » que si le serveur a répondu que le paiement n'est pas branché */
  function bandeauEssai() {
    const s = $("essaiBandeau")?.querySelector("span"); if (!s || !ESSAI) return;
    s.dataset.t = paiementServeur === "a-brancher" ? "es-bandeau" : "es-bandeau-paie"; s.textContent = t(s.dataset.t);
  }
  /* la page de paiement doit être en https (ou sur cet ordinateur, pendant un essai local) */
  const adresseSure = u => typeof u === "string" && (/^https:\/\//.test(u) || (["localhost", "127.0.0.1"].includes(location.hostname) && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u)));
  /* ce qu'on garde dans l'onglet avant de partir payer : le numéro, la session et le nom (pour le billet du retour) */
  const gardePaiement = () => { try { return JSON.parse(sessionStorage.getItem("grotte-paiement")); } catch (e) { return null; } };
  const nettoieAdresse = () => { if (new URLSearchParams(location.search).has("retour")) history.replaceState(null, "", location.pathname + "?essai&lang=" + L); };
  const billetDe = (d, garde, plus) => ({ r: { id: d.numero, formule: d.formule, adultes: d.adultes, enfants: d.enfants, petits: d.petits, montant: d.montant }, jour: d.jour, heure: d.heure, nom: garde && garde.id === d.numero ? garde.nom : "", ...plus });
  /* on arrive d'une autre page (celle du paiement) : la page se remet d'elle-même tout en haut au chargement ; on descend
     donc jusqu'à la réponse après elle (deux images plus tard), et on lui dit de ne plus remonter */
  const vaVoir = (el, bloc) => { bouge = true; requestAnimationFrame(() => requestAnimationFrame(() => el.scrollIntoView({ block: bloc, behavior: "auto" }))); };
  const montreRetour = () => { dessinePanneau(); const x = $("rOk"); if (x) x.focus({ preventScroll: true }); vaVoir($("resa") || panneau, "start"); };
  /* retour de la page de paiement : on demande au serveur où en est la réservation (lui seul sait si c'est payé).
     Si elle est encore « attente » (Stripe prévient le serveur avec un petit délai), on redemande quelques fois. */
  function verifiePaiement(session, garde, essais = [1200, 1500, 2000, 2500, 3000]) {
    etat.retour = { titre: "es-verif-titre", texte: "es-verif-texte" }; montreRetour();
    const encore = { titre: "es-attente-titre", bouton: "es-reverifier", session, garde };
    const demande = reste => fetch("/api/reservations/etat?session=" + encodeURIComponent(session), { cache: "no-store" })
      .then(r => r.json().catch(() => ({})).then(d => ({ code: r.status, d })))
      .catch(() => ({ code: 0, d: {} }))
      .then(({ code, d }) => {
        if (code !== 200) { etat.retour = { ...encore, texte: "es-retour-erreur" }; return montreRetour(); }
        if (d.statut === "payee") {
          etat.retour = null; etat.essaiFait = billetDe(d, garde, { paye: true, note: "es-paye-phrase" });
          try { sessionStorage.removeItem("grotte-paiement"); } catch (e) {}
          montreRetour(); chargeSeances(() => {}, true); return;
        }
        if (d.statut === "attente" && reste.length) return void setTimeout(() => demande(reste.slice(1)), reste[0]);
        if (d.statut === "attente") etat.retour = { ...encore, texte: "es-attente-texte", f: billetDe(d, garde, { note: "es-attente-texte" }) };
        else { etat.retour = { titre: "es-nonpaye-titre", texte: d.sans_place ? "es-sans-place" : "es-expire", bouton: "es-autre" }; try { sessionStorage.removeItem("grotte-paiement"); } catch (e) {} }
        montreRetour();
      });
    demande(essais);
  }
  /* paiement abandonné : on le dit au serveur, qui ferme la page de paiement et rend les places tout de suite.
     Il faut la session gardée dans l'onglet (le numéro seul se devine, il ne suffit pas) ; sans elle, les places reviennent toutes seules plus tard. */
  function abandonPaiement(garde) {
    const fin = cle => {
      etat.avis = cle; etat.envoi = false; try { sessionStorage.removeItem("grotte-paiement"); } catch (e) {}
      nettoieAdresse(); redessine(); const x = $("rAvis"); if (x) { x.focus({ preventScroll: true }); vaVoir($("resa") || x, "start"); }
      chargeSeances(redessine, true);
    };
    if (!garde || !ID_SESSION.test(garde.session || "")) return fin("es-abandon-tard");
    fetch("/api/reservations/abandon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: garde.session }) })
      .then(r => r.json().catch(() => ({})).then(d => ({ code: r.status, d })))
      .catch(() => ({ code: 0, d: {} }))
      .then(({ code, d }) => {
        if (code === 200 && d.statut === "payee") { etat.envoi = false; return verifiePaiement(garde.session, garde); }  /* payé entre-temps (autre onglet) */
        fin(code === 200 && d.statut === "annulee" ? "es-abandon" : "es-abandon-tard");
      });
  }
  function retourPaiement(q) {
    const garde = gardePaiement();
    if (q.get("retour") === "ok" && ID_SESSION.test(q.get("session") || "")) verifiePaiement(q.get("session"), garde);
    else if (q.get("retour") === "annule") abandonPaiement(garde && String(garde.id) === q.get("reservation") ? garde : null);
  }
  /* revenu de la page de paiement par le bouton « retour » du navigateur, la page étant restée en mémoire : c'est un abandon */
  if (enPage && ESSAI) addEventListener("pageshow", e => { if (e.persisted && etat.envoi) abandonPaiement(gardePaiement()); });

  /* mode essai : la réservation part à notre programme, qui recompte les places et calcule le total ;
     il répond soit « a-brancher » (aucun paiement), soit « stripe » avec l'adresse de la page de paiement */
  function validerEssai() {
    if (etat.envoi) return;
    etat.avis = null;
    const dire = (k, n) => { etat.erreur = [k, n]; redessine(); $("rErreur").scrollIntoView({ block: "center", behavior: calme ? "auto" : "smooth" }); };
    etat.erreur = null; etat.faux = {};
    if (!etat.jour) return dire("r-err-jour");
    if (etat.heure == null) return dire("r-err-heure");
    if (!nbPers()) return dire("r-err-pers");
    if (!etat.adultes) return dire("es-err-adulte");
    const reste = libres(etat.jour, etat.heure); if (nbPers() > reste) return dire(reste > 1 ? "r-trop" : reste ? "es-une" : "es-complet", reste);
    /* les mêmes règles que le serveur */
    const nom = etat.nom.replace(/\s+/g, " ").trim(), email = etat.email.trim(), tel = etat.tel.replace(/\s+/g, " ").trim(), faux = {};
    if (nom.length < 2 || nom.length > 80 || /[<>]/.test(nom)) faux.nom = "r-err-nom";
    if (email.length > 120 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(email)) faux.email = "es-err-email";
    if (tel.length > 24 || !/^\+?[0-9 .()\-]+$/.test(tel) || tel.replace(/\D/g, "").length < 6) faux.tel = "es-err-tel";
    if (Object.keys(faux).length) { etat.faux = faux; redessine(); const x = $("rCorps").querySelector(".faux input"); if (x) { x.focus({ preventScroll: true }); x.closest(".champ").scrollIntoView({ block: "center", behavior: calme ? "auto" : "smooth" }); } return; }
    const jour = etat.jour, h = etat.heure, formule = etat.formule;
    /* formule découverte : un seul tarif, tout le monde est compté comme adulte (les moins de 7 ans restent gratuits) */
    const envoi = { seance_id: numeros[jour + " " + h], formule, adultes: etat.adultes + (formule === "complete" ? 0 : etat.enfants), enfants: formule === "complete" ? etat.enfants : 0, petits: etat.petits, nom, email, telephone: tel, langue: L };
    etat.envoi = true; dessineBillet();
    fetch("/api/reservations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(envoi) })
      .then(r => r.json().catch(() => ({})).then(d => ({ code: r.status, d })))
      .catch(() => ({ code: 0, d: {} }))
      .then(({ code, d }) => {
        if (code === 201 && d.reservation && d.paiement === "stripe" && adresseSure(d.url)) {
          /* le paiement est branché : on part payer chez Stripe (le bouton reste sur « Envoi… » pendant le départ) */
          try { sessionStorage.setItem("grotte-paiement", JSON.stringify({ id: d.reservation.id, session: d.session, nom })); } catch (e) {}
          location.href = d.url; return;
        }
        etat.envoi = false;
        if (code === 201 && d.reservation && d.paiement !== "stripe") {
          etat.essaiFait = { r: d.reservation, jour, heure: h, nom };
          dessinePanneau(); panneau.scrollIntoView({ behavior: calme ? "auto" : "smooth", block: "start" }); $("rOk").focus({ preventScroll: true });
          chargeSeances(() => {}, true);  /* les places à jour pour une autre réservation */
          return;
        }
        /* refusé : on dit pourquoi, et on relit les places */
        const n = code === 409 && typeof d.libres === "number" ? d.libres : null;
        const err = n != null ? [n > 1 ? "r-trop" : n ? "es-une" : "es-complet", n] : code === 404 || code === 409 ? ["es-err-seance"] : code === 400 ? ["es-err-donnees"] : code === 502 ? ["es-err-paiement"] : ["es-err-serveur"];
        chargeSeances(() => { if (etat.heure != null && !libres(etat.jour, etat.heure)) etat.heure = null; dire(...err); }, true);
      });
  }
  function valider() {
    if (ESSAI) return validerEssai();
    const err = $("rErreur"), dire = k => { err.textContent = t(k); err.scrollIntoView({ block: "center", behavior: calme ? "auto" : "smooth" }); };
    if (!etat.jour) return dire("r-err-jour");
    if (etat.heure == null) return dire("r-err-heure");
    if (!nbPers()) return dire("r-err-pers");
    const reste = libres(etat.jour, etat.heure); if (nbPers() > reste) { err.textContent = t("r-trop", reste); return; }
    /* la réservation part dans le panier du site de la Grotte (le même formulaire que sa page de réservation) ; on y donne ses coordonnées et on paie */
    const P = SEANCES[etat.formule], [y, m, d] = etat.jour.split("-"), hh = String(Math.floor(etat.heure / 60)).padStart(2, "0"), mm = String(etat.heure % 60).padStart(2, "0");
    const champs = { "add-to-cart": P.id, wc_bookings_field_start_date_day: d, wc_bookings_field_start_date_month: m, wc_bookings_field_start_date_year: y,
      wc_bookings_field_start_date_time: `${etat.jour}T${hh}:${mm}:00${decalage(etat.jour, etat.heure)}`, wc_bookings_field_start_date_local_timezone: "Europe/Paris" };
    if (etat.formule === "complete") { champs["wc_bookings_field_persons_" + P.adulte] = etat.adultes; champs["wc_bookings_field_persons_" + P.enfant] = etat.enfants; }
    else champs["wc_bookings_field_persons_" + P.adulte] = etat.adultes + etat.enfants;
    const f = document.createElement("form"); f.method = "post"; f.action = GROTTE + P.page;
    for (const [k, v] of Object.entries(champs)) { const x = document.createElement("input"); x.type = "hidden"; x.name = k; x.value = v; f.append(x); }
    document.body.append(f); sessionStorage.removeItem("grotte-dispo"); f.submit();
  }

  langue(L, false);
  /* la page « Réserver » : le panneau est ouvert d'office, une adresse peut choisir la formule, le jour et l'heure
     (reserver.html?formule=complete&jour=2026-11-02&heure=1200) */
  if (enPage) {
    const q = new URLSearchParams(location.search), o = {};
    if (["complete", "decouverte"].includes(q.get("formule"))) o.formule = q.get("formule");
    if (/^\d{4}-\d\d-\d\d$/.test(q.get("jour") || "") && q.get("jour") >= iso(auj())) o.jour = q.get("jour");
    if (ESSAI ? /^\d{1,4}$/.test(q.get("heure") || "") : toutes.includes(+q.get("heure"))) o.heure = +q.get("heure");
    ouvrir(o);
    if (ESSAI && q.has("retour")) retourPaiement(q);
    (ESSAI ? chargeSeances : chargeDispo)(() => {
      /* en essai : une heure donnée dans l'adresse peut n'exister que pour l'autre formule */
      if (ESSAI && dispo && etat.jour && etat.heure != null && !libres(etat.jour, etat.heure)) { const f = etat.formule === "complete" ? "decouverte" : "complete"; if (libres(etat.jour, etat.heure, f)) { etat.formule = f; if (f === "decouverte") { etat.adultes += etat.enfants; etat.enfants = 0; } } }
      if (dispo && !etat.jour && !moisOuvert()) { const prem = Object.keys(dispo[etat.formule]).filter(j => heuresDe(etat.formule, j).some(h => !passee(j, h) && libres(j, h))).sort()[0]; if (prem) etat.mois = prem.slice(0, 7); }
      if (etat.jour && etat.heure != null && !libres(etat.jour, etat.heure)) etat.heure = null;
      redessine();
    });
  }
})();

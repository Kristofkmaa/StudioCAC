# Passer saitora.fr sur Cloudflare, pas à pas

Guide interne (il n'est pas publié sur le site). Écrit le 5 décembre 2026, puis **refait le même jour d'après ce qui a vraiment été fait** : le projet est un **Worker** (pas « Pages »), il est en ligne sur son adresse provisoire, la zone saitora.fr est prête chez Cloudflare. Si un bouton a changé de nom, on corrige ce guide le jour même. Les passages marqués *à vérifier* sont ceux dont on n'est pas sûr.

Pour les **sites des clients** (un projet Cloudflare chacun, adresse de test `<nom>.saitora.fr`, puis le domaine du client), voir les deux fiches de `guides/comptes-cloudflare-stripe.md`.

**Pourquoi :** le dépôt GitHub est public (tes notes, le code des clients et les notes de la Grotte sont lisibles par tout le monde) et GitHub Pages n'autorise pas les sites commerciaux (paiement en ligne). Cloudflare est gratuit, autorise l'usage commercial, et c'est là que vivront aussi les bases de données des clients.

**L'ordre compte, pour ne jamais couper le site :**
1. brancher Cloudflare sur le dépôt et vérifier le site sur son adresse provisoire ; **fait**
2. déplacer saitora.fr vers Cloudflare (sans casser l'e-mail) ; **en cours** (zone prête, DNSSEC en cours de coupure chez OVH)
3. **seulement ensuite**, passer le dépôt en privé (GitHub Pages s'arrête avec un dépôt privé sur un compte gratuit).

---

## Ce qu'il y a dans le dépôt

- `outils/publier.py` : copie le site dans `_site/` **sans** les fichiers internes (`ETAT.md`, `CLAUDE.md`, les `NOTES.md` et `style.md` des clients, `outils/`, ce guide, les scripts, les réglages des assistants). Les adresses des pages ne changent pas. Avec `--client <nom>`, il prépare le site d'un seul client (voir l'autre guide).
- `wrangler.jsonc` : les réglages du Worker `saitora`, lus par `npx wrangler deploy` : nom `saitora`, fichiers servis depuis `_site/`, page `404.html` si une adresse n'existe pas, adresse provisoire `…workers.dev` ouverte, pas d'adresse publique par version (`preview_urls: false`).
- `_headers` : quelques protections de base, et « ne pas indexer » pour `clients/`, `labo/`, `animations/`, `guides/`, `saitorapp/` et l'espace pro.

---

## Étape 1 : le compte Cloudflare (fait)

1. Compte créé sur https://dash.cloudflare.com/sign-up, offre gratuite, pas de carte bancaire.
2. **Double vérification** (application d'authentification sur ton téléphone) et **codes de secours sur papier**. Tout l'hébergement de tes clients repose sur ce compte. *À vérifier que c'est bien fait.*

## Étape 2 : brancher le dépôt (fait le 5 décembre 2026)

Cloudflare oriente maintenant les nouveaux projets vers **Workers** : c'est ce qu'on a pris.

1. **Workers & Pages**, **Créer**, onglet **Workers**, **Importer un dépôt** (« Depuis le dépôt Git »).
2. Compte GitHub connecté, Cloudflare autorisé **seulement sur le dépôt `StudioCAC`**.
3. Réglages du projet :

| Réglage | Valeur |
|---|---|
| Nom du projet | `saitora` (le même que dans `wrangler.jsonc`) |
| Branche de production | `claude/amazing-allen-r6m4us` (la branche en ligne) |
| Commande de construction | `python3 outils/publier.py` |
| Commande de déploiement | `npx wrangler deploy` (lit `wrangler.jsonc`) |
| Dossier racine | vide (la racine du dépôt) |

4. Pour éviter les constructions inutiles : **Paramètres**, **Build**, **Branch control**, décocher **« Enable Preview Builds »** (sinon chaque branche de travail lance une construction, et l'offre gratuite n'en fait qu'une à la fois pour tout le compte). *À vérifier que c'est décoché.*

## Étape 3 : vérifier sur l'adresse provisoire (fait)

Le site est en ligne sur **https://saitora.christcaneggiani.workers.dev**. Vérifié :

- l'accueil, les démos, les tarifs, le devis, la charte, le site de la Grotte (`/clients/la-grotte-napoleon/`) ;
- les fichiers internes **ne sont plus là** : `/ETAT.md` affiche une page introuvable (404).

Cloudflare enlève le `.html` des adresses (`/tarifs.html` devient `/tarifs`) : les anciens liens continuent de marcher, ils sont redirigés.

## Étape 4 : déplacer saitora.fr (en cours)

Pour l'adresse sans `www` (saitora.fr), Cloudflare gère tout le domaine : le domaine reste chez OVH, mais c'est Cloudflare qui répond aux questions « où est le site, où est la boîte mail ».

**Déjà fait :**

1. Zone saitora.fr ajoutée chez Cloudflare (offre **Free**), recopiée d'OVH : **18 lignes vérifiées une à une** avec la capture de la zone OVH, toutes en **nuage gris** :
   - **4 MX** : `mx0.mail.ovh.net` (priorité 1), `mx1.mail.ovh.net` (5), `mx2.mail.ovh.net` (50), `mx3.mail.ovh.net` (100) ;
   - **SPF** (TXT `v=spf1 …`) ;
   - **SRV `_autodiscover._tcp`** (réglage automatique des boîtes mail) ;
   - **2 CNAME DKIM** : `ovhmo-selector-1._domainkey` et `ovhmo-selector-2._domainkey` ;
   - les lignes A, AAAA et `www` de GitHub Pages (le site actuel, à enlever plus tard).
2. Serveurs de noms donnés par Cloudflare : **`gerald.ns.cloudflare.com`** et **`vera.ns.cloudflare.com`**.
3. **DNSSEC en cours de désactivation chez OVH.** Il faut attendre que la ligne DS (« Key tag 23455 ») ait disparu chez OVH, **puis encore 2 heures**, avant de changer les serveurs de noms. Sinon le site et l'e-mail peuvent être coupés jusqu'à 48 heures.

**Reste à faire, dans l'ordre :**

4. Chez OVH : `saitora.fr`, onglet **Serveurs DNS**, **Modifier**, remplacer ceux d'OVH par `gerald.ns.cloudflare.com` et `vera.ns.cloudflare.com`.
5. Attendre que Cloudflare affiche le domaine **actif** (il envoie un e-mail).
6. **Tester l'e-mail dans les deux sens** : un message envoyé à contact@saitora.fr arrive, une réponse partie de contact@saitora.fr arrive chez quelqu'un d'autre (et pas dans les indésirables).
7. Dans la zone saitora.fr de Cloudflare : **supprimer les lignes de GitHub Pages** (A, AAAA et `www`), puis tout de suite, dans le Worker `saitora` : **Paramètres**, **Domaines et routes**, **Ajouter**, **Domaine personnalisé** : `saitora.fr`, puis `www.saitora.fr`. Cloudflare crée lui-même les bonnes lignes et le certificat HTTPS. (Il refuse tant qu'une ancienne ligne existe sur ce nom : c'est pour ça qu'on les supprime juste avant.)
8. Vérifier : `https://saitora.fr` et `https://www.saitora.fr` s'ouvrent, avec le cadenas ; le devis envoie bien sa demande.
9. **Réactiver le DNSSEC, chez Cloudflare cette fois** : zone saitora.fr, **DNS**, **Paramètres**, **DNSSEC**, activer ; Cloudflare donne une ligne DS à recopier chez OVH (onglet **DNSSEC** du domaine). Attendre que Cloudflare le dise actif.

## Étape 5 : passer le dépôt en privé

Seulement quand l'étape 4 marche depuis au moins une journée.

1. GitHub, le dépôt `StudioCAC`, **Settings**, tout en bas **Change repository visibility**, **Make private**.
2. Vérifier que le site s'ouvre toujours et qu'un changement poussé sur la branche en ligne se met bien à jour sur saitora.fr en une ou deux minutes (Cloudflare garde l'accès au dépôt privé : il a été autorisé dessus).
3. GitHub Pages s'arrête tout seul ; tu peux aussi le désactiver dans **Settings**, **Pages**.

Les anciens fichiers restent dans l'historique du dépôt, mais personne d'autre que toi ne pourra plus le lire.

---

## Après

- **Les clients** : chacun a ensuite son propre projet Cloudflare et son adresse de test `<nom>.saitora.fr`, puis son propre domaine à son nom (fiches de `guides/comptes-cloudflare-stripe.md`). C'est la session de commande de chaque client qui s'en charge.
- **Ce que ça coûte** : rien pour Cloudflare dans l'offre gratuite (3 000 minutes de construction par mois et une construction à la fois, pour tout le compte). Le domaine reste payé chez OVH comme aujourd'hui.

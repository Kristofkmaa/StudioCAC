# Passer saitora.fr sur Cloudflare, pas à pas

Guide interne (il n'est pas publié sur le site). Écrit le 5 décembre 2026, **pas encore suivi en vrai** : si un bouton a changé de nom, on corrige ce guide le jour même. Les passages marqués *à vérifier* sont ceux dont on n'est pas sûr.

**Pourquoi :** le dépôt GitHub est public (tes notes, le code des clients et les notes de la Grotte sont lisibles par tout le monde) et GitHub Pages n'autorise pas les sites commerciaux (paiement en ligne). Cloudflare est gratuit, autorise l'usage commercial, et c'est là que vivront aussi les bases de données des clients.

**L'ordre compte, pour ne jamais couper le site :**
1. brancher Cloudflare sur le dépôt et vérifier le site sur son adresse provisoire ;
2. déplacer saitora.fr vers Cloudflare (sans casser l'e-mail) ;
3. **seulement ensuite**, passer le dépôt en privé (GitHub Pages s'arrête avec un dépôt privé sur un compte gratuit).

Compter environ une heure, plus l'attente du changement de DNS (de quelques minutes à 24 heures).

---

## Ce qui est déjà prêt dans le dépôt

- `outils/publier.py` : copie le site dans `_site/` **sans** les fichiers internes (`ETAT.md`, `CLAUDE.md`, les `NOTES.md` et `style.md` des clients, `outils/`, ce guide, les scripts, les réglages des assistants). Les adresses des pages ne changent pas.
- `_headers` : quelques protections de base, et « ne pas indexer » pour `clients/`, `labo/`, `animations/`, `guides/`, `saitorapp/` et l'espace pro.

---

## Étape 1 : le compte Cloudflare (si ce n'est pas déjà fait)

1. Créer le compte sur https://dash.cloudflare.com/sign-up avec contact@saitora.fr. Offre gratuite, pas de carte bancaire.
2. **Activer la double vérification** (application d'authentification sur ton téléphone) et **garder les codes de secours sur papier**. Tout l'hébergement de tes clients reposera sur ce compte.

## Étape 2 : brancher le dépôt

1. Dans Cloudflare : **Workers & Pages**, puis **Créer**. Choisir l'onglet **Pages**, puis **Importer un dépôt Git existant** (*à vérifier : Cloudflare met parfois en avant « Workers » à la place ; c'est bien « Pages » qu'on veut ici*).
2. Connecter ton compte GitHub et autoriser Cloudflare **seulement sur le dépôt `StudioCAC`** (pas sur tous tes dépôts).
3. Réglages du projet :
   - **Nom du projet** : `saitora` (l'adresse provisoire sera `saitora.pages.dev`).
   - **Branche de production** : `claude/amazing-allen-r6m4us` (c'est la branche en ligne aujourd'hui).
   - **Préréglage du framework** : aucun.
   - **Commande de construction** : `python3 outils/publier.py`
   - **Répertoire de sortie** : `_site`
4. Lancer le déploiement. Il dure une à deux minutes.

## Étape 3 : vérifier sur l'adresse provisoire

Ouvrir `https://saitora.pages.dev` (ou l'adresse affichée par Cloudflare) et vérifier :

- l'accueil, la vidéo, les démos, les tarifs, le devis (envoie-toi une demande d'essai : elle doit arriver sur contact@saitora.fr), la charte et son « vrai test » des animations ;
- le site de la Grotte : `https://saitora.pages.dev/clients/la-grotte-napoleon/` ;
- que les fichiers internes **ne sont plus là** : `https://saitora.pages.dev/ETAT.md` doit afficher une page introuvable.

Cloudflare enlève le `.html` des adresses (`/tarifs.html` devient `/tarifs`) : les anciens liens continuent de marcher, ils sont redirigés.

Si quelque chose ne va pas : rien n'est encore changé pour les visiteurs, saitora.fr est toujours sur GitHub. Dis-moi ce que tu vois.

## Étape 4 : déplacer saitora.fr (le moment délicat : l'e-mail)

Pour l'adresse sans `www` (saitora.fr), Cloudflare demande de gérer tout le domaine : on garde le domaine chez OVH, mais c'est Cloudflare qui répond aux questions « où est le site, où est la boîte mail ».

1. **Avant tout, noter ce qui existe chez OVH.** Dans l'espace client OVH : Noms de domaine, `saitora.fr`, onglet **Zone DNS**. Faire une capture d'écran de toute la liste, surtout les lignes **MX**, **SPF** (TXT qui commence par `v=spf1`), **DKIM** et **DMARC**. Ce sont elles qui font marcher contact@saitora.fr.
2. Dans Cloudflare : **Ajouter un domaine**, `saitora.fr`, offre **Free**. Cloudflare recopie la zone d'OVH tout seul.
3. **Comparer** la liste de Cloudflare avec ta capture d'OVH : chaque ligne MX, SPF, DKIM et DMARC doit y être, à l'identique. Ajouter à la main celles qui manquent. Les lignes MX et e-mail doivent rester en **nuage gris** (« DNS seulement »), jamais en orange.
4. Cloudflare donne **deux serveurs de noms** (par exemple `xxx.ns.cloudflare.com`). Chez OVH : `saitora.fr`, onglet **Serveurs DNS**, **Modifier**, remplacer ceux d'OVH par les deux de Cloudflare. Désactiver DNSSEC chez OVH avant, s'il est actif (*à vérifier, OVH le signale en général*).
5. Attendre que Cloudflare affiche le domaine comme **actif** (il envoie un e-mail).
6. Dans le projet Pages `saitora` : **Domaines personnalisés**, ajouter `saitora.fr`, puis `www.saitora.fr`. Cloudflare crée lui-même les bonnes lignes et le certificat HTTPS.
7. Vérifier : `https://saitora.fr` s'ouvre, `https://www.saitora.fr` aussi, et **un e-mail envoyé à contact@saitora.fr arrive bien**, puis une réponse partie de contact@saitora.fr arrive chez quelqu'un d'autre.

## Étape 5 : passer le dépôt en privé

Seulement quand l'étape 4 marche depuis au moins une journée.

1. GitHub, le dépôt `StudioCAC`, **Settings**, tout en bas **Change repository visibility**, **Make private**.
2. Vérifier que le site s'ouvre toujours et qu'un changement poussé sur la branche en ligne se met bien à jour sur saitora.fr en une ou deux minutes.
3. GitHub Pages s'arrête tout seul ; tu peux aussi le désactiver dans **Settings**, **Pages**.

Les anciens fichiers restent dans l'historique du dépôt, mais personne d'autre que toi ne pourra plus le lire.

---

## Après

- **Les sauvegardes privées de Claude** (pages privées de l'accueil et de la Grotte) ne changent pas.
- **Les clients** : chacun aura ensuite son propre projet Cloudflare (voir `guides/comptes-cloudflare-stripe.md`), avec une adresse de test du genre `grotte.saitora.fr`, puis son propre domaine à son nom.
- **Ce que ça coûte** : rien pour Cloudflare dans l'offre gratuite. Le domaine reste payé chez OVH comme aujourd'hui.

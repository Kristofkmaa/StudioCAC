# Les comptes : Cloudflare chez Saitora, Stripe chez le client

Guide Saitora, écrit le 5 décembre 2026, refait le même jour après décision de l'utilisateur. La partie 1 et ses deux fiches (projet Cloudflare, mise en ligne sur le domaine du client) servent pour **chaque client**. Le reste (base de données, Stripe) seulement pour ceux dont le site doit enregistrer quelque chose ou encaisser (réservations, boutique, paiement en ligne).

Il sert à nous deux : à toi pour savoir quoi demander au client et où cliquer, à Claude pour savoir ce qu'il a le droit de faire et ce qu'il ne doit jamais voir.

> **Ce guide n'a pas encore servi en vrai.** Le premier client à passer par là est La Grotte Napoléon. Les écrans de Cloudflare et de Stripe changent souvent : si un bouton n'a plus le même nom, on corrige ce guide le jour même. Les passages marqués « à vérifier » sont ceux dont je ne suis pas sûr.

## La règle : qui tient quoi

| | À qui est le compte | Pourquoi |
|---|---|---|
| **Cloudflare** (hébergement, base de données) | **À toi, un seul compte pour tous tes clients** | L'hébergement fait partie de l'abonnement que tu vends. Le client n'a rien de technique à gérer. |
| **Stripe** (paiement) | **Au client, toujours** | C'est son argent et sa société : Stripe doit vérifier son identité et verser sur son compte en banque. Saitora ne touche jamais l'argent. |
| **Nom de domaine** | **Au nom du client**, même si c'est toi qui le règles | S'il part, il garde son adresse. |

## Le guide à remettre au client

`guides/vos-comptes.pdf` (5 pages A4, à imprimer ou à envoyer) explique au client, avec ses mots, le seul compte qu'il a à créer : Stripe. Avant de le donner, écris à la main sur la couverture son nom et la date, et page 4 l'adresse à inviter et le rôle Stripe. Sa source est `guides/vos-comptes.html` ; après une modification, refaire le PDF avec `node outils/guide-pdf.js`. **Si ce guide-ci change (une étape, un tarif), corriger aussi celui du client.**

## Partie 1 : Cloudflare, ton compte

**À quoi ça sert :** Cloudflare héberge les sites et leur donne une petite base de données (pour garder les réservations) et un petit programme côté serveur (pour parler à Stripe, envoyer les confirmations). GitHub Pages, où sont nos sites aujourd'hui, ne sait pas faire ça et interdit les sites surtout commerciaux.

**Ce que ça coûte :** rien pour commencer. **Attention, la limite gratuite est comptée pour tout ton compte, donc partagée entre tous tes clients** : 100 000 visites de programme par jour, et une limite par jour sur la base de données ; depuis le 1er septembre 2026, si on dépasse celle de la base, elle refuse de répondre jusqu'au lendemain. Avec quelques commerces on en est très loin. Le jour où on s'en approche, il faut passer à l'offre payante, quelques euros par mois pour l'ensemble. *À vérifier : [tarifs Workers](https://developers.cloudflare.com/workers/platform/pricing/), [tarifs D1](https://developers.cloudflare.com/d1/platform/pricing/).*

### Une seule fois

1. **Créer ton compte** sur https://dash.cloudflare.com/sign-up avec ton e-mail professionnel. Offre gratuite, pas de carte bancaire à donner.
2. **Vérifier l'e-mail**, puis **activer la double vérification** (code par application sur le téléphone). Ce compte protège les sites de tous tes clients : c'est le plus important à protéger.
3. **Garder les codes de secours** que Cloudflare te donne, sur papier, ailleurs que sur ton téléphone. Si tu perds le téléphone sans ces codes, tu perds l'accès à tous les sites.

### Pour chaque client

4. **Créer un projet à son nom** : suivre la fiche **« Nouveau client sur Cloudflare »** plus bas. À chaque fois que Claude publie, Cloudflare met le site à jour tout seul.
5. **Créer sa base de données, rien que pour lui**, et la relier à son projet (détail dans la fiche « Nouveau client sur Cloudflare », étape 6). Une base par client, jamais une base commune : c'est ce qui permet de lui rendre ses données s'il part, et d'éviter qu'un client voie celles d'un autre.
6. **Ranger ses clés secrètes** (celles de Stripe, voir plus bas) dans son projet : réglages du projet, « Variables and Secrets », type **Secret**. Une fois enregistrée, la clé n'est plus lisible par personne, même par toi.
7. **Le nom de domaine** : le jour de la bascule seulement, suivre la fiche **« Mise en ligne sur le domaine du client »** plus bas.

## Fiche : nouveau client sur Cloudflare

Pour **chaque client**, même un site vitrine simple : chaque site a son propre projet Cloudflare, branché sur le même dépôt GitHub mais seulement sur son dossier `clients/<nom>/`. Écrite le 5 décembre 2026 d'après la documentation de Cloudflare et ce qu'on a fait pour saitora ; **pas encore suivie en vrai pour un client** : corriger dès qu'un bouton a changé.

C'est **la session de commande du client** qui s'en occupe : elle prépare les fichiers, puis te guide écran par écran. Tu cliques, tu envoies des captures ; Claude ne voit jamais un mot de passe ni une clé.

Dans cette fiche, `<nom>` est le nom du dossier du client (par exemple `la-grotte-napoleon`) : minuscules, chiffres et tirets.

### Avant (Claude, dans la session de commande)

1. Écrire les réglages du projet : `python3 outils/publier.py --client <nom> --reglages`. Cela crée `clients/<nom>/wrangler.jsonc` (modèle : `outils/hebergement/wrangler-client.jsonc`).
2. Les essayer comme Cloudflare le fera : `cd clients/<nom> && python3 ../../outils/publier.py --client <nom> && npx wrangler deploy --dry-run`. Le résultat doit lister les fichiers du site, sans erreur. Vérifier dans `_site/` qu'il n'y a ni `NOTES.md`, ni `style.md`, ni `style.json`, ni charte.
3. Commit, push, et publier sur la branche en ligne comme d'habitude : **le fichier `wrangler.jsonc` doit être sur la branche en ligne avant que tu crées le projet**, sinon la première construction échoue.

### Créer le projet (toi, dans Cloudflare)

> **Plus simple, si le connecteur claude.ai « Cloudflare API MCP Server » (https://mcp.cloudflare.com/mcp) est branché dans la session** : Claude crée le projet lui-même, après ton accord, sans clics (fait ainsi pour La Grotte Napoléon le 5 décembre 2026). Méthode : créer le Worker (`PUT /accounts/{id}/workers/scripts/<nom>`, petit programme d'attente) ; lire les identifiants du dépôt et le jeton de construction du projet saitora (`GET /accounts/{id}/builds/workers/<tag de saitora>/triggers`) ; `POST /accounts/{id}/builds/triggers` avec le tag du nouveau Worker, ce dépôt, la branche `claude/amazing-allen-r6m4us`, le dossier racine `clients/<nom>`, les commandes du tableau ci-dessous, les dossiers surveillés de l'étape 7 et les aperçus coupés, avec le jeton « saitora build token » ; puis lancer la première construction sur cette branche. Les étapes 4 à 8 ne sont alors plus des clics à toi.

4. **Workers & Pages**, **Créer**, onglet **Workers**, puis **Importer un dépôt** (« Depuis le dépôt Git », comme pour saitora). Choisir ton compte GitHub et le dépôt `StudioCAC` (déjà autorisé pour saitora).
5. Remplir exactement :

| Réglage | Valeur |
|---|---|
| Nom du projet | `<nom>` (exactement le même que dans `wrangler.jsonc`, sinon Cloudflare refuse) |
| Branche de production | `claude/amazing-allen-r6m4us` (la branche en ligne, comme saitora) |
| Commande de construction | `python3 ../../outils/publier.py --client <nom>` |
| Commande de déploiement | `npx wrangler deploy` |
| Dossier racine (« Root directory », parfois dans « Paramètres avancés ») | `clients/<nom>` |
| Variables de construction | aucune |

   Lancer. La construction dure une à deux minutes. Envoie une capture de la fin du journal (« Success » ou l'erreur).
6. **Seulement si le site garde des données** (réservations) : **Stockage et bases de données**, **D1**, **Créer**, nom `<nom>`. Si le connecteur claude.ai « Cloudflare Developer Platform » est branché dans la session, **Claude peut créer la base lui-même, après ton accord** (le connecteur sait créer et lire les bases D1, pas créer un projet relié à GitHub ni ajouter un domaine : ça reste des clics à toi). Cloudflare affiche un identifiant (« Database ID ») : ce n'est pas un secret, tu peux le donner à Claude, qui le met dans `wrangler.jsonc`. On relie toujours la base par ce fichier, pas par les écrans du projet : à chaque publication, le fichier l'emporte sur ce qui a été réglé à la main. Les **secrets** (clés Stripe), eux, se rangent à la main : projet, **Paramètres**, **Variables et secrets**, **Ajouter**, type **Secret** (ils restent d'une publication à l'autre).

### Régler le projet (toi, une fois créé)

7. **Paramètres**, **Build**, **Build watch paths** (les dossiers surveillés), pour que le projet ne se reconstruise que quand son site change :
   - Inclure : `clients/<nom>/*, polices/*, outils/publier.py, outils/hebergement/*`
   - Exclure : `*.md` (une note modifiée ne relance rien)
8. **Paramètres**, **Build**, **Branch control** : **décocher « Enable Preview Builds »**. Sinon chaque branche de travail de Claude lance une construction. L'offre gratuite ne fait qu'**une construction à la fois pour tout le compte** et 3 000 minutes par mois : avec dix clients, chaque minute compte.
9. L'adresse provisoire s'affiche dans **Paramètres**, **Domaines et routes** : `https://<nom>.christcaneggiani.workers.dev`. Elle n'est pas indexée par les moteurs de recherche (`_headers`).

### L'adresse de test `<nom>.saitora.fr`

Possible seulement quand la zone saitora.fr est **active** chez Cloudflare (après le changement des serveurs de noms chez OVH).

10. Dans le projet du client : **Paramètres**, **Domaines et routes**, **Ajouter**, **Domaine personnalisé**, taper `<nom>.saitora.fr`. Cloudflare crée tout seul la ligne DNS et le certificat HTTPS, en quelques minutes. (Ça échoue si une ligne `<nom>` existe déjà dans la zone saitora.fr : la supprimer d'abord.)
11. C'est cette adresse qu'on donne au client pour valider sa maquette. Elle n'est pas indexée non plus.

### Vérifier (Claude, avec tes captures)

12. La page d'accueil et chaque page du site s'ouvrent, avec leurs polices et leurs photos, sur téléphone et sur ordinateur.
13. Les fichiers internes sont introuvables : `/NOTES.md`, `/style.md`, `/style.json`, `/wrangler.jsonc` doivent afficher une page introuvable.
14. Noter dans `clients/<nom>/NOTES.md` : nom du projet, adresse provisoire, adresse de test, base D1 oui ou non, date.

### Ce qui est propre à La Grotte Napoléon (premier client)

- Projet `la-grotte-napoleon`, réglages déjà écrits : `clients/la-grotte-napoleon/wrangler.jsonc` (essayé le 5 décembre 2026 : 130 fichiers, aucun lien cassé, `reserver.html` et `gestion.html` présents, aucun fichier interne). Adresse de test prévue : `la-grotte-napoleon.saitora.fr` (ou plus court, `grotte.saitora.fr` : n'importe quel nom libre de la zone saitora.fr marche, le nom du projet ne change pas).
- **Pas de base D1 pour l'instant** : la page Réserver et le calendrier du gérant (`gestion.html`) lisent et écrivent dans **WooCommerce Bookings de l'ancien WordPress** (`https://lagrottenapoleon.fr/wp-json/…`). Rien à créer dans Cloudflare pour ça.
- À vérifier sur l'adresse de test : que les places s'affichent bien depuis la nouvelle adresse (le WordPress doit accepter les appels venant d'un autre site, comme il le fait aujourd'hui depuis saitora.fr).
- **Piège pour la bascule sur `lagrottenapoleon.fr`** : le jour où le domaine pointe vers le nouveau site, l'ancien WordPress n'est plus à cette adresse, et le calendrier ne répond plus. Avant la bascule, il faut soit mettre le WordPress sur un sous-domaine (par exemple `reservations.lagrottenapoleon.fr`, une ligne DNS en nuage gris vers son hébergement actuel, et changer l'adresse dans `grotte.js` et `gestion.js`), soit avoir remplacé le calendrier (outil de réservation ou base D1). À décider avant de cocher la liste de mise en ligne.

*À savoir : tant que le projet saitora publie aussi le dossier `clients/`, le site reste visible en plus à l'ancienne adresse `saitora.fr/clients/<nom>/` (non indexée). On l'enlèvera quand tous les clients auront leur projet.*

## Fiche : mise en ligne sur le domaine du client (liste à cocher)

Le jour où la maquette est validée et où le site passe sur l'adresse du client (par exemple `lagrottenapoleon.fr`). Comme pour saitora.fr, Cloudflare va gérer toute la zone du domaine : le domaine reste chez son vendeur (OVH, Gandi, IONOS…), mais c'est Cloudflare qui dira « où est le site, où est la boîte mail ». **Le danger, c'est l'e-mail du client** : une ligne oubliée et il ne reçoit plus ses messages. On prend le temps.

**La zone du client va dans ton compte Cloudflare** (comme son projet). Pour son vendeur de domaine, c'est **le client** qui se connecte, ou toi s'il t'a donné un accès délégué : jamais son mot de passe à Claude.

### Avant

- [ ] Le domaine est **au nom du client** (titulaire = lui ou sa société), pas au tien. Sinon, le faire corriger chez le vendeur d'abord.
- [ ] Le site est validé par le client sur `<nom>.saitora.fr`.
- [ ] **Capture de sa zone DNS chez son vendeur**, en entier (chez OVH : Noms de domaine, le domaine, onglet **Zone DNS** ; faire défiler jusqu'en bas, plusieurs captures s'il le faut).
- [ ] Noter qui gère son e-mail (OVH, Google, Microsoft…) et l'adresse qu'il lit vraiment.

### Ajouter la zone chez Cloudflare

- [ ] Cloudflare, **Ajouter un domaine**, le domaine du client, offre **Free**. Cloudflare recopie la zone tout seul.
- [ ] **Capture de la zone importée par Cloudflare.**
- [ ] Claude compare les deux captures **ligne par ligne**. Chaque ligne e-mail doit être là, à l'identique :
  - [ ] **MX**, toutes, **avec leurs priorités** (chez OVH par exemple : 1 mx0, 5 mx1, 50 mx2, 100 mx3 .mail.ovh.net) ;
  - [ ] **SPF** : la ligne TXT qui commence par `v=spf1` (une seule) ;
  - [ ] **DKIM** : les lignes qui contiennent `_domainkey` (TXT ou CNAME) ;
  - [ ] **DMARC** : la ligne TXT `_dmarc` (s'il y en a une) ;
  - [ ] **SRV `_autodiscover._tcp`** (configuration automatique des boîtes mail) et les éventuels `autoconfig` / `autodiscover` ;
  - [ ] les autres lignes utiles (vérification Google, Microsoft…).
- [ ] Ajouter à la main celles qui manquent.
- [ ] **Tout ce qui touche l'e-mail en nuage gris** (« DNS uniquement »), jamais en orange : MX, les noms vers lesquels pointent les MX, `autodiscover`, `autoconfig`, `mail`, `imap`, `smtp`, `pop`, `webmail`.
- [ ] Noter les **deux serveurs de noms** donnés par Cloudflare pour ce domaine.

### Couper le DNSSEC chez le vendeur (s'il est actif)

- [ ] Chez le vendeur, **désactiver le DNSSEC** (chez OVH : le domaine, onglet **Zone DNS** ou **Informations générales**, « DNSSEC », désactiver).
- [ ] **Attendre que la clé DS ait disparu** (chez OVH, la ligne DS avec son « Key tag » n'apparaît plus ; Claude peut aussi vérifier avec `dig DS <domaine> +short`, qui ne doit plus rien répondre), **puis encore 2 heures**. Changer les serveurs de noms avant, c'est couper le site et l'e-mail jusqu'à 48 heures.

### Changer les serveurs de noms

- [ ] Chez le vendeur : le domaine, onglet **Serveurs DNS**, **Modifier**, remplacer ses serveurs par les deux de Cloudflare.
- [ ] Attendre que Cloudflare affiche le domaine **Actif** (il envoie un e-mail ; de quelques minutes à 24 heures).

### Tester l'e-mail dans les deux sens

- [ ] Un e-mail **envoyé à** l'adresse du client (depuis une autre boîte) arrive.
- [ ] Un e-mail **envoyé depuis** l'adresse du client arrive ailleurs, et pas dans les indésirables.
- [ ] Si l'un des deux ne marche pas : revenir à la comparaison des lignes, avant toute autre chose.

### Brancher le site

- [ ] Dans le projet Cloudflare du client : **Paramètres**, **Domaines et routes**, **Ajouter**, **Domaine personnalisé** : le domaine (`exemple.fr`), puis `www.exemple.fr`. Cloudflare crée les lignes et les certificats. Si l'ancien site avait une ligne A ou CNAME sur ces noms, la supprimer d'abord (Cloudflare refuse sinon), **seulement au moment de brancher** : l'ancien site s'arrête à cet instant.
- [ ] `https://exemple.fr` et `https://www.exemple.fr` ouvrent le nouveau site, avec le cadenas.
- [ ] Enlever le bandeau « maquette à valider » et la balise `noindex` des pages (Claude), publier.
- [ ] Les anciennes adresses importantes de l'ancien site (pages vues dans Google) renvoient vers les nouvelles (Claude, fichier `_redirects` dans `clients/<nom>/`).

### Après

- [ ] **Réactiver le DNSSEC chez Cloudflare** (le domaine, **DNS**, **Paramètres**, **DNSSEC**, activer), puis recopier chez le vendeur la ligne DS que Cloudflare donne (chez OVH : onglet DNSSEC). Attendre que Cloudflare le dise actif.
- [ ] Retester l'e-mail dans les deux sens.
- [ ] Déclarer le site dans Google Search Console (au nom du client).
- [ ] Noter la date, le domaine et les serveurs de noms dans `clients/<nom>/NOTES.md`.

## Partie 2 : Stripe, le compte du client

**À quoi ça sert :** encaisser par carte sur le site. Le client paie, l'argent arrive sur le compte Stripe du commerçant, puis sur son compte en banque quelques jours après.

**Ce que ça coûte au client :** pas d'abonnement. Une commission sur chaque paiement, autour de **1,5 % + 0,25 €** pour une carte européenne classique, plus pour les cartes professionnelles et hors Europe. Ces chiffres viennent de sites tiers et ne sont pas tous d'accord : *à vérifier sur la [page officielle](https://stripe.com/fr/pricing) avant de l'annoncer au client.*

**Si le client a déjà un compte Stripe** (c'est le cas de la Grotte Napoléon, dont le compte est branché sur son ancien site) : on n'en crée pas un deuxième. On saute les étapes 1 et 2, il t'invite sur son compte, et on crée une **nouvelle** clé limitée et un **nouveau** point de contact pour le nouveau site. On ne touche pas à ce que l'ancien site utilise tant qu'il tourne encore.

### Ce que tu demandes au client

Une adresse e-mail qu'il lit vraiment, son téléphone, sa pièce d'identité, son SIRET et l'adresse de la société, un RIB professionnel, et un quart d'heure avec lui.

### Étapes, avec le client

1. **Créer le compte** sur https://dashboard.stripe.com/register avec son e-mail.
2. **Activer le compte** : Stripe demande qui il est (identité, date de naissance), sa société (SIRET, adresse, activité) et son RIB. **Lui seul peut remplir ça.** Tant que ce n'est pas fait, on peut tester mais pas encaisser pour de vrai.
3. **Activer la double vérification.**
4. **Régler ce que voient ses clients** : nom affiché sur le relevé bancaire, e-mail et téléphone du commerce, logo et couleur.
5. **T'inviter** : réglages, « Team », ajouter ton e-mail professionnel. Dans l'écran « Ajouter un membre », les rôles sont rangés par groupes : choisir **Développeur** (*Developer*), dans « Rôles de développement ». Il permet de créer et gérer les clés, de voir et rembourser les paiements, de voir le solde et les virements, et même de lancer un virement du solde vers le compte bancaire déjà enregistré ; il ne permet **pas** de changer le compte bancaire ni le calendrier des virements, ni d'inviter ou retirer des membres, ni de changer le titulaire. C'est le seul rôle non administrateur qui peut créer des clés réelles. Si le client veut donner le moins possible au début, il peut d'abord choisir **Sandbox User** (« Rôles d'environnement de test » : ne voit rien du compte réel, seulement des espaces d'essai), puis passer en Développeur pour la mise en vrai. *Vérifié le 6 décembre 2026 dans la [liste officielle des rôles](https://docs.stripe.com/get-started/account/teams/roles).*

### Étapes, toi tout seul ensuite

6. **Travailler d'abord en mode test.** Stripe a un espace d'essai avec de fausses cartes : on y fait tous les essais, sans vrai argent. On ne passe en réel qu'une fois tout vérifié.
7. **Créer une clé limitée**, pas la clé complète : dans « Developers », « API keys », créer une « restricted key » qui ne peut faire que ce dont le site a besoin (créer un paiement, le lire). Stripe lui-même le conseille. [Page officielle](https://docs.stripe.com/keys/restricted-api-keys)
8. **Coller cette clé dans le projet Cloudflare du client** (partie 1, étape 6). Nulle part ailleurs.
9. **Créer le point de contact** (« webhook ») : c'est par là que Stripe prévient le site qu'un paiement a réussi. Stripe donne un deuxième secret, à ranger lui aussi dans Cloudflare.
10. **Faire un vrai paiement d'essai** d'un petit montant avec le client, puis le rembourser, avant d'annoncer que ça marche.

## Partie 3 : ce à quoi tu t'engages en hébergeant

En gardant Cloudflare chez toi, tu deviens l'hébergeur de tes clients. Quatre conséquences :

- **Rendre le site et les données si le client part.** À écrire dans les conditions de vente (`cgv.html`) : il repart avec les fichiers de son site et un export de ses réservations.
- **Protéger les données de ses clients.** Les noms et e-mails des personnes qui réservent sont sur ton compte : tu en es responsable au titre du RGPD, comme « sous-traitant » du commerçant. À mentionner dans les conditions et les mentions légales, et *à faire relire par quelqu'un dont c'est le métier*.
- **Tout repose sur un seul compte.** S'il est bloqué ou piraté, tous les sites tombent ensemble. D'où la double vérification et les codes de secours (partie 1), et une copie régulière des bases de données hors de Cloudflare. *Fréquence et méthode à fixer sur le premier vrai cas.*
- **Surveiller la limite gratuite**, puisqu'elle est commune à tous.

## Partie 4 : ce qu'il faut aussi prévoir

Ces points ne sont pas encore tranchés : on les fixera sur le premier vrai cas, puis on complétera ce guide.

- **Les e-mails de confirmation.** Stripe envoie tout seul un reçu de paiement, mais pas le billet ni la confirmation de réservation. Il faut un service d'envoi d'e-mails, une clé de plus à ranger en « Secret », et des réglages sur le nom de domaine pour que les messages n'arrivent pas dans les indésirables. **Choisi le 6 décembre 2026 : Resend**, sur **un seul compte Saitora** (contact@saitora.fr), comme Cloudflare ; ne pas ouvrir plusieurs comptes gratuits à des adresses différentes. Offre gratuite : 3 000 e-mails par mois, 100 par jour, 3 domaines (*un site tiers dit 1, à vérifier*), envoi mis en pause au plafond. Payant : 20 $ par mois pour 50 000 e-mails, 10 domaines, sans plafond par jour. Le quota est partagé entre tous les clients : rester gratuit tant que ça tient, passer à 20 $ par mois quand un deuxième ou troisième client approche du plafond, et le répercuter dans l'abonnement. Changer de compte plus tard est simple (revalider le domaine, changer la clé). L'envoi d'e-mails de Cloudflare demande sa formule payante : écarté. La clé Resend se range en « Secret » dans le projet du client, jamais dans le dépôt.
- **La connexion du gérant à sa page.** Pas de mot de passe fait maison. **« Cloudflare Access »**, qui envoie un code par e-mail au gérant : en place pour La Grotte Napoléon (espace « Saitora », saitora.cloudflareaccess.com, gratuit, sans carte ; fonctionne aussi sur une adresse workers.dev). Une application Access par client, devant ses pages de gestion, avec seulement les adresses du gérant et contact@saitora.fr.
- **Le code est visible tant que le dépôt est public.** Le programme côté serveur sera lisible par tous. Sans clé dedans ce n'est pas dangereux, mais c'est une raison de plus de passer le dépôt en privé (voir `ETAT.md`).

## Si le client quitte un ancien système (WordPress ou autre)

- **Reprendre les réservations déjà prises** : elles doivent apparaître dans le nouveau calendrier avant la bascule, sinon on vend deux fois la même place.
- **Ne rien oublier de ce que l'ancien système faisait** : boutique, bons cadeaux, e-mails automatiques, pages légales. On en fait la liste avec le client avant de commencer.
- **Garder l'ancien en marche** jusqu'au jour de la bascule, puis encore quelques semaines en lecture seule, le temps de vérifier qu'il ne manque rien.

## Ce que Claude fait, et ce qu'il ne voit jamais

| | Claude | Toi | Le client |
|---|---|---|---|
| Écrire le site, la base de données, le programme | oui | | |
| Tenir le compte Cloudflare, créer le projet et la base du client | | oui | |
| Créer son compte Stripe, donner son identité et son RIB | | | oui |
| T'inviter sur son compte Stripe | | | oui |
| Créer les clés Stripe et les coller dans Cloudflare | | oui | |
| Voir une clé ou un mot de passe | **jamais** | le temps de la coller | |

- **Aucune clé dans le dépôt, ni dans la conversation avec Claude.** Si Claude a besoin de savoir qu'une clé est en place, tu lui dis « c'est fait », tu ne la colles pas.
- Claude peut te guider écran par écran pendant que tu cliques, et tester le site une fois les clés en place.
- **Une clé collée par erreur dans une conversation ou un fichier est à considérer comme perdue** : on la supprime dans Stripe et on en crée une autre.

## Avant de mettre en vrai : la liste

- [ ] Ton compte Cloudflare a la double vérification, et tu as tes codes de secours sur papier.
- [ ] Le client a son projet et sa base de données à lui dans ton compte.
- [ ] Le compte Stripe est au nom du client, activé (identité et RIB validés), avec la double vérification.
- [ ] Tu es invité sur son Stripe, avec ton e-mail professionnel.
- [ ] Les clés sont dans Cloudflare en « Secret », et nulle part ailleurs.
- [ ] Une réservation et un paiement d'essai ont réussi en mode test.
- [ ] Un vrai petit paiement a réussi, puis a été remboursé.
- [ ] Le client a reçu l'e-mail de confirmation et sait où voir ses réservations et son argent.
- [ ] Les conditions de vente et les mentions légales du site disent qui encaisse et qui héberge.
- [ ] Si le client avait un ancien système : ses réservations déjà prises sont reprises, et tout ce qu'il faisait est remplacé (boutique comprise).
- [ ] L'ancien système (WordPress ou autre) reste en place jusqu'à ce point, et n'est coupé qu'après.

## Si le client part

- Il te retire de son compte Stripe et supprime la clé qu'on avait créée. Son argent n'a jamais quitté son compte.
- Tu lui remets les fichiers de son site et un export de ses réservations, puis tu supprimes son projet et sa base de ton compte Cloudflare.
- Son nom de domaine reste à lui.
- Tu notes la date dans ses notes (`clients/<nom>/NOTES.md`).

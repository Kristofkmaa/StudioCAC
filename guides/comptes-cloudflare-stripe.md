# Les comptes : Cloudflare chez Saitora, Stripe chez le client

Guide Saitora, écrit le 5 décembre 2026, refait le même jour après décision de l'utilisateur. À suivre pour **chaque client dont le site doit enregistrer quelque chose ou encaisser** (réservations, boutique, paiement en ligne). Un site vitrine simple n'en a pas besoin.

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

4. **Créer un projet à son nom** : « Workers & Pages », créer un projet à partir du dépôt GitHub, et indiquer le dossier du client (`clients/<nom>`). Cloudflare oriente aujourd'hui les nouveaux projets vers « Workers » plutôt que « Pages » : prendre ce qu'il propose. À chaque fois que Claude publie, Cloudflare met le site à jour tout seul. *À vérifier sur la Grotte : c'est la première fois qu'on le fait, et le dépôt doit sans doute devenir privé avant (voir `ETAT.md`, « passer en hébergement pro »).*
5. **Créer sa base de données, rien que pour lui**, et la relier à son projet. Une base par client, jamais une base commune : c'est ce qui permet de lui rendre ses données s'il part, et d'éviter qu'un client voie celles d'un autre.
6. **Ranger ses clés secrètes** (celles de Stripe, voir plus bas) dans son projet : réglages du projet, « Variables and Secrets », type **Secret**. Une fois enregistrée, la clé n'est plus lisible par personne, même par toi.
7. **Le nom de domaine** : le jour de la bascule seulement, on ajoute le domaine du client dans son projet et on change un réglage chez celui qui vend le domaine (OVH ou autre).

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
5. **T'inviter** : réglages, « Team », ajouter ton e-mail professionnel. Lui donner un rôle qui permet de créer des clés et des points de contact avec le site, sans pouvoir toucher aux virements. *Le nom exact du rôle est à vérifier le jour même : [liste officielle des rôles](https://docs.stripe.com/get-started/account/teams/roles).*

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

- **Les e-mails de confirmation.** Stripe envoie tout seul un reçu de paiement, mais pas le billet ni la confirmation de réservation. Il faut un service d'envoi d'e-mails, une clé de plus à ranger en « Secret », et des réglages sur le nom de domaine pour que les messages n'arrivent pas dans les indésirables. *Service et prix à choisir ; compte chez toi, comme Cloudflare.*
- **La connexion du gérant à sa page.** Pas de mot de passe fait maison. Piste : « Cloudflare Access », qui envoie un code par e-mail au gérant. *Gratuit pour une petite équipe d'après ce qu'on sait, à vérifier.*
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

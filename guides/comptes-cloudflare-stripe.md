# Les comptes d'un client : Cloudflare et Stripe

Guide Saitora, écrit le 5 décembre 2026. À suivre pour **chaque client dont le site doit enregistrer quelque chose ou encaisser** (réservations, boutique, paiement en ligne). Un site vitrine simple n'en a pas besoin.

Il sert à nous deux : à toi pour savoir quoi demander au client et où cliquer, à Claude pour savoir ce qu'il a le droit de faire et ce qu'il ne doit jamais voir.

> **Ce guide n'a pas encore servi en vrai.** Le premier client à passer par là est La Grotte Napoléon. Les écrans de Cloudflare et de Stripe changent souvent : si un bouton n'a plus le même nom, on corrige ce guide le jour même. Les passages marqués « à vérifier » sont ceux dont je ne suis pas sûr.

## La règle de base : les comptes sont au client

- **Le client crée les deux comptes à son nom, avec son e-mail.** Pas toi, pas Saitora.
- **Toi, tu es invité dessus** comme membre. Tu n'as jamais son mot de passe.
- **L'argent va directement de ses clients à sa banque.** Saitora ne touche jamais l'argent.
- **Si le client arrête avec Saitora**, il te retire l'accès et garde tout : son site, ses réservations, son argent.

Pourquoi : c'est sa société qui encaisse, c'est donc elle que Stripe doit contrôler (identité, SIRET, compte bancaire). Et si tout était sur un seul compte à toi, un problème chez un client pourrait bloquer tous les autres.

## Le guide à remettre au client

`guides/vos-comptes.pdf` (6 pages A4, à imprimer ou à envoyer) explique tout ça au client avec ses mots : pourquoi deux comptes, quoi préparer, les étapes de chaque compte, les bons réflexes, et une fiche à remplir. Avant de le donner, écris à la main sur la couverture le nom du client et la date, et page 4 et 5 l'adresse à inviter et le rôle Stripe. Sa source est `guides/vos-comptes.html` ; après une modification, refaire le PDF avec `node outils/guide-pdf.js`. **Si ce guide-ci change (une étape, un tarif), corriger aussi celui du client.**

## Ce que tu demandes au client au départ

1. Une adresse e-mail qu'il lit vraiment (les deux services y envoient leurs alertes).
2. Pour Stripe : sa pièce d'identité, son SIRET, l'adresse de la société, un RIB.
3. Vingt minutes avec lui, de préférence en visio ou à côté de lui, pour créer les deux comptes.
4. Son accord pour être invité sur les deux comptes.

## Partie 1 : Cloudflare (l'hébergement et la mémoire du site)

**À quoi ça sert :** Cloudflare héberge le site et lui donne une petite base de données (pour garder les réservations) et un petit programme qui tourne côté serveur (pour parler à Stripe, envoyer les confirmations). GitHub Pages, où sont nos sites aujourd'hui, ne sait pas faire ça et interdit les sites surtout commerciaux.

**Ce que ça coûte :** rien à cette taille. L'offre gratuite accepte 100 000 visites de programme par jour. La base de données gratuite a aussi une limite par jour ; depuis le 1er septembre 2026, si on la dépasse, la base refuse de répondre jusqu'au lendemain. Un restaurant ou un artisan en est très loin. *À vérifier avant chaque nouveau client : [tarifs Workers](https://developers.cloudflare.com/workers/platform/pricing/), [tarifs D1](https://developers.cloudflare.com/d1/platform/pricing/).*

### Étapes, avec le client

1. **Créer le compte** sur https://dash.cloudflare.com/sign-up avec l'e-mail du client. Offre gratuite, pas de carte bancaire à donner.
2. **Vérifier l'e-mail** (lien reçu par e-mail). Sans ça, il ne pourra inviter personne.
3. **Activer la double vérification** (code par application sur le téléphone) dans son profil. C'est ce compte qui protège son site.
4. **T'inviter** : dans le tableau de bord, « Manage Account » puis « Members », bouton « Invite ». Il met ton e-mail professionnel (pas ton e-mail personnel) et choisit le rôle **Administrator**. Ce rôle donne accès à tout sauf à la facturation et à la gestion des membres : c'est ce qu'il nous faut. [Page officielle](https://developers.cloudflare.com/fundamentals/manage-members/manage/)
5. Tu acceptes l'invitation depuis ton propre compte Cloudflare (gratuit lui aussi, à créer une seule fois).

### Étapes, toi tout seul ensuite

6. **Brancher le site** : dans le compte du client, « Workers & Pages », créer un projet à partir du dépôt GitHub, et indiquer le dossier du client (`clients/<nom>`). Cloudflare oriente aujourd'hui les nouveaux projets vers « Workers » plutôt que « Pages » : prendre ce qu'il propose, puis relier la base de données au projet. À chaque fois que Claude publie, Cloudflare met le site à jour tout seul. *À vérifier sur la Grotte : c'est la première fois qu'on le fait, et le dépôt doit sans doute devenir privé ou être séparé par client avant (voir `ETAT.md`, « passer en hébergement pro »).*
7. **Ranger les clés secrètes** (celle de Stripe, voir plus bas) dans le projet Cloudflare : réglages du projet, « Variables and Secrets », type **Secret**. Une fois enregistrée, la clé n'est plus lisible par personne, même par toi.
8. **Le nom de domaine** : le jour de la bascule seulement, on ajoute le domaine du client dans le projet et on change un réglage chez celui qui vend le domaine (OVH ou autre). Le domaine reste au nom du client.

## Partie 2 : Stripe (le paiement)

**À quoi ça sert :** encaisser par carte sur le site. Le client paie, l'argent arrive sur le compte Stripe du commerçant, puis sur son compte en banque quelques jours après.

**Ce que ça coûte :** pas d'abonnement. Une commission sur chaque paiement, autour de **1,5 % + 0,25 €** pour une carte européenne classique, plus pour les cartes professionnelles et hors Europe. Ces chiffres viennent de sites tiers et ne sont pas tous d'accord : *à vérifier sur la [page officielle](https://stripe.com/fr/pricing) avant de l'annoncer au client.*

**Si le client a déjà un compte Stripe** (c'est le cas de la Grotte Napoléon, dont le compte est branché sur son ancien site) : on n'en crée pas un deuxième. On saute les étapes 1 et 2, il t'invite sur son compte, et on crée une **nouvelle** clé limitée et un **nouveau** point de contact pour le nouveau site. On ne touche pas à ce que l'ancien site utilise tant qu'il tourne encore.

### Étapes, avec le client

1. **Créer le compte** sur https://dashboard.stripe.com/register avec son e-mail.
2. **Activer le compte** : Stripe demande qui il est (identité, date de naissance), sa société (SIRET, adresse, activité) et son RIB. **Lui seul peut remplir ça.** Tant que ce n'est pas fait, on peut tester mais pas encaisser pour de vrai.
3. **Activer la double vérification.**
4. **Régler ce que voient ses clients** : nom affiché sur le relevé bancaire, e-mail et téléphone du commerce, logo et couleur.
5. **T'inviter** : réglages, « Team », ajouter ton e-mail professionnel. Lui donner un rôle qui permet de créer des clés et des points de contact avec le site, sans pouvoir toucher aux virements. *Le nom exact du rôle est à vérifier le jour même : [liste officielle des rôles](https://docs.stripe.com/get-started/account/teams/roles).*

### Étapes, toi tout seul ensuite

6. **Travailler d'abord en mode test.** Stripe a un espace d'essai avec de fausses cartes : on y fait tous les essais, sans vrai argent. On ne passe en réel qu'une fois tout vérifié.
7. **Créer une clé limitée**, pas la clé complète : dans « Developers », « API keys », créer une « restricted key » qui ne peut faire que ce dont le site a besoin (créer un paiement, le lire). Stripe lui-même le conseille. [Page officielle](https://docs.stripe.com/keys/restricted-api-keys)
8. **Coller cette clé dans Cloudflare** (partie 1, étape 7). Nulle part ailleurs.
9. **Créer le point de contact** (« webhook ») : c'est par là que Stripe prévient le site qu'un paiement a réussi. Stripe donne un deuxième secret, à ranger lui aussi dans Cloudflare.
10. **Faire un vrai paiement d'essai** d'un petit montant avec le client, puis le rembourser, avant d'annoncer que ça marche.

## Partie 3 : ce qu'il faut aussi prévoir

Ces trois points ne sont pas encore tranchés : on les fixera sur le premier vrai cas, puis on complétera ce guide.

- **Les e-mails de confirmation.** Stripe envoie tout seul un reçu de paiement, mais pas le billet ni la confirmation de réservation. Il faut un service d'envoi d'e-mails : un compte de plus au nom du client, une clé de plus à ranger en « Secret » dans Cloudflare, et des réglages sur le nom de domaine pour que les messages n'arrivent pas dans les indésirables. *Service et prix à choisir.*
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
| Créer les comptes, donner son identité et son RIB | | | oui |
| Inviter les membres | | | oui |
| Brancher le dépôt sur Cloudflare | | oui | |
| Créer les clés Stripe et les coller dans Cloudflare | | oui | |
| Voir une clé ou un mot de passe | **jamais** | le temps de la coller | |

- **Aucune clé dans le dépôt, ni dans la conversation avec Claude.** Si Claude a besoin de savoir qu'une clé est en place, tu lui dis « c'est fait », tu ne la colles pas.
- Claude peut te guider écran par écran pendant que tu cliques, et tester le site une fois les clés en place.
- **Une clé collée par erreur dans une conversation ou un fichier est à considérer comme perdue** : on la supprime dans Stripe et on en crée une autre.

## Avant de mettre en vrai : la liste

- [ ] Les deux comptes sont au nom du client, e-mails vérifiés, double vérification activée.
- [ ] Tu es invité sur les deux, avec ton e-mail professionnel.
- [ ] Le compte Stripe est activé (identité et RIB validés).
- [ ] Les clés sont dans Cloudflare en « Secret », et nulle part ailleurs.
- [ ] Une réservation et un paiement d'essai ont réussi en mode test.
- [ ] Un vrai petit paiement a réussi, puis a été remboursé.
- [ ] Le client a reçu l'e-mail de confirmation et sait où voir ses réservations et son argent.
- [ ] Les conditions de vente et les mentions légales du site disent qui encaisse.
- [ ] Si le client avait un ancien système : ses réservations déjà prises sont reprises, et tout ce qu'il faisait est remplacé (boutique comprise).
- [ ] L'ancien système (WordPress ou autre) reste en place jusqu'à ce point, et n'est coupé qu'après.

## Si le client part

Il te retire des membres dans Cloudflare et dans Stripe, et supprime la clé qu'on avait créée. Son site, sa base et son argent restent chez lui. De ton côté, tu notes la date dans ses notes (`clients/<nom>/NOTES.md`).

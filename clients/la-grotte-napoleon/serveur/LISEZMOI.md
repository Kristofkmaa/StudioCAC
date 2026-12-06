# La Grotte Napoléon : le serveur de réservation

But : remplacer à terme WordPress / WooCommerce Bookings par un système à nous, sur Cloudflare (un Worker + une base D1).
Le programme est en ligne avec le site (`../wrangler.jsonc`), mais seule la page Réserver en **mode essai** (`reserver.html?essai`) et la page du gérant s'en servent ; la réservation normale part toujours vers l'ancien site.

| Fichier | Rôle |
| --- | --- |
| `schema.sql` | les tables de la base (séances, réservations) |
| `migration-2-stripe.sql` | les colonnes du paiement, à passer une fois sur une base créée avant le 6 décembre 2026 |
| `worker.js` | l'API sous `/api/*` (la liste des adresses est en tête du fichier) |
| `wrangler.essai.jsonc` | réglages de l'essai local, **ne sert jamais à déployer** |
| `wrangler.essai-site.jsonc` | pareil, avec les pages du site (pour essayer la page Réserver et celle du gérant) |
| `essai.mjs` | le script qui essaie toute l'API |
| `faux-stripe.mjs` | un faux Stripe pour les essais en local (API et page de paiement minimale) |

Ce dossier n'est jamais publié comme fichier : `outils/publier.py` l'écarte (vérifié le 5 décembre 2026).

## Lancer l'essai local

Depuis ce dossier (`clients/la-grotte-napoleon/serveur/`), avec Node 22 :

```bash
# 1. créer la base d'essai (un fichier dans .wrangler/, sur cet ordinateur)
npx wrangler d1 execute DB --local -c wrangler.essai.jsonc --file schema.sql

# 2. lancer le serveur d'essai (le laisser tourner)
npx wrangler dev --local -c wrangler.essai.jsonc --port 8791

# 3. dans un autre terminal : l'essai
node essai.mjs
```

Pour vérifier aussi que la gestion est fermée quand `ESSAI_LOCAL` n'est pas là, lancer un second serveur puis donner son adresse :

```bash
npx wrangler d1 execute DB --local -c wrangler.essai.jsonc --persist-to /tmp/grotte-ferme --file schema.sql
npx wrangler dev --local -c wrangler.essai.jsonc --port 8792 --inspector-port 9292 --persist-to /tmp/grotte-ferme --var ESSAI_LOCAL:non
URL_FERME=http://localhost:8792 node essai.mjs
```

Pour essayer aussi le paiement, lancer un troisième serveur avec les réglages Stripe **factices** (aucune vraie clé), puis donner son adresse ; le script lance lui-même le faux Stripe sur le port 8812 :

```bash
npx wrangler d1 execute DB --local -c wrangler.essai.jsonc --persist-to /tmp/grotte-paiement --file schema.sql
npx wrangler dev --local -c wrangler.essai.jsonc --port 8793 --inspector-port 9293 --persist-to /tmp/grotte-paiement \
  --var STRIPE_CLE:sk_test_factice --var STRIPE_WEBHOOK:whsec_factice --var STRIPE_API:http://127.0.0.1:8812
URL_PAIEMENT=http://localhost:8793 node essai.mjs            # tout
SEULEMENT=paiement URL_PAIEMENT=http://localhost:8793 node essai.mjs   # la partie Stripe seule
```

Pour voir le parcours dans un navigateur : même serveur mais avec `-c wrangler.essai-site.jsonc`, `node faux-stripe.mjs` dans un autre terminal, puis ouvrir `http://localhost:8793/reserver?essai` (créer d'abord des séances depuis `http://localhost:8793/gerant`).

Le script nettoie ses séances au début et à la fin, on peut le relancer. Pour repartir de zéro : supprimer `.wrangler/`.

## Les règles, en bref

- Une séance a un nombre de places (30) **commun à ses formules**. Places libres = places − personnes des réservations « payee », « bloquee » et « attente » pas encore expirées (15 minutes sans Stripe, 36 avec). Les moins de 7 ans sont gratuits mais comptent une place.
- Réserver ou bloquer se fait en **une seule requête SQL** (`INSERT … SELECT … WHERE il reste assez de places`) : deux demandes en même temps ne peuvent pas prendre la même place.
- Les prix sont dans `TARIFS` en tête de `worker.js` et calculés par le serveur (complète : 48 € adulte, 30 € enfant de 7 à 12 ans ; découverte : 15 € par personne).
- Jours de la semaine pour les séances en série : 1 = lundi … 7 = dimanche. Heures en minutes depuis minuit (720 = 12 h).
- Retirer un blocage ou annuler une réservation garde la ligne (statut « annulee ») ; supprimer une séance n'est possible que s'il ne lui reste aucune réservation active, et efface alors ses anciennes lignes.
- On ne change pas le jour ni l'heure d'une séance : on la ferme et on en crée une autre.
- Accès du gérant : jeton Cloudflare Access vérifié par le Worker (`ACCES_EQUIPE` = nom de l'équipe Zero Trust, `ACCES_AUD` = étiquette « AUD » de l'application Access). Sans ces deux réglages, `/api/gestion/*` répond 503. `ESSAI_LOCAL = "oui"` n'ouvre la gestion que si ces réglages manquent **et** que l'adresse est `localhost`.

## Le paiement Stripe (fait le 6 décembre 2026, essayé contre un faux Stripe seulement)

Page de paiement **chez Stripe** (Stripe Checkout) : le site ne voit jamais un numéro de carte. Le paiement ne s'allume que si le secret `STRIPE_CLE` existe ; sans lui tout reste comme avant (`"paiement": "a-brancher"`).

**Le chemin d'une réservation**

1. `POST /api/reservations` écrit la réservation « attente » (contrôle des places dans la même requête), puis demande à Stripe une session de paiement : montants calculés par le serveur, une ligne pour les adultes, une pour les enfants, les moins de 7 ans rappelés dans la description. La réponse donne `"paiement": "stripe"` et `"url"` : la page y envoie le client.
2. La session Stripe expire au bout de **31 minutes** (Stripe refuse moins de 30 ; une minute de marge parce que Stripe compte à partir de son horloge à lui). Les places sont gardées **36 minutes**, donc toujours plus longtemps que la page de paiement.
3. Stripe prévient le serveur sur `POST /api/stripe/webhook` (signature vérifiée) : « payee », ou « annulee » si la session a expiré. La page de retour (`GET /api/reservations/etat?session=cs_…`) n'attend pas ce message : si la réservation est encore « attente », le serveur va lire la session chez Stripe.
4. Le client qui revient sans payer : la page appelle `POST /api/reservations/abandon`, le serveur ferme la session chez Stripe et rend les places tout de suite. Il faut l'identifiant de la session (impossible à deviner), le numéro de réservation ne suffit pas.
5. Le gérant annule une réservation payée : le serveur rembourse d'abord (`POST /v1/refunds`), et n'annule que si Stripe a accepté.

**Si Stripe refuse ou ne répond pas** à l'étape 1 (12 secondes au plus) : la réservation est annulée aussitôt, les places rendues, la page reçoit une erreur 502 avec un message clair.

**Paiement arrivé après l'annulation ou l'expiration** (le gérant a annulé pendant que le client payait, moyen de paiement lent…) : s'il reste assez de places, la réservation est reprise et marquée « payee », le contrôle et l'écriture se faisant dans la même requête. S'il n'en reste pas assez, **on ne dépasse jamais la salle** : la ligne reste « annulee » avec `alerte = 'payee-sans-place'`, et la page du gérant l'affiche tout en haut (« À rembourser ») avec un bouton « Rembourser ». Le remboursement n'est pas automatique, pour que le gérant puisse d'abord appeler le client.

**Un message reçu deux fois** ne change rien : ce n'est pas une liste d'événements déjà vus qui protège, c'est l'état de la ligne (une réservation dont le paiement est déjà enregistré ne peut plus être confirmée ni reprise, une réservation payée ne peut pas être « expirée »).

### Ce qu'il faut régler (rien de tout cela n'est dans le dépôt)

Dans l'ordre. « doc » : lu dans la documentation Stripe le 6 décembre 2026 ; « à vérifier » : la documentation lue ne tranche pas, à constater dans l'environnement de test.

1. **Base** : passer `migration-2-stripe.sql` sur la vraie base **avant** de ranger `STRIPE_CLE` (commande en tête du fichier). Sans les colonnes et sans la clé, le programme marche comme avant ; avec la clé mais sans les colonnes, le webhook échouerait.
2. **Stripe, dans un environnement de test** (« Sandboxes » dans le sélecteur de compte ; ses clés commencent par `sk_test_` / `rk_test_`, doc). Créer une **clé limitée** (« Developers », « API keys », « Create restricted key », doc) avec seulement :
   - **Checkout Sessions : Écriture** (le programme fait `POST /v1/checkout/sessions`, `GET /v1/checkout/sessions/<id>`, `POST /v1/checkout/sessions/<id>/expire` ; doc : POST = écriture, GET = lecture, l'écriture donne aussi la lecture) ;
   - **Refunds (remboursements) : Écriture** (`POST /v1/refunds`) ;
   - tout le reste sur « None ».
   - *À vérifier* : le nom exact de ces deux lignes dans l'écran de Stripe, et si Stripe demande en plus une autorisation pour les lignes de prix créées à la volée (`price_data` / `product_data` : peut-être « Products » ou « Prices » en écriture) ou pour retrouver le paiement à rembourser (« PaymentIntents » ou « Charges » en lecture). La documentation dit seulement que, s'il manque une autorisation, Stripe répond 403 avec un message qui nomme celle qui manque : il s'affiche dans le journal du Worker (`Stripe a répondu 403 … : <message>`) et dans « View request logs » de la clé. Faire une réservation d'essai et un remboursement d'essai, ajouter ce que Stripe réclame, rien de plus.
3. **Stripe, le point de contact** : onglet « Webhooks » de Workbench, « Create an event destination », « Your account », format **Snapshot** (pas « Thin » : le programme lit l'objet complet dans `data.object`), puis les quatre événements `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, destination « Webhook endpoint », adresse **`https://<adresse du site>/api/stripe/webhook`** (aujourd'hui `https://la-grotte-napoleon.christcaneggiani.workers.dev/api/stripe/webhook`). Stripe montre alors le secret de signature (`whsec_…`, « Reveal secret ») (doc). Chaque environnement (test, puis réel) a son propre point de contact et son propre secret. *À vérifier* : la version d'API à choisir pour « Snapshot » (prendre celle proposée par défaut ; le programme ne lit que `id`, `status`, `payment_status`, `payment_intent`, `amount_total`).
4. **Cloudflare** : projet `la-grotte-napoleon`, « Paramètres », « Variables et secrets », « Ajouter », type **Secret** : `STRIPE_CLE` (la clé limitée) et `STRIPE_WEBHOOK` (le secret `whsec_…`). Ne jamais les coller dans une conversation ni dans un fichier. `STRIPE_API` ne se met **jamais** en ligne (et serait ignoré hors de `localhost`).
5. **Essayer en ligne, en test** : `…/reserver?essai`, payer avec une carte d'essai de Stripe, vérifier le billet « Payé », la ligne « Payée » chez le gérant, « Annuler et rembourser », et dans Stripe (« Webhooks », « Event deliveries ») que les messages sont « Delivered ».
6. **Passer en réel** seulement ensuite : nouvelle clé limitée et nouveau point de contact dans le vrai compte, mêmes autorisations, et remplacer les deux secrets.

### Limites connues

- **Moyens de paiement lents** (virement, prélèvement) : la session se termine « non payée » et le paiement arrive des jours après ; les places ne sont gardées que 36 minutes. Le programme traite alors l'arrivée comme un paiement tardif (places s'il en reste, sinon alerte). Le plus simple est de ne laisser que la carte dans les moyens de paiement du compte Stripe. *À vérifier dans les réglages de Stripe.*
- La page de paiement et l'e-mail de reçu sont ceux de Stripe. **Aucun e-mail de confirmation n'est encore envoyé par le site.**
- La version de l'API Stripe n'est pas fixée par le programme : c'est celle du compte.
- Le retour du paiement mène à `/reserver?essai&…` tant que le mode essai est le seul à utiliser ce programme : constante `RETOUR_ESSAI` en tête de `worker.js`, à vider le jour où la page normale y passe.

## Ce qui reste à faire

1. **Stripe en vrai** : tout ce qui précède n'a tourné que contre `faux-stripe.mjs`. Reste à le régler et à l'essayer dans un environnement de test Stripe, puis en réel (liste ci-dessus).
2. **E-mails** : confirmation au client (dans sa langue) et avis au gérant.
3. **Brancher la page normale** : aujourd'hui seul `reserver.html?essai` utilise ce programme ; sans `?essai`, la page envoie toujours vers l'ancien site WordPress.
4. **Reprise des réservations WordPress** déjà prises (les entrer comme séances + blocages ou réservations « payee »), et le calendrier des séances de la saison.
5. **Contre les abus** : rien ne limite encore le nombre de paniers « attente » qu'un robot peut créer (il pourrait remplir une séance 15 minutes, 36 avec Stripe, et ouvrir autant de sessions Stripe). Prévoir Turnstile ou une règle de limitation de Cloudflare sur `POST /api/reservations`.
6. **Ménage** : les paniers expirés restent dans la base (ils ne comptent plus). Prévoir un nettoyage de temps en temps (tâche planifiée).
7. Retirer l'aide d'essai `POST /api/gestion/essai/expirer/<id>` si on préfère qu'elle n'existe pas du tout en ligne (elle ne répond que si `ESSAI_LOCAL` vaut « oui » sur `localhost`).

## À vérifier

- **Cloudflare Access** : l'en-tête `Cf-Access-Jwt-Assertion`, l'adresse des clés (`https://<équipe>.cloudflareaccess.com/cdn-cgi/access/certs`), le contrôle de l'émetteur et de `aud` viennent de la documentation Cloudflare lue le 5 décembre 2026 (page « Validate JWTs »). La vérification a été essayée avec des clés fabriquées, **jamais avec un vrai jeton Access** : à refaire une fois l'application créée. La même page parle d'un moyen plus simple (`ctx.access`), avec des limites quand le Worker sert aussi des fichiers : à regarder au moment de brancher.
- **Access et l'adresse `…workers.dev`** : Access protège une adresse précise. Le Worker refuse de toute façon sans bon jeton, mais il faut que le gérant passe par l'adresse protégée.
- **Gratuité d'Access** pour une petite équipe, et limites des formules gratuites (Workers, D1) : à revérifier avant de commencer.
- **Stripe** : vérifié dans la documentation (6 décembre 2026) : `expires_at` va de 30 minutes à 24 heures après la création ; signature du webhook (HMAC-SHA256 de « t.corps », tolérance de 5 minutes, entrées `v0` et inconnues ignorées) ; forme de `price_data` ; `{CHECKOUT_SESSION_ID}` dans `success_url` ; clé d'idempotence. **Jamais essayé contre le vrai Stripe** (cette machine ne peut pas le joindre et n'a aucune clé) : le faux Stripe ne prouve que ce que j'ai compris de la documentation. Restent à constater en test : les autorisations exactes de la clé limitée, que 31 minutes est bien accepté, la forme réelle des messages webhook.
- **Simultanéité** : essayée en local (douze demandes en même temps). La D1 locale traite les requêtes une par une ; la vraie D1 aussi (une seule base qui écrit), mais ce n'est pas essayé en ligne.
- **Heure d'été / d'hiver** : « séance passée » se calcule à l'heure de Paris (`Europe/Paris`) ; essayé seulement à la date du jour.

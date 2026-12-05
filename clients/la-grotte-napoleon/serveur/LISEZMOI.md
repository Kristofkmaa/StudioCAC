# La Grotte Napoléon : le serveur de réservation (premier socle)

But : remplacer à terme WordPress / WooCommerce Bookings par un système à nous, sur Cloudflare (un Worker + une base D1).
**Pour l'instant, tout tourne en local seulement. Rien n'est déployé, le site en ligne n'utilise pas encore ce dossier.**

| Fichier | Rôle |
| --- | --- |
| `schema.sql` | les tables de la base (séances, réservations) |
| `worker.js` | l'API sous `/api/*` (la liste des adresses est en tête du fichier) |
| `wrangler.essai.jsonc` | réglages de l'essai local, **ne sert jamais à déployer** |
| `essai.mjs` | le script qui essaie toute l'API |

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

Le script nettoie ses séances au début et à la fin, on peut le relancer. Pour repartir de zéro : supprimer `.wrangler/`.

## Les règles, en bref

- Une séance a un nombre de places (30) **commun à ses formules**. Places libres = places − personnes des réservations « payee », « bloquee » et « attente » pas encore expirées (15 minutes). Les moins de 7 ans sont gratuits mais comptent une place.
- Réserver ou bloquer se fait en **une seule requête SQL** (`INSERT … SELECT … WHERE il reste assez de places`) : deux demandes en même temps ne peuvent pas prendre la même place.
- Les prix sont dans `TARIFS` en tête de `worker.js` et calculés par le serveur (complète : 48 € adulte, 30 € enfant de 7 à 12 ans ; découverte : 15 € par personne).
- Jours de la semaine pour les séances en série : 1 = lundi … 7 = dimanche. Heures en minutes depuis minuit (720 = 12 h).
- Retirer un blocage ou annuler une réservation garde la ligne (statut « annulee ») ; supprimer une séance n'est possible que s'il ne lui reste aucune réservation active, et efface alors ses anciennes lignes.
- On ne change pas le jour ni l'heure d'une séance : on la ferme et on en crée une autre.
- Accès du gérant : jeton Cloudflare Access vérifié par le Worker (`ACCES_EQUIPE` = nom de l'équipe Zero Trust, `ACCES_AUD` = étiquette « AUD » de l'application Access). Sans ces deux réglages, `/api/gestion/*` répond 503. `ESSAI_LOCAL = "oui"` n'ouvre la gestion que si ces réglages manquent **et** que l'adresse est `localhost`.

## Ce qui reste à faire

1. **Stripe** : session Checkout à la création de la réservation, webhook qui passe « attente » → « payee », remboursement à l'annulation. L'endroit est marqué dans `worker.js` (« ICI VIENDRA STRIPE CHECKOUT »). Compte Stripe du client, clés dans les secrets Cloudflare (voir `guides/comptes-cloudflare-stripe.md`).
2. **E-mails** : confirmation au client (dans sa langue) et avis au gérant.
3. **Brancher les pages** : `reserver.html` (lire `/api/seances`, envoyer `/api/reservations`) et `gestion.html` / `gestion.js` (les adresses `/api/gestion/*`), à la place des appels à WordPress.
4. **Reprise des réservations WordPress** déjà prises (les entrer comme séances + blocages ou réservations « payee »), et le calendrier des séances de la saison.
5. **Base D1 réelle** : la créer dans le compte Cloudflare de Saitora, y appliquer `schema.sql`, puis compléter `../wrangler.jsonc` comme ses commentaires le disent (`main`, `ASSETS`, `run_worker_first`, `d1_databases`).
6. **Cloudflare Access** : créer l'application (adresse du site, chemins `/gestion.html` et `/api/gestion/*`, connexion par code reçu par e-mail), puis ranger `ACCES_EQUIPE` et `ACCES_AUD` dans les variables du projet.
7. **Contre les abus** : rien ne limite encore le nombre de paniers « attente » qu'un robot peut créer (il pourrait remplir une séance 15 minutes). Prévoir Turnstile ou une règle de limitation de Cloudflare sur `POST /api/reservations`.
8. **Ménage** : les paniers expirés restent dans la base (ils ne comptent plus). Prévoir un nettoyage de temps en temps (tâche planifiée).
9. Retirer l'aide d'essai `POST /api/gestion/essai/expirer/<id>` si on préfère qu'elle n'existe pas du tout en ligne (elle ne répond que si `ESSAI_LOCAL` vaut « oui » sur `localhost`).

## À vérifier

- **Cloudflare Access** : l'en-tête `Cf-Access-Jwt-Assertion`, l'adresse des clés (`https://<équipe>.cloudflareaccess.com/cdn-cgi/access/certs`), le contrôle de l'émetteur et de `aud` viennent de la documentation Cloudflare lue le 5 décembre 2026 (page « Validate JWTs »). La vérification a été essayée avec des clés fabriquées, **jamais avec un vrai jeton Access** : à refaire une fois l'application créée. La même page parle d'un moyen plus simple (`ctx.access`), avec des limites quand le Worker sert aussi des fichiers : à regarder au moment de brancher.
- **Access et l'adresse `…workers.dev`** : Access protège une adresse précise. Le Worker refuse de toute façon sans bon jeton, mais il faut que le gérant passe par l'adresse protégée.
- **Gratuité d'Access** pour une petite équipe, et limites des formules gratuites (Workers, D1) : à revérifier avant de commencer.
- **Stripe et les 15 minutes** : de mémoire, une session Checkout ne peut pas expirer avant 30 minutes. À vérifier ; si c'est vrai, garder les places 30 minutes ou revérifier les places à l'arrivée du paiement (et rembourser s'il n'y en a plus).
- **Simultanéité** : essayée en local (douze demandes en même temps). La D1 locale traite les requêtes une par une ; la vraie D1 aussi (une seule base qui écrit), mais ce n'est pas essayé en ligne.
- **Heure d'été / d'hiver** : « séance passée » se calcule à l'heure de Paris (`Europe/Paris`) ; essayé seulement à la date du jour.

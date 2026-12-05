# StudioCAC

**Au début de chaque session, lire `ETAT.md`** : où en est le projet, les décisions prises, ce qui est en attente et les pièges de l'environnement. Le mettre à jour quand quelque chose d'important change.

Site statique : `accueil.html` (l'accueil, avec l'écran d'entrée posé par-dessus quand on arrive à la racine) + pages `demo-*.html` (vitrines de démo). `index.html` est la copie de `accueil.html` : ne pas le modifier à la main, lancer `python3 outils/entree.py` après chaque modification de `accueil.html`.

## Règle de travail

Après chaque modification, sans attendre de confirmation :
1. `git add -A` puis commit avec un message clair en français.
2. `git push -u origin <branche courante>`.

## Nouveau site (client ou démo) : chacun son style

**Toujours suivre le skill `nouveau-site` (`.claude/skills/nouveau-site/SKILL.md`)** : il enchaîne la charte, le tirage, les skills de design (design-taste-frontend, mobile-native, animate…), les règles apprises, la vérification (`node outils/verifier.js <page> --captures <dossier>`) et l'enregistrement. En résumé :

Avant de construire un site, tirer sa composition pour qu'il ne ressemble pas aux autres :
1. `python3 outils/tirage.py <nom>` (ajouter `--exclure famille=option` pour un choix impossible, par exemple `preuves=citations` sans vrais avis ; `--comme <site>` et `--garder ouverture,rythme` seulement si l'utilisateur demande une ressemblance).
2. Suivre la fiche écrite dans `clients/<nom>/style.md` ; les couleurs, polices et logo viennent de la charte du client. Le code de chaque option est dans `outils/styles/recettes.md`.
3. Une fois le site fait : `python3 outils/tirage.py <nom> --enregistrer` (registre : `outils/styles/registre.json`, catalogue : `outils/styles/catalogue.json`).

Les thèmes (genres) sont dans `commun/themes.json`, la seule base : le devis les montre au client avec un aperçu (`commun/themes.js`), `outils/themes.html` les présente, et le tirage y prend le genre. Nouveau thème : une entrée dans `commun/themes.json` et son dessin dans `commun/themes.js`.
Sites clients : `clients/<nom>/index.html`, non indexés (`noindex`, `robots.txt`).

## Une session par commande

Décidé le 5 décembre 2026. Chaque commande (un site client, avec son application s'il en faut une) se fait dans **sa propre session**. Une **session maître** reçoit la demande de l'utilisateur et la place dans la bonne session.

- **Session maître** : elle ne construit pas les sites clients. Pour une nouvelle commande, elle crée une session (`create_session`, titre « Commande : <nom> », sur ce dépôt, à partir de la branche de travail) et lui passe la demande complète de l'utilisateur, mot pour mot, avec les liens et fichiers reçus. Pour une commande déjà ouverte, elle transmet le message à sa session (`send_message`). Elle tient la liste « Commandes en cours » dans `ETAT.md` (nom, session, branche, état) et donne à l'utilisateur le lien de la session. Elle garde pour elle le site Saitora lui-même (accueil, tarifs, devis, outils).
- **Session de commande** : elle suit le skill `nouveau-site`, travaille seulement dans `clients/<nom>/` (l'application éventuelle dans `clients/<nom>/app/`), écrit ses notes dans `clients/<nom>/NOTES.md` et **ne touche pas** à `ETAT.md`, à `accueil.html` ni aux fichiers de `commun/` (ils appartiennent à la session maître : deux sessions qui les modifient en même temps se marchent dessus). Elle publie comme d'habitude, donne ses liens, et prévient la session maître quand un état important change.
- Si l'utilisateur écrit directement dans une session de commande, elle répond et travaille normalement.

## Site qui enregistre ou encaisse : les comptes du client

Dès qu'un site doit garder des données (réservations) ou encaisser (Stripe), suivre `guides/comptes-cloudflare-stripe.md` : **Cloudflare est chez Saitora** (un seul compte pour tous les clients, un projet et une base par client), **Stripe est toujours au nom du client**, qui y invite l'utilisateur ; aucune clé ne passe par le dépôt ni par la conversation. Le guide à remettre au client est `guides/vos-comptes.pdf`. Corriger le guide dès qu'un écran ou un tarif a changé.

## Le labo

`labo/` : zone d'essais de design libre (GSAP, Three.js, shaders, React si besoin), hors sites clients. Un essai par dossier numéroté, listé dans `labo/index.html` ; règles dans `labo/LISEZMOI.md`.

## Rien ne défile sur le côté

Sur tous les sites, tout tient dans la largeur de l'écran : pas de bandeau de cartes qui défile, pas de tableau plus large que l'écran. Sur téléphone, un tableau devient une fiche par ligne, une liste longue devient une grille avec des filtres, un calendrier devient des boutons de mois.

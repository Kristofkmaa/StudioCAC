-- La Grotte Napoléon : les tables de la base D1 (SQLite).
-- Une seule salle de 30 places : les places d'une séance sont COMMUNES à ses formules.
-- Les horodatages (expire, cree) sont en secondes depuis 1970 (UTC).
-- Une base créée avant le 6 décembre 2026 n'a pas les colonnes du paiement : lui passer migration-2-stripe.sql.

CREATE TABLE IF NOT EXISTS seances (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  jour      TEXT    NOT NULL CHECK (jour GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),  -- AAAA-MM-JJ
  heure     INTEGER NOT NULL CHECK (heure BETWEEN 0 AND 1439),   -- minutes depuis minuit (720 = 12 h)
  formules  TEXT    NOT NULL CHECK (formules IN ('complete', 'decouverte', 'complete,decouverte')),
  genre     TEXT    NOT NULL DEFAULT 'normale',                  -- normale, soir, groupe, privatisation…
  places    INTEGER NOT NULL DEFAULT 30 CHECK (places BETWEEN 0 AND 200),
  ouverte   INTEGER NOT NULL DEFAULT 1 CHECK (ouverte IN (0, 1)),
  UNIQUE (jour, heure)
);

CREATE TABLE IF NOT EXISTS reservations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  seance_id      INTEGER NOT NULL REFERENCES seances (id),
  origine        TEXT    NOT NULL CHECK (origine IN
                   ('site', 'getyourguide', 'booking', 'viator', 'tripadvisor',
                    'telephone', 'sur-place', 'groupe', 'autre')),
  formule        TEXT    CHECK (formule IS NULL OR formule IN ('complete', 'decouverte')),  -- vide pour un blocage
  adultes        INTEGER NOT NULL DEFAULT 0 CHECK (adultes >= 0),
  enfants        INTEGER NOT NULL DEFAULT 0 CHECK (enfants >= 0),   -- 7 à 12 ans
  petits         INTEGER NOT NULL DEFAULT 0 CHECK (petits >= 0),    -- moins de 7 ans : gratuits, mais une place chacun
  -- attente = panier en cours de paiement ; payee ; bloquee = saisie par le gérant ; annulee
  statut         TEXT    NOT NULL CHECK (statut IN ('attente', 'payee', 'bloquee', 'annulee')),
  expire         INTEGER,            -- pour « attente » : après cette heure, les places sont rendues (15 minutes ; 36 avec Stripe)
  nom            TEXT,
  email          TEXT,
  telephone      TEXT,
  langue         TEXT,
  montant        INTEGER NOT NULL DEFAULT 0 CHECK (montant >= 0),   -- en centimes
  reference      TEXT,               -- note du gérant ou numéro de la réservation externe
  stripe_session TEXT,               -- la session de paiement Stripe Checkout (cs_…)
  cree           INTEGER NOT NULL,
  -- Le paiement Stripe (ajouté le 6 décembre 2026 ; sur une base déjà créée : migration-2-stripe.sql)
  stripe_paiement TEXT,              -- l'identifiant du paiement chez Stripe (pi_…), qui sert à rembourser
  paye           INTEGER,            -- ce que Stripe a réellement encaissé, en centimes
  rembourse      INTEGER,            -- ce qui a été remboursé, en centimes (vide : rien)
  alerte         TEXT,               -- 'payee-sans-place' : payée après annulation ou expiration et plus assez de places, à rembourser
  CHECK (adultes + enfants + petits >= 1)
);

-- Le calcul des places libres d'une séance lit toutes ses réservations.
CREATE INDEX IF NOT EXISTS reservations_seance ON reservations (seance_id, statut);
-- Retrouver une réservation quand Stripe confirme le paiement.
CREATE UNIQUE INDEX IF NOT EXISTS reservations_stripe ON reservations (stripe_session) WHERE stripe_session IS NOT NULL;
-- Ménage des paniers abandonnés.
CREATE INDEX IF NOT EXISTS reservations_expire ON reservations (expire) WHERE statut = 'attente';

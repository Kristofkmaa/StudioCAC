-- La Grotte Napoléon : migration n° 2, les colonnes du paiement Stripe (6 décembre 2026).
-- À passer UNE SEULE FOIS sur une base créée avec l'ancien schema.sql (une seconde fois, SQLite refuse : « duplicate column name »,
-- sans rien abîmer). Une base créée avec le schema.sql d'aujourd'hui les a déjà : ne rien passer.
-- Ces colonnes sont vides pour les lignes déjà là, et le programme d'avant continue de marcher avec elles.
--
-- Sur la vraie base (depuis clients/la-grotte-napoleon/, là où est wrangler.jsonc), AVANT de ranger STRIPE_CLE dans Cloudflare :
--   npx wrangler d1 execute la-grotte-napoleon --remote --file serveur/migration-2-stripe.sql
--
ALTER TABLE reservations ADD COLUMN stripe_paiement TEXT;   -- l'identifiant du paiement chez Stripe (pi_…), qui sert à rembourser
ALTER TABLE reservations ADD COLUMN paye INTEGER;           -- ce que Stripe a réellement encaissé, en centimes
ALTER TABLE reservations ADD COLUMN rembourse INTEGER;      -- ce qui a été remboursé, en centimes
ALTER TABLE reservations ADD COLUMN alerte TEXT;            -- 'payee-sans-place' : payée sans place, à rembourser

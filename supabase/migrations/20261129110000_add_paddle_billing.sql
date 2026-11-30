-- ==========================================
-- PADDLE (MERCHANT OF RECORD) EN PARALLELE DE STRIPE
-- Toutes les nouvelles ventes passent par Paddle, qui est le revendeur légal et gère la TVA de
-- chaque pays. Les abonnements Stripe existants continuent d'être facturés et pilotés par Stripe
-- (webhook /api/stripe/webhook) jusqu'à leur résiliation : les colonnes stripe_* sont conservées.
-- ==========================================

ALTER TABLE users
    ADD COLUMN paddle_customer_id TEXT UNIQUE,
    ADD COLUMN paddle_subscription_id TEXT;

-- Price ID Paddle (pri_...) de chaque offre. Tant qu'il est vide, l'offre n'est pas proposée.
-- stripe_price_id est conservé pour l'historique mais n'est plus utilisé pour vendre.
ALTER TABLE offer_settings
    ADD COLUMN paddle_price_id TEXT
        CONSTRAINT offer_settings_paddle_price_id_format CHECK (paddle_price_id IS NULL OR paddle_price_id ~ '^pri_');

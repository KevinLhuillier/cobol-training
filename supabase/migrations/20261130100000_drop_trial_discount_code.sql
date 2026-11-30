-- ==========================================
-- SUPPRESSION DU COUPON DE RELANCE FIN D'ESSAI
-- Le mail de fin de trial ne propose plus de code -20 % (cron expire-trials) : les colonnes
-- ajoutées par 20260916110000_add_trial_discount_code.sql ne sont plus lues ni écrites.
--
-- ATTENTION : supprime définitivement les codes déjà émis et leur date d'expiration.
-- ==========================================
ALTER TABLE users
    DROP COLUMN IF EXISTS trial_discount_code,
    DROP COLUMN IF EXISTS trial_discount_expires_at;

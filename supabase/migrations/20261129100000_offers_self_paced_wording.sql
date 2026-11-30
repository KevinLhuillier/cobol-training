-- ==========================================
-- OFFRES : PASSAGE A UNE FORMATION EN AUTONOMIE (Stripe Managed Payments)
-- Managed Payments n'accepte que des produits numériques "entièrement automatisés" : la correction
-- personnalisée des exercices n'est plus vendue, et le support est présenté comme une aide sur le
-- contenu du cours, pas comme un accompagnement individuel.
-- Les textes restent éditables depuis /dashboard/admin/offer : on ne fait que retirer/reformuler les
-- lignes concernées, sans écraser les autres modifications faites par l'admin.
-- ==========================================

UPDATE offer_settings
SET features = ARRAY(
    SELECT CASE
               WHEN f ~* '(teams|chat with the instructor|with the instructor)'
                   THEN 'Support for questions about the course content'
               ELSE f
           END
    FROM unnest(features) WITH ORDINALITY AS u(f, i)
    WHERE f !~* 'feedback'
    ORDER BY i
)
WHERE EXISTS (
    SELECT 1 FROM unnest(features) AS f
    WHERE f ~* '(feedback|teams|chat with the instructor|with the instructor)'
);

-- Titre par défaut de l'offre préférentielle : seulement s'il n'a pas été personnalisé.
UPDATE offer_settings
SET title = 'Mainframe Access'
WHERE kind = 'LIFETIME_ADDON' AND title = 'Mainframe + Feedback';

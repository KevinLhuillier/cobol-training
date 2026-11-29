-- ==========================================
-- SUPPRESSION DE LA SOUMISSION / CORRECTION D'EXERCICES
-- La formation est désormais en autonomie : plus de correction personnalisée. Les leçons de type
-- EXERCISE restent (énoncé + bloc Solution replié, consultable à tout moment) et se valident
-- comme les autres leçons via "Mark as complete" (lesson_progress.is_completed).
--
-- ATTENTION : supprime définitivement les réponses soumises par les étudiants et les retours
-- de correction (colonnes exercise_answer, exercise_status, review_feedback).
-- La progression (is_completed) et les badges ne sont pas touchés.
-- ==========================================

-- Garde-fou qui bloquait les soumissions des comptes sans droit au feedback.
DROP TRIGGER IF EXISTS enforce_feedback_access ON lesson_progress;
DROP FUNCTION IF EXISTS public.enforce_feedback_access();
DROP FUNCTION IF EXISTS public.feedback_access_revoked();

ALTER TABLE lesson_progress
    DROP COLUMN IF EXISTS exercise_answer,
    DROP COLUMN IF EXISTS exercise_status,
    DROP COLUMN IF EXISTS review_feedback;

DROP TYPE IF EXISTS exercise_status;

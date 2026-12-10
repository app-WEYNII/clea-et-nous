-- =====================================================================
-- Clea & Nous — V2, bloc B : croissance. APPLIQUÉE le 10 déc. 2026 (migration « bloc_b_croissance »),
-- après un essai à blanc conforme (25/25, supabase/essais/bloc_b_essai_a_blanc.sql) et accord.
-- Contenu repris dans schema.sql ; tests 77 à 87 de verif_rls.sql.
-- Strictement additive : une contrainte CHECK nouvelle. Aucun DROP d'existant, aucune
-- policy ni trigger modifié : la règle générale du trigger events_before_write donne déjà
-- « la garde saisit les pesées et ne modifie que les siennes » (sur la saisie d'un autre,
-- un membre non parent ne change que data.commentaire).
-- Vérifié avant : aucune saisie « croissance » en base (le CHECK s'applique sans conflit).
-- =====================================================================

-- Forme d'une mesure de croissance : { poids_g?, taille_cm?, perimetre_cm? }, au moins une
-- valeur numérique. Limites LARGES (les limites fines restent dans l'app) :
--   poids_g      : entier, 200 à 40 000 g   (app : 0,300 à 30,000 kg)
--   taille_cm    : 20 à 150 cm               (app : 30 à 130 cm)
--   perimetre_cm : 15 à 80 cm                (app : 25 à 60 cm)
-- Une clé absente ou à JSON null = non renseignée. CASE sur jsonb_typeof AVANT toute
-- conversion (l'ordre d'évaluation d'un AND n'est pas garanti : « "abc"::numeric » lèverait
-- une erreur au lieu de refuser) ; coalesce(…, false) : un CHECK à NULL serait ACCEPTÉ.
alter table public.events drop constraint if exists events_croissance_check;
alter table public.events add constraint events_croissance_check check (
  type <> 'croissance' or coalesce(
    (case jsonb_typeof(data->'poids_g')
       when 'number' then (data->'poids_g')::numeric between 200 and 40000
                          and (data->'poids_g')::numeric = trunc((data->'poids_g')::numeric)
       when 'null' then true
       else data->'poids_g' is null end)
    and (case jsonb_typeof(data->'taille_cm')
       when 'number' then (data->'taille_cm')::numeric between 20 and 150
       when 'null' then true
       else data->'taille_cm' is null end)
    and (case jsonb_typeof(data->'perimetre_cm')
       when 'number' then (data->'perimetre_cm')::numeric between 15 and 80
       when 'null' then true
       else data->'perimetre_cm' is null end)
    and 'number' in (jsonb_typeof(data->'poids_g'), jsonb_typeof(data->'taille_cm'), jsonb_typeof(data->'perimetre_cm')),
  false));

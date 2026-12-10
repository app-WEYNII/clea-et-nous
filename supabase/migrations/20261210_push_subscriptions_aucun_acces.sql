-- =====================================================================
-- Clea & Nous — sécurité : refus explicite sur push_subscriptions (alerte Supabase
-- « rls_enabled_no_policy », niveau INFO). Migration ADDITIVE, appliquée le 10 déc. 2026
-- après accord explicite.
--
-- La table était déjà inaccessible (RLS active, aucune policy, aucun droit accordé) ;
-- cette policy RESTRICTIVE rend le refus explicite et lève l'alerte.
--
-- ⚠️ À SUPPRIMER le jour où les notifications push sont implémentées : une policy
-- restrictive s'ajoute (AND) à toutes les autres, elle bloquerait donc toute nouvelle
-- policy permissive sur cette table.
-- =====================================================================

drop policy if exists push_subscriptions_aucun_acces on public.push_subscriptions;
create policy push_subscriptions_aucun_acces on public.push_subscriptions
  as restrictive for all to anon, authenticated using (false) with check (false);

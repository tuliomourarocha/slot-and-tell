-- Issue #9 · T4 — RPC transacional de habilitações serviço ↔ profissional.
-- Substitui o conjunto de habilitações de um serviço em 1 round-trip atômico:
-- apaga os vínculos não selecionados e insere os novos (on conflict do nothing),
-- tudo na transação do chamador — sem janela em que o serviço fica sem
-- habilitações. security invoker: RLS continua dono da verdade — as políticas
-- de professional_services (admin/recepção) são avaliadas na sessão do
-- chamador; FKs compostas rejeitam profissional/serviço de outra empresa.
create or replace function public.set_service_professionals(
  p_tenant_id uuid,
  p_service_id uuid,
  p_professional_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.professional_services as ps
   where ps.tenant_id = p_tenant_id
     and ps.service_id = p_service_id
     and not (ps.professional_id = any (p_professional_ids));

  insert into public.professional_services (tenant_id, professional_id, service_id)
  select p_tenant_id, habilitado, p_service_id
    from unnest(p_professional_ids) as habilitado
  on conflict (tenant_id, professional_id, service_id) do nothing;
end;
$$;

comment on function public.set_service_professionals(uuid, uuid, uuid[]) is
  'Issue #9: substituição atômica das habilitações de um serviço (delete dos não selecionados + insert com on conflict do nothing) na transação do chamador. SECURITY INVOKER com search_path vazio: RLS de professional_services (admin/recepção) valida o papel e as FKs compostas isolam a empresa — profissional de outra empresa é rejeitado por FK.';

-- Padrão da issue #3: EXECUTE explícito para authenticated; anon/public negados.
revoke all on function public.set_service_professionals(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.set_service_professionals(uuid, uuid, uuid[]) to authenticated;

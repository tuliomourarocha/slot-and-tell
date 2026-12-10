-- Issue #11 · Equipe — escrita de profissionais só admin + RPCs de vínculo de acesso
-- 1) Policies de escrita de professionals passam a aceitar SOMENTE admin
--    (antes: admin + recepção, profissionais_insert/update_front). Recepção
--    mantém leitura (professionals_select_member) — PRD: "escrita de equipe
--    restrita a admin; recepção mantém leitura".
-- 2) RPCs SECURITY DEFINER do vínculo profissional ↔ conta Auth (papel
--    'professional'), todas com assert_tenant_role (padrão obrigatório da
--    issue #3): papel do tenant validado no banco, nunca no app. auth.uid()
--    é checado dentro de assert_tenant_role — nenhuma função roda sem esse
--    gate (checklist Supabase p/ SECURITY DEFINER). search_path vazio e
--    EXECUTE só para authenticated, como nas RPCs anteriores.
--    E-mail sem conta e duplicidades viram erros orientados (P0002/23505);
--    a UI mostra essas mensagens autorais e usa erro genérico para o resto.
-- Idempotente: drop-if-exists + create (policies) e create-or-replace (funções).

-- ---------------------------------------------------------------------------
-- professionals: escrita admin-only (desativar = update `active`; sem DELETE)
-- ---------------------------------------------------------------------------
drop policy if exists professionals_insert_front on public.professionals;
drop policy if exists professionals_insert_admin on public.professionals;

create policy professionals_insert_admin on public.professionals
  for insert to authenticated
  with check (public.has_membership(tenant_id, array['admin']));

drop policy if exists professionals_update_front on public.professionals;
drop policy if exists professionals_update_admin on public.professionals;

create policy professionals_update_admin on public.professionals
  for update to authenticated
  using (public.has_membership(tenant_id, array['admin']))
  with check (public.has_membership(tenant_id, array['admin']));

-- ---------------------------------------------------------------------------
-- list_professional_memberships — e-mail da conta vinculada por profissional
-- ---------------------------------------------------------------------------
create or replace function public.list_professional_memberships(p_tenant_id uuid)
returns table (professional_id uuid, user_id uuid, email text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_tenant_role(p_tenant_id, array['admin']);

  return query
    select m.professional_id, m.user_id, u.email::text
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.tenant_id = p_tenant_id
       and m.role = 'professional'
     order by u.email;
end;
$$;

-- ---------------------------------------------------------------------------
-- link_professional_membership — vincula conta Auth EXISTENTE (por e-mail)
-- ---------------------------------------------------------------------------
create or replace function public.link_professional_membership(
  p_tenant_id uuid,
  p_professional_id uuid,
  p_email text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform public.assert_tenant_role(p_tenant_id, array['admin']);

  if v_email = '' or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Informe um e-mail de conta válido (ex.: nome@empresa.com).'
      using errcode = 'P0001';
  end if;

  -- FK composta (tenant_id, professional_id) já isola a empresa; a checagem
  -- explícita devolve erro orientado em vez de violação de FK.
  if not exists (
    select 1 from public.professionals p
     where p.tenant_id = p_tenant_id and p.id = p_professional_id
  ) then
    raise exception 'Profissional não encontrado nesta empresa.'
      using errcode = 'P0002';
  end if;

  select u.id into v_user_id from auth.users u where lower(u.email) = v_email limit 1;
  if v_user_id is null then
    raise exception 'Nenhuma conta com este e-mail. A conta precisa existir antes do vínculo.'
      using errcode = 'P0002';
  end if;

  -- Unique (tenant_id, user_id) e índice parcial memberships_professional_unique_idx:
  -- checagens explícitas com mensagem orientada (o 23505 cru vaza nome de índice).
  if exists (
    select 1 from public.memberships m
     where m.tenant_id = p_tenant_id and m.professional_id = p_professional_id
  ) then
    raise exception 'Este profissional já tem login vinculado nesta empresa.'
      using errcode = '23505';
  end if;

  if exists (
    select 1 from public.memberships m
     where m.tenant_id = p_tenant_id and m.user_id = v_user_id
  ) then
    raise exception 'Esta conta já tem vínculo nesta empresa com outro papel.'
      using errcode = '23505';
  end if;

  insert into public.memberships (tenant_id, user_id, role, professional_id)
  values (p_tenant_id, v_user_id, 'professional', p_professional_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- unlink_professional_membership — desvincula o login (idempotente)
-- ---------------------------------------------------------------------------
create or replace function public.unlink_professional_membership(
  p_tenant_id uuid,
  p_professional_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.assert_tenant_role(p_tenant_id, array['admin']);

  delete from public.memberships m
   where m.tenant_id = p_tenant_id
     and m.professional_id = p_professional_id
     and m.role = 'professional';
end;
$$;

-- ---------------------------------------------------------------------------
-- Padrão da issue #3: EXECUTE explícito para authenticated; anon/public negados.
-- ---------------------------------------------------------------------------
revoke all on function public.list_professional_memberships(uuid) from public, anon;
revoke all on function public.link_professional_membership(uuid, uuid, text) from public, anon;
revoke all on function public.unlink_professional_membership(uuid, uuid) from public, anon;
grant execute on function public.list_professional_memberships(uuid) to authenticated;
grant execute on function public.link_professional_membership(uuid, uuid, text) to authenticated;
grant execute on function public.unlink_professional_membership(uuid, uuid) to authenticated;

comment on function public.list_professional_memberships(uuid) is
  'Issue #11: e-mail da conta Auth vinculada a cada profissional da empresa (papel professional). SECURITY DEFINER com assert_tenant_role — só admin da empresa lê.';
comment on function public.link_professional_membership(uuid, uuid, text) is
  'Issue #11: vincula uma conta Auth EXISTENTE (por e-mail, case-insensitive) como login do profissional. SECURITY DEFINER com assert_tenant_role; e-mail sem conta e duplicidades viram P0002/23505 orientados. Não cria conta (signup fora do escopo).';
comment on function public.unlink_professional_membership(uuid, uuid) is
  'Issue #11: remove o vínculo de login (membership role professional) do profissional; idempotente — sem vínculo, nenhum erro. SECURITY DEFINER com assert_tenant_role.';

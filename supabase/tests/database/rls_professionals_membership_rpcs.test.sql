-- pgtap
-- Issue #11 · Escrita de professionals admin-only + RPCs de vínculo de acesso.
-- Execute com: supabase db reset && supabase test db
-- Cobre: policies professionals_insert/update_admin (recepção/profissional/
-- admin de outra empresa não escrevem), catálogo das 3 RPCs de vínculo
-- (security definer, search_path vazio, grants) e comportamento orientado:
-- list admin-only, link com e-mail inexistente/inválido/duplicado, unlink
-- idempotente. Transacional: BEGIN ... ROLLBACK.
begin;

select plan(27);

create function pg_temp.as_user(p_sub uuid, p_sql text)
returns jsonb
language plpgsql
as $$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set role authenticated;
  execute p_sql into r;
  reset role;
  return r;
end;
$$;

-- Igual a as_user, mas devolve o SQLSTATE da falha ('OK' se executou sem erro).
-- DML do seed não entra aqui: qualquer mudança validada roda e é revertida
-- pelo rollback do arquivo.
create function pg_temp.as_user_state(p_sub uuid, p_sql text)
returns text
language plpgsql
as $$
declare
  r text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set role authenticated;
  begin
    execute p_sql;
    r := 'OK';
  exception when others then
    r := SQLSTATE;
  end;
  reset role;
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1 · Catálogo: RPCs SECURITY DEFINER, search_path vazio e grants
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
     from pg_proc p
    where p.proname in ('list_professional_memberships', 'link_professional_membership', 'unlink_professional_membership')
      and p.prosecdef
      and p.proconfig @> array['search_path=""']),
  3,
  '3 RPCs de vínculo são SECURITY DEFINER com search_path vazio'
);

select is(
  (select count(*)::int
     from pg_proc p,
          aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a,
          pg_roles r
    where p.proname in ('list_professional_memberships', 'link_professional_membership', 'unlink_professional_membership')
      and r.oid = a.grantee
      and r.rolname in ('anon', 'public')),
  0,
  'EXECUTE das RPCs de vínculo negado a anon/public'
);

select is(
  (select count(*)::int
     from pg_proc p
    where p.proname in ('list_professional_memberships', 'link_professional_membership', 'unlink_professional_membership')
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  3,
  'EXECUTE das RPCs de vínculo concedido a authenticated'
);

-- ---------------------------------------------------------------------------
-- 2 · Policies de escrita de professionals: só admin (issue #11)
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from pg_policies
    where tablename = 'professionals'
      and policyname in ('professionals_insert_front', 'professionals_update_front')),
  0,
  'policies permissivas *_front foram removidas pela migration #11'
);

select is(
  (select count(*)::int from pg_policies
    where tablename = 'professionals'
      and policyname in ('professionals_insert_admin', 'professionals_update_admin')),
  2,
  'policies professionals_insert/update_admin presentes'
);

-- Fixture: admin cria o profissional da agenda (sem login) — o INSERT admin
-- precisa passar para os testes de vínculo abaixo. Id fora do seed (0002 é
-- Diego Souza, 0003 é Marina Luz — ambos já na barbearia).
select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$insert into public.professionals (id, tenant_id, name, active)
      values ('bbbbbbbb-0000-4000-8000-000000000099',
              '11111111-1111-4111-8111-111111111111', 'Carla Ferreira', true)$q$
  ),
  'OK',
  'admin da empresa insere profissional'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000002',
    $q$insert into public.professionals (id, tenant_id, name, active)
      values ('bbbbbbbb-0000-4000-8000-000000000009',
              '11111111-1111-4111-8111-111111111111', 'Recepção Fantasma', true)$q$
  ),
  '42501',
  'recepção não insere profissional (escrita restrita a admin)'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000003',
    $q$insert into public.professionals (id, tenant_id, name, active)
      values ('bbbbbbbb-0000-4000-8000-000000000010',
              '11111111-1111-4111-8111-111111111111', 'Profissional Fantasma', true)$q$
  ),
  '42501',
  'papel professional não insere profissional'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000004',
    $q$insert into public.professionals (id, tenant_id, name, active)
      values ('bbbbbbbb-0000-4000-8000-000000000011',
              '11111111-1111-4111-8111-111111111111', 'Cross Fantasma', true)$q$
  ),
  '42501',
  'admin de OUTRA empresa não insere profissional aqui (isolamento)'
);

-- Renomeação admin (snapshot pré-update no CTE → readback em asserção à parte)
-- e leituras de borda: recepção/admin de outra empresa têm UPDATE "silencioso"
-- (0 linhas — USING do RLS) e o nome permanece.
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$with renamed as (
        update public.professionals
           set name = 'Diego F. Souza'
         where id = 'bbbbbbbb-0000-4000-8000-000000000002'::uuid
           and tenant_id = '11111111-1111-4111-8111-111111111111'::uuid
        returning 1)
      select jsonb_build_object('updated', (select count(*) from renamed))$q$
  ),
  '{"updated":1}'::jsonb,
  'admin renomeia o profissional da agenda'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select jsonb_build_object('name', max(name)) from public.professionals
       where id = 'bbbbbbbb-0000-4000-8000-000000000002'::uuid$q$
  ),
  '{"name":"Diego F. Souza"}'::jsonb,
  'o rename do admin fica visível para o próprio admin'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000002',
    $q$with attempted as (
        update public.professionals
           set name = 'Apagado pela Recepção'
         where id = 'bbbbbbbb-0000-4000-8000-000000000002'::uuid
           and tenant_id = '11111111-1111-4111-8111-111111111111'::uuid
        returning 1)
      select jsonb_build_object('name', max(name), 'updated', (select count(*) from attempted))
        from public.professionals
       where id = 'bbbbbbbb-0000-4000-8000-000000000002'::uuid$q$
  ),
  '{"name":"Diego F. Souza","updated":0}'::jsonb,
  'recepção não altera o profissional (0 linhas, USING do RLS)'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000004',
    $q$update public.professionals
        set name = 'Apagado da Outra Empresa'
      where id = 'bbbbbbbb-0000-4000-8000-000000000002'::uuid
        and tenant_id = '11111111-1111-4111-8111-111111111111'::uuid$q$
  ),
  'OK',
  'admin de outra empresa tem update silencioso (RLS, sem erro)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select jsonb_build_object('name', max(name)) from public.professionals
       where id = 'bbbbbbbb-0000-4000-8000-000000000002'::uuid$q$
  ),
  '{"name":"Diego F. Souza"}'::jsonb,
  'o update cross-tenant não altera o profissional'
);

-- ---------------------------------------------------------------------------
-- 3 · link_professional_membership — erros orientados e gate de papel
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000002',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099', 'dev.profissional@barbearia.example')$q$
  ),
  '42501',
  'recepção não vincula conta (assert_tenant_role admin)'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099', 'ninguem@nowhere.example')$q$
  ),
  'P0002',
  'e-mail sem conta Auth é rejeitado sem criar vínculo'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099', 'sem-arroba')$q$
  ),
  'P0001',
  'e-mail malformado é rejeitado'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099', 'dev.admin@barbearia.example')$q$
  ),
  '23505',
  'conta que já tem vínculo (admin) não vira professional duplicado'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099', 'dev.profissional@barbearia.example')$q$
  ),
  '23505',
  'conta já professional vinculada a outro profissional é rejeitada'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000009', 'dev.admin@clinica.example')$q$
  ),
  'P0002',
  'vínculo exige profissional da própria empresa (FK composta, erro orientado)'
);

-- Caminho feliz: conta existente SEM vínculo na empresa (admin da clínica)
-- vira login do profissional criado no início do teste.
select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.link_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099', 'dev.admin@clinica.example')$q$
  ),
  'OK',
  'admin vincula e-mail de conta existente ao profissional'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select jsonb_build_object(
      'rows', count(*),
      'min', min(email),
      'max', max(email)
    ) from public.list_professional_memberships('11111111-1111-4111-8111-111111111111'::uuid)$q$
  ),
  '{"rows":2,"min":"dev.admin@clinica.example","max":"dev.profissional@barbearia.example"}'::jsonb,
  'list retorna os 2 profissionais vinculados com o e-mail da conta'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000002',
    $q$select public.list_professional_memberships('11111111-1111-4111-8111-111111111111')$q$
  ),
  '42501',
  'recepção não lê vínculos (RPC admin-only — a UI opta por pular o RPC)'
);

-- ---------------------------------------------------------------------------
-- 4 · unlink_professional_membership — idempotente e sem vazar
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.unlink_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099')$q$
  ),
  'OK',
  'admin desvincula o profissional'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000004',
    $q$select jsonb_build_object('rows', count(*), 'role', max(role))
      from public.list_my_memberships()$q$
  ),
  '{"rows":1,"role":"admin"}'::jsonb,
  'após desvincular, a conta perde o vínculo professional (só o próprio admin)'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000001',
    $q$select public.unlink_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099')$q$
  ),
  'OK',
  'desvincular sem vínculo é idempotente (nenhum erro)'
);

select is(
  pg_temp.as_user_state(
    'aaaaaaaa-0000-4000-8000-000000000002',
    $q$select public.unlink_professional_membership(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-0000-4000-8000-000000000099')$q$
  ),
  '42501',
  'recepção não desvincula (assert_tenant_role admin)'
);

select * from finish();
rollback;

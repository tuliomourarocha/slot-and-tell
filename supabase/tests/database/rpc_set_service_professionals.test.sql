-- pgtap
-- Issue #9 · T4 — RPC public.set_service_professionals() — teste ponta a ponta
-- no banco. Execute com: supabase db reset && supabase test db
-- Cobre: forma da função (security invoker, search_path vazio, grants),
-- substituição pelo admin e pela recepção (matriz D3), idempotência da
-- substituição, limpeza com array vazio, rejeição de profissional de outra
-- empresa (FK composta) e bloqueio RLS de papel profissional e de admin de
-- outra empresa.
--
-- Sessões (padrão do teste da RPC de vínculos): pg_temp.as_user(sub, sql) lê
-- como `authenticated` com claims do seed; pg_temp.act_as_user(sub, sql)
-- executa mutações; pg_temp.try_as_user(sub, sql) devolve "SQLSTATE: mensagem"
-- quando a chamada deve falhar. Mutações e leitura ficam em statements
-- separados: sub-statements de um WITH não veem as próprias mudanças.
-- Transacional e repetível: BEGIN ... ROLLBACK após finish().
begin;

select plan(18);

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

create function pg_temp.act_as_user(p_sub uuid, p_sql text)
returns jsonb
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set role authenticated;
  execute p_sql;
  reset role;
  return jsonb_build_object('done', true);
end;
$$;

create function pg_temp.try_as_user(p_sub uuid, p_sql text)
returns text
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set role authenticated;
  execute p_sql;
  reset role;
  return null;
exception when others then
  reset role;
  return SQLSTATE || ': ' || SQLERRM;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1 · Catálogo da função: security invoker, search_path vazio e grants
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
     from pg_proc p
    where p.proname = 'set_service_professionals'
      and not p.prosecdef
      and p.proconfig @> array['search_path=""']),
  1,
  'set_service_professionals é SECURITY INVOKER com search_path vazio (RLS decide)'
);

select is(
  (select count(*)::int
     from pg_proc p
    where p.proname = 'set_service_professionals'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  1,
  'EXECUTE concedido a authenticated'
);

select is(
  (select count(*)::int
     from pg_proc p,
          aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a,
          pg_roles r
    where p.proname = 'set_service_professionals'
      and r.oid = a.grantee
      and r.rolname in ('anon', 'public')),
  0,
  'EXECUTE negado a anon/public'
);

-- ---------------------------------------------------------------------------
-- Dados do seed (barbearia 1111…, clínica 2222…): o serviço Corte (cccc…0001)
-- nasce habilitado para Rafa (b…0001), Diego (b…0002) e Marina (b…0003);
-- Paula (b…0004) é da clínica.
-- ---------------------------------------------------------------------------
create function pg_temp.links_de_corte()
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'links', coalesce(
      (select jsonb_agg(distinct ps.professional_id::text order by ps.professional_id::text)
         from public.professional_services ps
        where ps.tenant_id = '11111111-1111-4111-8111-111111111111'::uuid
          and ps.service_id = 'cccccccc-0000-4000-8000-000000000001'::uuid),
      '[]'::jsonb),
    'total', (select count(*)::int
                from public.professional_services ps
               where ps.tenant_id = '11111111-1111-4111-8111-111111111111'::uuid
                 and ps.service_id = 'cccccccc-0000-4000-8000-000000000001'::uuid)
  );
$$;

-- ---------------------------------------------------------------------------
-- 2 · Admin substitui habilitações do Corte por {Diego, Marina}: Rafa sai
-- ---------------------------------------------------------------------------
select is(
  pg_temp.act_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$
      select public.set_service_professionals(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'cccccccc-0000-4000-8000-000000000001'::uuid,
        array['bbbbbbbb-0000-4000-8000-000000000002'::uuid,
              'bbbbbbbb-0000-4000-8000-000000000003'::uuid])
    $q$),
  '{"done":true}'::jsonb,
  'admin da barbearia executa a substituição'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":["bbbbbbbb-0000-4000-8000-000000000002","bbbbbbbb-0000-4000-8000-000000000003"],"total":2}'::jsonb,
  'após a substituição, só Diego e Marina permanecem habilitados'
);

-- ---------------------------------------------------------------------------
-- 3 · Repetir a mesma substituição é idempotente (sem duplicar vínculos)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.act_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$
      select public.set_service_professionals(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'cccccccc-0000-4000-8000-000000000001'::uuid,
        array['bbbbbbbb-0000-4000-8000-000000000002'::uuid,
              'bbbbbbbb-0000-4000-8000-000000000003'::uuid])
    $q$),
  '{"done":true}'::jsonb,
  'substituição repetida executa sem erro'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":["bbbbbbbb-0000-4000-8000-000000000002","bbbbbbbb-0000-4000-8000-000000000003"],"total":2}'::jsonb,
  'conjunto inalterado pela repetição (on conflict do nothing)'
);

-- ---------------------------------------------------------------------------
-- 4 · Array vazio limpa todas as habilitações do serviço
-- ---------------------------------------------------------------------------
select is(
  pg_temp.act_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$
      select public.set_service_professionals(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'cccccccc-0000-4000-8000-000000000001'::uuid,
        array[]::uuid[])
    $q$),
  '{"done":true}'::jsonb,
  'limpeza completa executa sem erro'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":[],"total":0}'::jsonb,
  'array vazio remove todos os vínculos do serviço'
);

-- ---------------------------------------------------------------------------
-- 5 · Profissional de outra empresa é rejeitado por FK composta (nada muda)
-- ---------------------------------------------------------------------------
select is(
  split_part(
    pg_temp.try_as_user(
      'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
      $q$
        select public.set_service_professionals(
          '11111111-1111-4111-8111-111111111111'::uuid,
          'cccccccc-0000-4000-8000-000000000001'::uuid,
          array['bbbbbbbb-0000-4000-8000-000000000004'::uuid])
      $q$),
    ':', 1),
  '23503',
  'Paula (da clínica) é rejeitada por FK composta da barbearia'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":[],"total":0}'::jsonb,
  'nenhum vínculo criado após a rejeição (delete do RPC desfaz com a falha)'
);

-- ---------------------------------------------------------------------------
-- 6 · Papel profissional não escreve habilitações (RLS bloqueia o insert)
-- ---------------------------------------------------------------------------
select is(
  split_part(
    pg_temp.try_as_user(
      'aaaaaaaa-0000-4000-8000-000000000003'::uuid,
      $q$
        select public.set_service_professionals(
          '11111111-1111-4111-8111-111111111111'::uuid,
          'cccccccc-0000-4000-8000-000000000001'::uuid,
          array['bbbbbbbb-0000-4000-8000-000000000002'::uuid])
      $q$),
    ':', 1),
  '42501',
  'profissional da agenda recebe 42501 (política de insert exige admin/recepção)'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":[],"total":0}'::jsonb,
  'nada muda quando o papel professional tenta escrever'
);

-- ---------------------------------------------------------------------------
-- 7 · Admin de outra empresa não toca nos vínculos da barbearia
-- ---------------------------------------------------------------------------
select is(
  split_part(
    pg_temp.try_as_user(
      'aaaaaaaa-0000-4000-8000-000000000004'::uuid,
      $q$
        select public.set_service_professionals(
          '11111111-1111-4111-8111-111111111111'::uuid,
          'cccccccc-0000-4000-8000-000000000001'::uuid,
          array['bbbbbbbb-0000-4000-8000-000000000001'::uuid])
      $q$),
    ':', 1),
  '42501',
  'admin da clínica recebe 42501 na barbearia (has_membership nega)'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":[],"total":0}'::jsonb,
  'vínculos da barbearia intocados pelo admin da clínica'
);

select is(
  (select count(*)::int
     from public.professional_services
    where tenant_id = '22222222-2222-4222-8222-222222222222'::uuid),
  4,
  'vínculos da clínica também permanecem os 4 do seed'
);

-- ---------------------------------------------------------------------------
-- 8 · Recepção da barbearia escreve (matriz D3: recepção acompanha o admin)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.act_as_user(
    'aaaaaaaa-0000-4000-8000-000000000002'::uuid,
    $q$
      select public.set_service_professionals(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'cccccccc-0000-4000-8000-000000000001'::uuid,
        array['bbbbbbbb-0000-4000-8000-000000000001'::uuid,
              'bbbbbbbb-0000-4000-8000-000000000003'::uuid])
    $q$),
  '{"done":true}'::jsonb,
  'recepção da barbearia executa a substituição'
);

select is(
  pg_temp.links_de_corte(),
  '{"links":["bbbbbbbb-0000-4000-8000-000000000001","bbbbbbbb-0000-4000-8000-000000000003"],"total":2}'::jsonb,
  'após a recepção substituir, ficam Rafa e Marina habilitados'
);

select * from finish();
rollback;

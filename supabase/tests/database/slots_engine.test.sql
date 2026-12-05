-- pgtap
-- Issue #7 · S2 — Motor de disponibilidade: teste ponta a ponta no banco.
-- Execute com: supabase db reset && supabase test db
--
-- Cobre os 12 cenários Gherkin do PRD (#7) + isolamento entre tenants + DST:
--   US1.1 pausa descontada            · asserts 7–10
--   US1.2 reserva ativa bloqueia      · asserts 12–14
--   US1.3 folga integral              · asserts 15–16
--   US1.4 bloqueio parcial            · asserts 17–20
--   US1.5 turno extra                 · asserts 21–22
--   US1.6 antecedência mínima         · asserts 23–24
--   US1.7 profissional não habilitado · assert 25
--   US1.8 serviço arquivado           · assert 26
--   (+ service_not_found/professional_not_found · asserts 27–28)
--   US2.1 passo alinhado ao relógio local · assert 11
--   US2.2 horizonte em dias locais    · asserts 36–38
--   US2.3 instants como timestamptz   · asserts 5–6 (+ adapter Vitest para DTO/ISO)
--   US2.4 DST America/New_York        · asserts 39–43
--   Isolamento/papéis/força do profissional · asserts 29–35
--   LIMIT 500 e ordenação             · asserts 44–45
--
-- Fixtures SEM dependência da data de hoje: os cenários US1/US2 ancoram
-- "hoje do motor" em uma SEGUNDA-FEIRA futura calculada por
-- pg_temp.next_monday() (semana ISO de current_date+14) e usam p_from_ts
-- explícito. Os cenários de DST calculam os próximos domingos de transição
-- (2º domingo de março, 1º de novembro) dinamicamente; os instantes
-- esperados são estáveis porque dependem apenas da regra de transição.
-- Um cenário usa o seed (Barbearia/Diego/Corte) com reserva inserida na
-- transação, ancorada na mesma segunda-feira — asserts relativos aos
-- instants da própria reserva.
--
-- Transacional e repetível: BEGIN ... ROLLBACK após finish(); nenhuma linha
-- dos fixtures persiste e nenhum dado do seed é alterado.
begin;

select plan(45);

-- ---------------------------------------------------------------------------
-- Helpers de sessão e de erro
-- ---------------------------------------------------------------------------
-- Executa SQL como `authenticated` com request.jwt.claims do usuário do seed.
-- Com handler: se o SQL alvo falha, o papel volta a `postgres` ANTES de
-- re-levantar — o erro original atravessa para o chamador sem deixar a
-- transação presa no papel trocado.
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
  begin
    execute p_sql into r;
  exception when others then
    reset role;
    raise;
  end;
  reset role;
  return r;
end;
$$;

-- Captura erro de um SQL executado como authenticated sem abortar o teste:
-- devolve {"code": <SQLSTATE|null>, "message": <mensagem|null>}.
create function pg_temp.error_as_user(p_sub uuid, p_sql text)
returns jsonb
language plpgsql
as $$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set role authenticated;
  begin
    execute p_sql into r;
    reset role;
    return jsonb_build_object('code', null::text, 'message', null::text);
  exception when others then
    reset role;
    return jsonb_build_object('code', sqlstate, 'message', sqlerrm);
  end;
end;
$$;

-- Mesma captura, SEM troca de papel (sessão "sem usuário", como postgres).
-- Limpa os claims JWT deixados por as_user no MESMO transaction-local
-- (set_config is_local vale até o fim da transação).
create function pg_temp.error_direct(p_sql text)
returns jsonb
language plpgsql
as $$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  execute p_sql into r;
  return jsonb_build_object('code', null::text, 'message', null::text);
exception when others then
  return jsonb_build_object('code', sqlstate, 'message', sqlerrm);
end;
$$;

-- Próxima segunda-feira âncora dos cenários US1/US2 (semana ISO de hoje+14).
create function pg_temp.next_monday()
returns date
language sql
as $$
  select date_trunc('week', (current_date + 14)::timestamp)::date
$$;

-- Próximo 2º domingo de março (início do horário de verão em America/New_York,
-- regra vigente desde 2007): dia entre 8 e 14 de março que é domingo.
create function pg_temp.dst_spring()
returns date
language plpgsql
as $$
declare
  y int;
  d date;
begin
  y := extract(year from current_date)::int;
  loop
    select min(x)::date into d
      from generate_series(make_date(y, 3, 8), make_date(y, 3, 14), interval '1 day') g(x)
     where extract(isodow from x) = 7;
    if d >= current_date then
      return d;
    end if;
    y := y + 1;
  end loop;
end;
$$;

-- Próximo 1º domingo de novembro (fim do horário de verão em America/New_York).
create function pg_temp.dst_fall()
returns date
language plpgsql
as $$
declare
  y int;
  d date;
begin
  y := extract(year from current_date)::int;
  loop
    select min(x)::date into d
      from generate_series(make_date(y, 11, 1), make_date(y, 11, 7), interval '1 day') g(x)
     where extract(isodow from x) = 7;
    if d >= current_date then
      return d;
    end if;
    y := y + 1;
  end loop;
end;
$$;

-- Helpers de fixture são criados pelo `postgres`; os defaults da migration
-- base revogam EXECUTE de funções novas — os asserts executam p_sql como
-- `authenticated`, então os helpers chamados dentro deles precisam de grant.
grant execute on function pg_temp.as_user(uuid, text) to authenticated;
grant execute on function pg_temp.error_as_user(uuid, text) to authenticated;
grant execute on function pg_temp.error_direct(text) to authenticated;
grant execute on function pg_temp.next_monday() to authenticated;
grant execute on function pg_temp.dst_spring() to authenticated;
grant execute on function pg_temp.dst_fall() to authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures (rollback ao fim; nada persiste)
-- ---------------------------------------------------------------------------
-- Tenants: T1 (passo 15, horizonte 7), T2 (passo 20, reserva adjacente),
-- T3 (passo 30, antecedência 120, horizonte 30), T4 (America/New_York, DST).
insert into public.tenants
  (id, name, timezone, currency, slot_step_minutes, min_advance_minutes, max_horizon_days)
values
  ('7e000000-0000-4000-8000-000000000001', 'Teste T1', 'UTC',               'BRL', 15, 0,   7),
  ('7e000000-0000-4000-8000-000000000002', 'Teste T2', 'UTC',               'BRL', 20, 0,   7),
  ('7e000000-0000-4000-8000-000000000003', 'Teste T3', 'UTC',               'BRL', 30, 120, 30),
  ('7e000000-0000-4000-8000-000000000004', 'Teste NY', 'America/New_York',  'BRL', 30, 0,   7);

insert into public.professionals (id, tenant_id, name) values
  ('7e010000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-000000000001', 'P1 pausa'),
  ('7e010000-0000-4000-8000-000000000002', '7e000000-0000-4000-8000-000000000001', 'P2 folga'),
  ('7e010000-0000-4000-8000-000000000003', '7e000000-0000-4000-8000-000000000001', 'P3 bloqueio'),
  ('7e010000-0000-4000-8000-000000000004', '7e000000-0000-4000-8000-000000000001', 'P4 extra'),
  ('7e010000-0000-4000-8000-000000000006', '7e000000-0000-4000-8000-000000000001', 'P6 sem habilitação'),
  ('7e010000-0000-4000-8000-000000000007', '7e000000-0000-4000-8000-000000000003', 'P7 horizonte'),
  ('7e010000-0000-4000-8000-000000000008', '7e000000-0000-4000-8000-000000000003', 'P8 limite'),
  ('7e010000-0000-4000-8000-000000000009', '7e000000-0000-4000-8000-000000000002', 'P9 reserva'),
  ('7e010000-0000-4000-8000-00000000000a', '7e000000-0000-4000-8000-000000000003', 'Pa antecedência'),
  ('7e010000-0000-4000-8000-00000000000b', '7e000000-0000-4000-8000-000000000004', 'Pb DST');

insert into public.services
  (id, tenant_id, name, duration_minutes, price_cents, archived_at)
values
  ('7e020000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-000000000001', 'Corte teste', 30, 3000, null),
  ('7e020000-0000-4000-8000-000000000002', '7e000000-0000-4000-8000-000000000001', 'Serviço arquivado', 30, 3000, now() - interval '1 day'),
  ('7e020000-0000-4000-8000-000000000003', '7e000000-0000-4000-8000-000000000002', 'Serviço 40', 40, 4000, null),
  ('7e020000-0000-4000-8000-000000000004', '7e000000-0000-4000-8000-000000000003', 'Serviço 30', 30, 3000, null),
  ('7e020000-0000-4000-8000-000000000005', '7e000000-0000-4000-8000-000000000004', 'Serviço NY', 30, 3000, null);

insert into public.professional_services (tenant_id, professional_id, service_id)
values
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000001', '7e020000-0000-4000-8000-000000000001'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000002', '7e020000-0000-4000-8000-000000000001'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000003', '7e020000-0000-4000-8000-000000000001'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000004', '7e020000-0000-4000-8000-000000000001'),
  ('7e000000-0000-4000-8000-000000000002', '7e010000-0000-4000-8000-000000000009', '7e020000-0000-4000-8000-000000000003'),
  ('7e000000-0000-4000-8000-000000000003', '7e010000-0000-4000-8000-000000000007', '7e020000-0000-4000-8000-000000000004'),
  ('7e000000-0000-4000-8000-000000000003', '7e010000-0000-4000-8000-000000000008', '7e020000-0000-4000-8000-000000000004'),
  ('7e000000-0000-4000-8000-000000000003', '7e010000-0000-4000-8000-00000000000a', '7e020000-0000-4000-8000-000000000004'),
  ('7e000000-0000-4000-8000-000000000004', '7e010000-0000-4000-8000-00000000000b', '7e020000-0000-4000-8000-000000000005');

-- Expediente semanal (hora local; T1..T3 UTC, T4 New York). P4 e P6 sem
-- expediente semanal (P4 prova turno extra sozinho; P6 prova habilitação).
insert into public.weekly_availability
  (tenant_id, professional_id, weekday, kind, local_start, local_end)
values
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000001', 1, 'work',  '09:00', '18:00'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000001', 1, 'break', '12:00', '13:00'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000002', 1, 'work',  '09:00', '18:00'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000002', 1, 'break', '12:00', '13:00'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000003', 1, 'work',  '09:00', '18:00'),
  ('7e000000-0000-4000-8000-000000000002', '7e010000-0000-4000-8000-000000000009', 1, 'work',  '09:00', '18:00'),
  ('7e000000-0000-4000-8000-000000000003', '7e010000-0000-4000-8000-00000000000a', 1, 'work',  '09:00', '18:00'),
  ('7e000000-0000-4000-8000-000000000004', '7e010000-0000-4000-8000-00000000000b', 7, 'work',  '00:00', '04:00');

-- P7/P8 (T3): todos os dias, para exercitar horizonte de 30 dias e o LIMIT.
insert into public.weekly_availability
  (tenant_id, professional_id, weekday, kind, local_start, local_end)
select '7e000000-0000-4000-8000-000000000003',
       p.pid, d, 'work',
       case p.pid when '7e010000-0000-4000-8000-000000000007'::uuid then time '22:00' else time '00:00' end,
       case p.pid when '7e010000-0000-4000-8000-000000000007'::uuid then time '23:00' else time '23:59' end
  from (values ('7e010000-0000-4000-8000-000000000007'::uuid),
               ('7e010000-0000-4000-8000-000000000008'::uuid)) as p(pid),
       generate_series(1, 7) as d;

-- Exceções pontuais na segunda-feira âncora (folga/bloqueio/extra).
insert into public.schedule_exceptions
  (tenant_id, professional_id, kind, exception_date, local_start, local_end, reason)
values
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000002', 'day_off', pg_temp.next_monday(), null, null, 'US1.3'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000003', 'blocked', pg_temp.next_monday(), '14:00', '16:00', 'US1.4'),
  ('7e000000-0000-4000-8000-000000000001', '7e010000-0000-4000-8000-000000000004', 'extra',   pg_temp.next_monday(), '09:00', '12:00', 'US1.5');

insert into public.customers (id, tenant_id, name, phone_e164) values
  ('7e030000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-000000000001', 'Cliente T1', '+5511900000001'),
  ('7e030000-0000-4000-8000-000000000002', '7e000000-0000-4000-8000-000000000002', 'Cliente T2', '+5511900000002'),
  ('7e030000-0000-4000-8000-000000000003', '7e000000-0000-4000-8000-000000000003', 'Cliente T3', '+5511900000003'),
  ('7e030000-0000-4000-8000-000000000004', '7e000000-0000-4000-8000-000000000004', 'Cliente T4', '+5511900000004');

-- Reserva ativa US1.2 (T2): segunda 10:00–10:40 confirmada, serviço de 40 min.
insert into public.appointments
  (id, tenant_id, customer_id, professional_id, service_id, starts_at, ends_at,
   status, source, service_name, service_duration_minutes, price_cents, currency)
values
  ('7e040000-0000-4000-8000-000000000001',
   '7e000000-0000-4000-8000-000000000002', '7e030000-0000-4000-8000-000000000002',
   '7e010000-0000-4000-8000-000000000009', '7e020000-0000-4000-8000-000000000003',
   (pg_temp.next_monday()::timestamp + interval '10 hours') at time zone 'UTC',
   (pg_temp.next_monday()::timestamp + interval '10 hours 40 minutes') at time zone 'UTC',
   'confirmed', 'portal', 'Serviço 40', 40, 4000, 'BRL');

-- Sanidade com o seed (S6): reserva na Barbearia (passo 15) em Diego/Corte
-- segunda 10:00–10:40 — a opção em 10:40 deve aparecer (adjacência '[)').
insert into public.appointments
  (id, tenant_id, customer_id, professional_id, service_id, starts_at, ends_at,
   status, source, service_name, service_duration_minutes, price_cents, currency)
values
  ('7e040000-0000-4000-8000-000000000002',
   '11111111-1111-4111-8111-111111111111', 'dddddddd-0000-4000-8000-000000000002',
   'bbbbbbbb-0000-4000-8000-000000000002', 'cccccccc-0000-4000-8000-000000000001',
   (pg_temp.next_monday()::timestamp + interval '10 hours') at time zone 'America/Sao_Paulo',
   (pg_temp.next_monday()::timestamp + interval '10 hours 40 minutes') at time zone 'America/Sao_Paulo',
   'confirmed', 'portal', 'Corte', 40, 4500, 'BRL');

-- Vínculo admin do usuário de dev da barbearia nos tenants de teste (as_user
-- precisa de membership para passar do assert_tenant_role).
insert into public.memberships (tenant_id, user_id, role) values
  ('7e000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('7e000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('7e000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('7e000000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000001', 'admin');

-- ---------------------------------------------------------------------------
-- 1 · Catálogo das funções: invoker, stable, search_path vazio e grants
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
     from pg_proc p
    where p.proname = 'list_available_slots'
      and not p.prosecdef
      and p.provolatile = 's'
      and p.proconfig @> array['search_path=""']),
  1,
  'list_available_slots é SECURITY INVOKER, stable, search_path vazio (convenção README)'
);

select is(
  (select count(*)::int
     from pg_proc p
    where p.proname = 'available_windows'
      and not p.prosecdef
      and p.provolatile = 's'
      and p.proconfig @> array['search_path=""']),
  1,
  'available_windows (núcleo) é SECURITY INVOKER, stable, search_path vazio'
);

select is(
  (select count(*)::int
     from pg_proc p
    where p.proname in ('list_available_slots', 'available_windows')
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  2,
  'EXECUTE das duas funções concedido a authenticated'
);

select is(
  (select count(*)::int
     from pg_proc p,
          aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a,
          pg_roles r
    where p.proname in ('list_available_slots', 'available_windows')
      and r.oid = a.grantee
      and r.rolname in ('anon', 'public')),
  0,
  'EXECUTE negado a anon/public (sem sessão não há leitura de slots)'
);

-- US2.3 · instants trafegam como timestamptz (colunas OUT com timezone).
select is(
  (select count(*)::int
     from pg_proc p,
          unnest(p.proallargtypes, p.proargmodes, p.proargnames) as a(tid, mode, name)
    where p.proname = 'list_available_slots'
      and a.mode = 't'
      and a.name in ('starts_at', 'ends_at')
      and a.tid = 'timestamptz'::regtype::oid),
  2,
  'list_available_slots devolve starts_at/ends_at como timestamptz (US2.3)'
);

select is(
  (select count(*)::int
     from pg_proc p,
          unnest(p.proallargtypes, p.proargmodes, p.proargnames) as a(tid, mode, name)
    where p.proname = 'available_windows'
      and a.mode = 't'
      and a.name in ('starts_at', 'ends_at')
      and a.tid = 'timestamptz'::regtype::oid),
  2,
  'available_windows devolve janelas como timestamptz (US2.3)'
);

-- ---------------------------------------------------------------------------
-- 2 · US1.1 — pausa descontada (T1/P1: seg 09:00–18:00, pausa 12:00–13:00,
--     serviço 30 min, passo 15)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000001'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 30}'::jsonb,
  'US1.1 · 11 slots antes da pausa + 19 depois (nenhum entra no intervalo)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('max', to_char(max((starts_at at time zone 'UTC')::time)
             filter (where (starts_at at time zone 'UTC')::time < time '12:00'), 'HH24:MI'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000001'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"max": "11:30"}'::jsonb,
  'US1.1 · último slot da manhã termina exatamente na pausa (11:30 + 30 = 12:00)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::time between time '12:00' and time '12:45'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000001'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 0}'::jsonb,
  'US1.1 · nenhum slot entre 12:00 e 12:45 (intervalo)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('min', to_char(min((starts_at at time zone 'UTC')::time)
             filter (where (starts_at at time zone 'UTC')::time >= time '13:00'), 'HH24:MI'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000001'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"min": "13:00"}'::jsonb,
  'US1.1 · o próximo slot após a pausa é 13:00'
);

-- ---------------------------------------------------------------------------
-- 3 · US2.1 — passo alinhado ao relógio local (minuto múltiplo de 15)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('off_grid', count(*) filter (
             where extract(minute from (starts_at at time zone 'UTC')::time)::int % 15 <> 0))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000001'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"off_grid": 0}'::jsonb,
  'US2.1 · todo início tem minuto múltiplo do passo no relógio local da empresa'
);

-- ---------------------------------------------------------------------------
-- 4 · US1.2 — reserva ativa bloqueia (T2/P9: reserva 10:00–10:40 confirmada,
--     serviço 40 min, passo 20)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::time in (time '09:40', time '10:20')))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000002'::uuid,
              '7e020000-0000-4000-8000-000000000003'::uuid, null::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 0}'::jsonb,
  'US1.2 · nenhum slot em 09:40 (cruza a reserva) nem 10:20 (dentro dela)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::time = time '10:40'
               and (starts_at at time zone 'UTC')::date = pg_temp.next_monday()))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000002'::uuid,
              '7e020000-0000-4000-8000-000000000003'::uuid, null::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 1}'::jsonb,
  'US1.2 · existe slot em 10:40 — adjacência [) da reserva é permitida'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::time = time '09:20'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000002'::uuid,
              '7e020000-0000-4000-8000-000000000003'::uuid, null::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 1}'::jsonb,
  'US1.2 · existe slot em 09:20 — termina exatamente no início da reserva'
);

-- ---------------------------------------------------------------------------
-- 5 · US1.3 — folga integral (T1: P2 com day_off na segunda; P1 sem folga)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000002'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 0}'::jsonb,
  'US1.3 · day_off zera o dia do profissional (nenhum slot)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000001'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 30}'::jsonb,
  'US1.3 · a folga é por profissional: P1 segue com os 30 slots do dia'
);

-- ---------------------------------------------------------------------------
-- 6 · US1.4 — bloqueio parcial (T1/P3: blocked 14:00–16:00 na segunda)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000003'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 26}'::jsonb,
  'US1.4 · dia do bloqueio: 19 até 14:00 + 7 a partir de 16:00 (26 slots)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()
               and (starts_at at time zone 'UTC')::time between time '14:00' and time '15:45'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000003'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 0}'::jsonb,
  'US1.4 · nenhum slot cruza 14:00–16:00 (nem termina dentro do bloqueio)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()
               and (starts_at at time zone 'UTC')::time = time '13:30'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000003'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 1}'::jsonb,
  'US1.4 · 13:30 existe — termina exatamente no início do bloqueio ([)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()
               and (starts_at at time zone 'UTC')::time = time '16:00'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000003'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 1}'::jsonb,
  'US1.4 · 16:00 existe — slot logo após o fim do bloqueio'
);

-- ---------------------------------------------------------------------------
-- 7 · US1.5 — turno extra (T1/P4: sem expediente semanal; extra dom 09–12
--     na segunda âncora)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000004'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 11}'::jsonb,
  'US1.5 · turno extra ofertado mesmo sem expediente semanal (11 slots)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()
               and ((starts_at at time zone 'UTC')::time < time '09:00'
                    or (starts_at at time zone 'UTC')::time >= time '12:00')))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000001'::uuid,
              '7e020000-0000-4000-8000-000000000001'::uuid,
              '7e010000-0000-4000-8000-000000000004'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  '{"count": 0}'::jsonb,
  'US1.5 · slots existem só dentro da janela extra 09:00–12:00'
);

-- ---------------------------------------------------------------------------
-- 8 · US1.6 — antecedência mínima (T3: advance 120; p_from = seg 10:00 UTC
--     → primeiro candidato 12:00)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('min', to_char(min(starts_at) at time zone 'UTC', 'YYYY-MM-DD HH24:MI'))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000003'::uuid,
              '7e020000-0000-4000-8000-000000000004'::uuid,
              '7e010000-0000-4000-8000-00000000000a'::uuid,
              (pg_temp.next_monday()::timestamp + interval '10 hours') at time zone 'UTC')$q$
  ),
  to_jsonb(jsonb_build_object('min',
    to_char((pg_temp.next_monday()::timestamp + interval '12 hours') at time zone 'UTC',
            'YYYY-MM-DD HH24:MI'))),
  'US1.6 · com antecedência 120 e agora 10:00, o primeiro slot é 12:00'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'UTC')::date = pg_temp.next_monday()))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000003'::uuid,
              '7e020000-0000-4000-8000-000000000004'::uuid,
              '7e010000-0000-4000-8000-00000000000a'::uuid,
              (pg_temp.next_monday()::timestamp + interval '10 hours') at time zone 'UTC')$q$
  ),
  '{"count": 12}'::jsonb,
  'US1.6 · do corte de 12:00 até 17:30 com passo 30 (12 slots no dia)'
);

-- ---------------------------------------------------------------------------
-- 9 · US1.7/US1.8 — erros acionáveis (habilitação e arquivamento)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.error_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000001'::uuid,
            '7e020000-0000-4000-8000-000000000001'::uuid,
            '7e010000-0000-4000-8000-000000000006'::uuid, now())$q$
  ),
  '{"code": "22023", "message": "professional_not_enabled: profissional não habilitado para este serviço"}'::jsonb,
  'US1.7 · profissional sem habilitação devolve erro acionável, não slots'
);

select is(
  pg_temp.error_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000001'::uuid,
            '7e020000-0000-4000-8000-000000000002'::uuid, null::uuid, now())$q$
  ),
  '{"code": "22023", "message": "service_archived: serviço fora do catálogo ativo"}'::jsonb,
  'US1.8 · serviço arquivado devolve erro acionável'
);

select is(
  pg_temp.error_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000001'::uuid,
            'cccccccc-0000-4000-8000-000000000001'::uuid, null::uuid, now())$q$
  ),
  '{"code": "P0002", "message": "service_not_found: serviço não encontrado nesta empresa"}'::jsonb,
  'serviço inexistente/outra empresa devolve service_not_found'
);

select is(
  pg_temp.error_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000001'::uuid,
            '7e020000-0000-4000-8000-000000000001'::uuid,
            'bbbbbbbb-0000-4000-8000-000000000009'::uuid, now())$q$
  ),
  '{"code": "P0002", "message": "professional_not_found: profissional não encontrado nesta empresa"}'::jsonb,
  'profissional inexistente/outra empresa devolve professional_not_found'
);

-- ---------------------------------------------------------------------------
-- 10 · Papéis, força do profissional e isolamento entre tenants
-- ---------------------------------------------------------------------------
select is(
  pg_temp.error_as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '22222222-2222-4222-8222-222222222222'::uuid,
            'cccccccc-0000-4000-8000-000000000011'::uuid, null::uuid, now())$q$
  ),
  '{"code": "42501", "message": "acesso negado: papel insuficiente na empresa"}'::jsonb,
  'usuário sem vínculo na clínica recebe 42501 (assert_tenant_role)'
);

select is(
  pg_temp.error_direct(
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000001'::uuid,
            '7e020000-0000-4000-8000-000000000001'::uuid, null::uuid, now())$q$
  ),
  '{"code": "42501", "message": "acesso negado: papel insuficiente na empresa"}'::jsonb,
  'sessão sem usuário (auth.uid() nulo) recebe 42501 mesmo como dono'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000003'::uuid,
    $q$select jsonb_build_object(
             'first_day', count(*) filter (
               where (starts_at at time zone 'America/Sao_Paulo')::date = pg_temp.next_monday()),
             'foreign', count(*) filter (
               where professional_id <> 'bbbbbbbb-0000-4000-8000-000000000001'::uuid))
       from public.list_available_slots(
              '11111111-1111-4111-8111-111111111111'::uuid,
              'cccccccc-0000-4000-8000-000000000001'::uuid,
              -- pede outro profissional: papel professional é forçado ao próprio
              'bbbbbbbb-0000-4000-8000-000000000002'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'America/Sao_Paulo')$q$
  ),
  '{"first_day": 28, "foreign": 0}'::jsonb,
  'papel professional é forçado ao próprio vínculo: filtro alheio é ignorado'
);

-- Sanidade com o seed (S6, passo 15 da barbearia): reserva 10:00–10:40 em
-- Diego/Corte → 10:40 oferecido (adjacência) e nada entre 09:30 e 10:40.
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'America/Sao_Paulo')::date = pg_temp.next_monday()
               and (starts_at at time zone 'America/Sao_Paulo')::time = time '10:40'))
       from public.list_available_slots(
              '11111111-1111-4111-8111-111111111111'::uuid,
              'cccccccc-0000-4000-8000-000000000001'::uuid,
              'bbbbbbbb-0000-4000-8000-000000000002'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'America/Sao_Paulo')$q$
  ),
  '{"count": 1}'::jsonb,
  'seed (barbearia, passo 15) · reserva 10:00–10:40 → slot em 10:40 oferecido'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('count', count(*) filter (
             where (starts_at at time zone 'America/Sao_Paulo')::date = pg_temp.next_monday()
               and (starts_at at time zone 'America/Sao_Paulo')::time >= time '09:30'
               and (starts_at at time zone 'America/Sao_Paulo')::time < time '10:40'))
       from public.list_available_slots(
              '11111111-1111-4111-8111-111111111111'::uuid,
              'cccccccc-0000-4000-8000-000000000001'::uuid,
              'bbbbbbbb-0000-4000-8000-000000000002'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'America/Sao_Paulo')$q$
  ),
  '{"count": 0}'::jsonb,
  'seed (barbearia, passo 15) · nenhum slot cruza a reserva 10:00–10:40'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.available_windows(
            '22222222-2222-4222-8222-222222222222'::uuid,
            'bbbbbbbb-0000-4000-8000-000000000004'::uuid, now(), null)$q$
  ),
  to_jsonb(0),
  'núcleo com invoker+RLS: usuário da barbearia não vê janelas da clínica'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.available_windows(
            '7e000000-0000-4000-8000-000000000001'::uuid,
            '7e010000-0000-4000-8000-000000000001'::uuid,
            (pg_temp.next_monday()::timestamp) at time zone 'UTC', null)$q$
  ),
  to_jsonb(2),
  'controle positivo: RLS permite ver as 2 janelas da própria empresa (com pausa)'
);

-- ---------------------------------------------------------------------------
-- 11 · US2.2 — horizonte em dias locais (T3: 30 dias; P7 22:00–23:00 diário)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(distinct (starts_at at time zone 'UTC')::date)
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000003'::uuid,
              '7e020000-0000-4000-8000-000000000004'::uuid,
              '7e010000-0000-4000-8000-000000000007'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  to_jsonb(30),
  'US2.2 · horizonte de 30 dias produz exatamente 30 dias locais'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select to_jsonb(max((starts_at at time zone 'UTC')::date))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000003'::uuid,
              '7e020000-0000-4000-8000-000000000004'::uuid,
              '7e010000-0000-4000-8000-000000000007'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  to_jsonb(pg_temp.next_monday() + 29),
  'US2.2 · nenhum slot além do 30º dia local (d0 + 29)'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select to_jsonb(min((starts_at at time zone 'UTC')::date))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000003'::uuid,
              '7e020000-0000-4000-8000-000000000004'::uuid,
              '7e010000-0000-4000-8000-000000000007'::uuid,
              (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  to_jsonb(pg_temp.next_monday()),
  'US2.2 · horizonte começa no dia local de p_from_ts (d0)'
);

-- ---------------------------------------------------------------------------
-- 12 · US2.4 — DST em America/New_York (T4/Pb: dom 00:00–04:00 local,
--      serviço 30 min, passo 30)
-- ---------------------------------------------------------------------------
-- Avanço (2º domingo de março, relógio salta 02:00→03:00): janela local de
-- 4h contém 3h reais → 6 slots de 30 min, sem buraco e sem duplicata; as
-- horas "inexistentes" (02:xx) não aparecem como hora local de slot.
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000004'::uuid,
            '7e020000-0000-4000-8000-000000000005'::uuid, null::uuid,
            (pg_temp.dst_spring()::timestamp) at time zone 'America/New_York')$q$
  ),
  to_jsonb(6),
  'US2.4 (avanço) · janela 00:00–04:00 local = 3h reais → 6 slots'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select coalesce(jsonb_agg(to_char(starts_at at time zone 'UTC', 'HH24:MI')
                        order by starts_at), '[]'::jsonb)
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000004'::uuid,
              '7e020000-0000-4000-8000-000000000005'::uuid, null::uuid,
              (pg_temp.dst_spring()::timestamp) at time zone 'America/New_York')$q$
  ),
  '["05:00", "05:30", "06:00", "06:30", "07:00", "07:30"]'::jsonb,
  'US2.4 (avanço) · instants absolutos contínuos; hora inexistente avança'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select jsonb_build_object('inexistent', count(*) filter (
             where extract(hour from (starts_at at time zone 'America/New_York')::time) = 2))
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000004'::uuid,
              '7e020000-0000-4000-8000-000000000005'::uuid, null::uuid,
              (pg_temp.dst_spring()::timestamp) at time zone 'America/New_York')$q$
  ),
  '{"inexistent": 0}'::jsonb,
  'US2.4 (avanço) · nenhum slot exibido na hora local que não existe (02:xx)'
);

-- Atraso (1º domingo de novembro, relógio volta 02:00→01:00): janela de 4h
-- locais contém 5h reais; a hora ambígua é interpretada na SEGUNDA ocorrência
-- (offset posterior, escolha nativa do Postgres), então 8 slots com a grade
-- absoluta documentada.
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000004'::uuid,
            '7e020000-0000-4000-8000-000000000005'::uuid, null::uuid,
            (pg_temp.dst_fall()::timestamp) at time zone 'America/New_York')$q$
  ),
  to_jsonb(8),
  'US2.4 (atraso) · 8 slots; a repetição da hora ambígua não duplica instants'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select coalesce(jsonb_agg(to_char(starts_at at time zone 'UTC', 'HH24:MI')
                        order by starts_at), '[]'::jsonb)
       from public.list_available_slots(
              '7e000000-0000-4000-8000-000000000004'::uuid,
              '7e020000-0000-4000-8000-000000000005'::uuid, null::uuid,
              (pg_temp.dst_fall()::timestamp) at time zone 'America/New_York')$q$
  ),
  '["04:00", "04:30", "06:00", "06:30", "07:00", "07:30", "08:00", "08:30"]'::jsonb,
  'US2.4 (atraso) · ambígua usa a segunda ocorrência (offset posterior): 05:00Z/05:30Z não ofertados'
);

-- ---------------------------------------------------------------------------
-- 13 · LIMIT defensivo e ordenação (T3/P8: 48 slots/dia × 30 dias > 500)
-- ---------------------------------------------------------------------------
select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.list_available_slots(
            '7e000000-0000-4000-8000-000000000003'::uuid,
            '7e020000-0000-4000-8000-000000000004'::uuid,
            '7e010000-0000-4000-8000-000000000008'::uuid,
            (pg_temp.next_monday()::timestamp) at time zone 'UTC')$q$
  ),
  to_jsonb(500),
  'LIMIT defensivo: resposta truncada em exatamente 500 slots'
);

select is(
  pg_temp.as_user(
    'aaaaaaaa-0000-4000-8000-000000000001'::uuid,
    -- Ordenação na ORDEM DE EMISSÃO da função (sem re-sort na consulta de
    -- verificação): nenhuma linha com starts_at maior precede uma menor.
    $q$select jsonb_build_object('sorted', not exists (
             select 1
               from (select starts_at, lag(starts_at) over () as prev
                       from public.list_available_slots(
                              '7e000000-0000-4000-8000-000000000003'::uuid,
                              '7e020000-0000-4000-8000-000000000004'::uuid,
                              '7e010000-0000-4000-8000-000000000008'::uuid,
                              (pg_temp.next_monday()::timestamp) at time zone 'UTC')) s
              where s.prev is not null and s.prev > s.starts_at))$q$
  ),
  '{"sorted": true}'::jsonb,
  'saída ordenada por starts_at (empate desempatado por professional_id)'
);

select * from finish();
rollback;

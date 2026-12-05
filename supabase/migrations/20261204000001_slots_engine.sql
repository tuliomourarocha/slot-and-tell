-- Issue #7 · S1 — Motor de disponibilidade: slots efetivamente disponíveis
-- Fonte única de cálculo em Postgres (decisão D1): o núcleo
-- `available_windows()` devolve as janelas contínuas de expediente de um
-- profissional (expediente semanal − pausas − exceções − reservas ativas) e a
-- RPC `list_available_slots()` converte janelas em slots candidatos usando a
-- duração do serviço, o passo de oferta, a antecedência mínima e o horizonte
-- do tenant. O portal e (futuro) o agente consomem o MESMO contrato; a RPC
-- transacional da issue da agenda revalidará criação contra o mesmo núcleo.
--
-- Semântica acordada (comentários inline detalham cada ponto):
--   · Intervalos sempre `tstzrange '[)'`: inferior incluído, superior
--     excluído — adjacência de reservas NÃO bloqueia (um slot pode começar
--     exatamente quando uma reserva termina).
--   · Passo (D2) alinhado ao relógio LOCAL da empresa: os inícios ofertados
--     têm minuto múltiplo do passo no fuso do tenant, não no início da janela.
--   · Slot precisa caber INTEIRO numa janela contínua (D3): nunca atravessa
--     pausa, bloqueio ou reserva.
--   · Horizonte em dias locais (D4): dias `[d0 .. d0 + max_horizon_days - 1]`,
--     onde d0 é a data local de `p_from_ts`. Nenhum slot pertence a um dia
--     local posterior ao último do horizonte.
--   · Antecedência (D5) comparada em instante absoluto:
--     `starts_at >= p_from_ts + min_advance_minutes`.
--   · Papéis (D6): `security invoker` + `assert_tenant_role` no início da RPC;
--     papel 'professional' é forçado ao próprio professional_id. Erros
--     acionáveis como mensagem "<código>: <frase>" com SQLSTATE dedicado:
--       P0002 → service_not_found / professional_not_found
--       22023 → tenant_archived / service_archived / professional_not_enabled
--       42501 → acesso negado (assert_tenant_role)
--     O adapter em TS mapeia o token antes de ":" para erros tipados.
--   · DST (D7): a conversão local → instante usa `AT TIME ZONE` do Postgres.
--     Hora local INEXISTENTE (transição avança o relógio): o Postgres resolve
--     com o offset ANTERIOR à transição, de modo que o instante produzido cai
--     na hora seguinte ("avança") — as janelas locais que cobrem o vão
--     produzem candidatos nos instantes reais, sem buraco artificial.
--     Hora local AMBÍGUA (transição atrasa o relógio — a hora ocorre duas
--     vezes): o Postgres assume o offset POSTERIOR à transição, ou seja, o
--     instante ofertado para um horário de parede repetido é a SEGUNDA
--     ocorrência; a primeira passagem não gera candidato. Escolha nativa,
--     determinística e sem duplicatas.
--     Em ambos os casos a saída é determinística e nenhum instant é
--     duplicado (DISTINCT por instante + comparações `>=`/`<=` em absoluto).
--   · Aritmética de janelas feita em ABSOLUTO (tstzmultirange): horários
--     inexistentes viram ranges vazios automaticamente, então
--     merge/subtração em absoluto equivale à semântica local desejada.
--   · LIMIT defensivo de 500 slots por chamada (superfície de resposta).
--
-- Concorrência expediente↔reserva (lock por profissional na criação) fica
-- para a RPC transacional da issue da agenda; esta leitura não precisa de
-- lock. Performance: consultas set-based, horizonte limitado por tenant,
-- índices existentes (tenant/profissional/data) e LIMIT 500.

-- ---------------------------------------------------------------------------
-- Núcleo: janelas contínuas de expediente de um profissional
-- ---------------------------------------------------------------------------
-- Retorna pares (starts_at, ends_at) de janelas ABSOLUTAS mescladas e livres
-- de conflito, dentro do horizonte de dias locais do tenant. Parâmetro
-- `p_horizon_days` permite revalidações pontuais; nulo usa o horizonte do
-- tenant. SECURITY INVOKER: as leituras passam por RLS — um usuário só
-- enxerga janelas da(s) empresa(s) em que tem vínculo (consulta cruzada
-- retorna vazio, nunca dados de outra empresa).
create function public.available_windows(
  p_tenant_id uuid,
  p_professional_id uuid,
  p_from_ts timestamptz default now(),
  p_horizon_days int default null
)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
with t as (
  select t.timezone as tz,
         coalesce(p_horizon_days, t.max_horizon_days) as horizon_days
    from public.tenants t
   where t.id = p_tenant_id
),
h as (
  select (p_from_ts at time zone t.tz)::date as d0, t.horizon_days, t.tz
    from t
),
days as (
  -- Dias locais [d0 .. d0 + horizonte - 1] (decisão D4).
  select (h.d0 + g)::date as day, h.tz
    from h cross join generate_series(0, h.horizon_days - 1) as g
),
weekly as (
  -- Expediente do dia: turnos 'work' mesclados (range_agg → multirange),
  -- menos as pausas ('break') do mesmo dia da semana. Multiranges tornam
  -- mescla e subtração exatas mesmo com turnos sobrepostos/adjacentes.
  select d.day,
         coalesce(
           (select range_agg(
                     tstzrange((d.day + w.local_start) at time zone d.tz,
                               (d.day + w.local_end) at time zone d.tz, '[)'))
              from public.weekly_availability w
             where w.tenant_id = p_tenant_id
               and w.professional_id = p_professional_id
               and w.kind = 'work'
               and w.weekday = extract(isodow from d.day)::smallint),
           '{}'::tstzmultirange)
         -
         coalesce(
           (select range_agg(
                     tstzrange((d.day + w.local_start) at time zone d.tz,
                               (d.day + w.local_end) at time zone d.tz, '[)'))
              from public.weekly_availability w
             where w.tenant_id = p_tenant_id
               and w.professional_id = p_professional_id
               and w.kind = 'break'
               and w.weekday = extract(isodow from d.day)::smallint),
           '{}'::tstzmultirange)
         as base
    from days d
),
exc as (
  -- Exceções pontuais do dia: 'blocked' subtrai; 'extra' soma (turno extra é
  -- uma janela ADICIONAL — pausas semanais não o afetam, a soma acontece
  -- depois das subtrações); 'day_off' zera o dia inteiro (precede tudo).
  select d.day,
         coalesce(
           (select range_agg(
                     tstzrange((d.day + e.local_start) at time zone d.tz,
                               (d.day + e.local_end) at time zone d.tz, '[)'))
              from public.schedule_exceptions e
             where e.tenant_id = p_tenant_id
               and e.professional_id = p_professional_id
               and e.kind = 'blocked'
               and e.exception_date = d.day),
           '{}'::tstzmultirange) as blocked,
         coalesce(
           (select range_agg(
                     tstzrange((d.day + e.local_start) at time zone d.tz,
                               (d.day + e.local_end) at time zone d.tz, '[)'))
              from public.schedule_exceptions e
             where e.tenant_id = p_tenant_id
               and e.professional_id = p_professional_id
               and e.kind = 'extra'
               and e.exception_date = d.day),
           '{}'::tstzmultirange) as extra,
         exists (
           select 1
             from public.schedule_exceptions e
            where e.tenant_id = p_tenant_id
              and e.professional_id = p_professional_id
              and e.kind = 'day_off'
              and e.exception_date = d.day) as day_off
    from days d
),
res as (
  -- Reservas ATIVAS (pending/confirmed) que tocam o horizonte, em um único
  -- multirange. Intervalos '[)': reserva terminando em X não bloqueia slot
  -- começando em X (adjacência permitida). Cancelada/concluída não conta.
  select coalesce(range_agg(tstzrange(a.starts_at, a.ends_at, '[)')),
                  '{}'::tstzmultirange) as mr
    from public.appointments a
    cross join h
   where a.tenant_id = p_tenant_id
     and a.professional_id = p_professional_id
     and a.status in ('pending', 'confirmed')
     and a.starts_at < ((h.d0 + h.horizon_days)::timestamp at time zone h.tz)
     and a.ends_at > p_from_ts
)
-- Decomposição em janelas: day_off zera o dia; caso normal aplica
-- (base − bloqueios + extras) − reservas, tudo em multirange absoluto.
-- Horas locais inexistentes (DST) viram ranges vazios na conversão e
-- desaparecem naturalmente da união.
select lower(w) as starts_at, upper(w) as ends_at
  from (
    select w.day,
           case
             when e.day_off then '{}'::tstzmultirange
             else (((w.base - e.blocked) + e.extra) - r.mr)
           end as windows
      from weekly w
      join exc e on e.day = w.day
      cross join res r
  ) d
  cross join lateral unnest(d.windows) as w
 where not isempty(w)
 order by lower(w)
$$;

-- ---------------------------------------------------------------------------
-- RPC pública: slots efetivamente disponíveis
-- ---------------------------------------------------------------------------
-- Fonte única do portal (e do agente futuro). Papéis aceitos (D6):
-- admin/receptionist (qualquer profissional da empresa) e professional
-- (forçado ao próprio vínculo). Erros acionáveis (D6) com mensagem
-- "<código>: <frase>"; ver tabela no cabeçalho do arquivo.
create function public.list_available_slots(
  p_tenant_id uuid,
  p_service_id uuid,
  p_professional_id uuid default null,
  p_from_ts timestamptz default now()
)
returns table (
  professional_id uuid,
  starts_at timestamptz,
  ends_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_own_professional uuid;
  v_tenant_status text;
  v_timezone text;
  v_step int;
  v_advance int;
  v_duration int;
  v_archived timestamptz;
  v_professional_active boolean;
  v_professionals uuid[];
begin
  -- Gate de papel (padrão obrigatório da issue #3): 42501 sem vínculo.
  perform public.assert_tenant_role(p_tenant_id,
                                    array['admin', 'receptionist', 'professional']);

  -- Papel 'professional' é forçado ao próprio professional_id (D6): um
  -- filtro divergente no parâmetro é ignorado, nunca escapa do próprio.
  v_own_professional := public.own_professional_id(p_tenant_id);
  if v_own_professional is not null then
    p_professional_id := v_own_professional;
  end if;

  select t.status, t.timezone, t.slot_step_minutes, t.min_advance_minutes
    into v_tenant_status, v_timezone, v_step, v_advance
    from public.tenants t
   where t.id = p_tenant_id;
  if not found or v_tenant_status <> 'active' then
    raise exception 'tenant_archived: a empresa não está ativa'
      using errcode = '22023';
  end if;

  select s.duration_minutes, s.archived_at
    into v_duration, v_archived
    from public.services s
   where s.tenant_id = p_tenant_id
     and s.id = p_service_id;
  if not found then
    raise exception 'service_not_found: serviço não encontrado nesta empresa'
      using errcode = 'P0002';
  end if;
  if v_archived is not null then
    raise exception 'service_archived: serviço fora do catálogo ativo'
      using errcode = '22023';
  end if;

  if p_professional_id is not null then
    select p.active
      into v_professional_active
      from public.professionals p
     where p.tenant_id = p_tenant_id
       and p.id = p_professional_id;
    if not found or not v_professional_active then
      raise exception 'professional_not_found: profissional não encontrado nesta empresa'
        using errcode = 'P0002';
    end if;
    if not exists (
         select 1
           from public.professional_services ps
          where ps.tenant_id = p_tenant_id
            and ps.professional_id = p_professional_id
            and ps.service_id = p_service_id) then
      raise exception 'professional_not_enabled: profissional não habilitado para este serviço'
        using errcode = '22023';
    end if;
    v_professionals := array[p_professional_id];
  else
    -- Sem filtro: todos os profissionais ativos habilitados para o serviço.
    select coalesce(array_agg(p.id), '{}'::uuid[])
      into v_professionals
      from public.professionals p
      join public.professional_services ps
        on ps.tenant_id = p.tenant_id
       and ps.professional_id = p.id
     where p.tenant_id = p_tenant_id
       and p.active
       and ps.service_id = p_service_id;
    if v_professionals is null or cardinality(v_professionals) = 0 then
      return;
    end if;
  end if;

  -- Geração de candidatos por janela (D2/D3/D5):
  --   base_local = primeiro múltiplo do passo no relógio local >= início
  --                efetivo da janela (janela já cortada pela antecedência);
  --   candidato k = (base_local + k·passo) convertido para instante no fuso
  --                da empresa (semântica DST do comentário do arquivo);
  --   slot válido quando instante ≥ início efetivo e
  --   instante + duração ≤ fim da janela (cabe inteiro, '[)' adjacente ok).
  -- DISTINCT por (profissional, instante) elimina instants repetidos que a
  -- hora ambígua/inexistente de DST poderia produzir.
  return query
    with t as (
      select v_timezone::text as tz,
             v_step as step,
             v_advance as advance,
             v_duration as duration
    ),
    wins as (
      select pr.professional_id, w.starts_at, w.ends_at
        from unnest(v_professionals) as pr(professional_id)
        cross join lateral public.available_windows(p_tenant_id,
                                                    pr.professional_id,
                                                    p_from_ts,
                                                    null::int) as w
    ),
    clipped as (
      select w.professional_id,
             greatest(w.starts_at, p_from_ts + make_interval(mins => t.advance)) as eff_start,
             w.ends_at
        from wins w
        cross join t
    ),
    base as (
      select c.professional_id, c.eff_start, c.ends_at,
             date_trunc('minute', c.eff_start at time zone t.tz) as base_local,
             date_trunc('minute', c.ends_at at time zone t.tz) as top_local
        from clipped c
        cross join t
    ),
    cand as (
      select b.professional_id, b.eff_start, b.ends_at,
             (b.base_local + g.k * make_interval(mins => t.step)) at time zone t.tz as inst
        from base b
        cross join t
        cross join lateral generate_series(
          0,
          greatest(0, ceil(extract(epoch from (b.top_local - b.base_local))
                           / (t.step * 60))::int)
        ) as g(k)
    )
    select s.professional_id, s.starts_at, s.ends_at
      from (
        select distinct on (c.professional_id, c.inst)
               c.professional_id,
               c.inst as starts_at,
               c.inst + make_interval(mins => t.duration) as ends_at
          from cand c
          cross join t
         where c.inst >= c.eff_start
           and c.inst + make_interval(mins => t.duration) <= c.ends_at
         order by c.professional_id, c.inst
      ) s
     order by s.starts_at, s.professional_id
     limit 500;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: EXECUTE só para authenticated (convenção README, issue #3)
-- ---------------------------------------------------------------------------
revoke all on function public.available_windows(uuid, uuid, timestamptz, int)
  from public, anon;
revoke all on function public.list_available_slots(uuid, uuid, uuid, timestamptz)
  from public, anon;
grant execute on function public.available_windows(uuid, uuid, timestamptz, int)
  to authenticated;
grant execute on function public.list_available_slots(uuid, uuid, uuid, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Comentários (documentação embutida no schema)
-- ---------------------------------------------------------------------------
comment on function public.available_windows(uuid, uuid, timestamptz, int) is
  'Núcleo do motor de disponibilidade (issue #7): janelas contínuas de expediente de um profissional (semanal − pausas − exceções − reservas ativas) em instantes absolutos, dentro do horizonte local do tenant. SECURITY INVOKER: RLS confina a leitura à(s) empresa(s) do usuário. Intervalos tstzrange "[)" — adjacência de reservas permitida. Reutilizado pela RPC transacional futura para revalidar criação de reservas.';
comment on function public.list_available_slots(uuid, uuid, uuid, timestamptz) is
  'RPC pública do motor de slots (issue #7): horários efetivamente disponíveis por serviço/profissional, com passo alinhado ao relógio local da empresa, duração do serviço, antecedência mínima e horizonte em dias locais. SECURITY INVOKER + assert_tenant_role; papel professional é forçado ao próprio vínculo. Erros acionáveis como "<código>: <frase>" (P0002 não encontrado, 22023 estado inválido, 42501 acesso). DST: hora inexistente avança (offset anterior); hora ambígua usa a segunda ocorrência (offset posterior); nenhum instant duplicado. Fonte única para portal e agente.';

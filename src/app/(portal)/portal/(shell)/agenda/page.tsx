import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { listAvailableSlots } from "@/modules/scheduling";
import type { SlotDTO } from "@/modules/scheduling";
import {
  getTenantSchedulingSettings,
  listActiveServices,
  listProfessionalsForService,
} from "@/modules/catalog";
import { resolveAgendaScope } from "@/modules/auth";
import type { Membership } from "@/modules/auth";
import type { ProfessionalSummary } from "@/modules/catalog";

import PortalPage from "../portal-page";
import styles from "./agenda.module.css";

export const metadata: Metadata = { title: "Agenda · Agenda SaaS" };

type AgendaSearchParams = Record<string, string | string[] | undefined>;

interface AgendaPageProps {
  searchParams: Promise<AgendaSearchParams>;
}

function singleParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

// Motor de disponibilidade (issue #7): filtra serviço + profissional via
// searchParams e lista os slots efetivamente disponíveis no fuso da empresa.
// Server-only: formatação com Intl + timeZone do tenant (nunca do browser),
// zero client JS, zero risco de mismatch de hidratação.
export default async function AgendaPage({ searchParams }: AgendaPageProps) {
  const params = await searchParams;

  return (
    <PortalPage area="agenda">
      {async ({ membership }: { membership: Membership }) => (
        <AgendaContent membership={membership} params={params} />
      )}
    </PortalPage>
  );
}

interface AgendaContentProps {
  membership: Membership;
  params: AgendaSearchParams;
}

async function AgendaContent({ membership, params }: AgendaContentProps) {
  const tenantId = membership.tenantId;

  const [services, settings] = await Promise.all([
    listActiveServices(tenantId),
    getTenantSchedulingSettings(tenantId),
  ]);

  if (!settings) {
    return (
      <section className={styles.page}>
        <h1>Agenda</h1>
        <ErrorState description="As configurações da empresa não foram encontradas. Fale com a administração." />
      </section>
    );
  }

  // Escopo por papel (issue #11, US4): o profissional vê e opera apenas a
  // própria agenda — o id vem do vínculo e `?profissional` forjado é ignorado
  // no servidor (sem vazamento cross-professional).
  const scope = resolveAgendaScope(
    membership.role,
    membership.professionalId,
    singleParam(params.profissional),
  );

  if (scope.unlinked) {
    return (
      <section className={styles.page}>
        <h1>Agenda</h1>
        <ErrorState
          title="Sua conta não está vinculada a um profissional"
          description="Peça a um administrador da empresa para vincular seu login a um profissional da equipe (área Equipe)."
        />
      </section>
    );
  }

  // Parâmetros validados contra o catálogo: id forjado no filtro nunca
  // chega ao motor (o banco também valida, aqui é UX).
  const requestedServiceId = singleParam(params.servico);
  const service = services.find((entry) => entry.id === requestedServiceId) ?? null;

  const professionals = service
    ? await listProfessionalsForService(tenantId, service.id)
    : [];
  const professional =
    scope.professionalId && professionals.find((entry) => entry.id === scope.professionalId)
      ? professionals.find((entry) => entry.id === scope.professionalId)!
      : null;

  return (
    <section className={styles.page}>
      <h1>{scope.forced ? "Sua agenda" : "Agenda"}</h1>
      <p className={styles.intro}>
        {scope.forced
          ? "Seus horários efetivamente disponíveis, calculados no expediente da empresa ativa."
          : "Horários efetivamente disponíveis, calculados no expediente da empresa ativa — descontando pausas, folgas, bloqueios e reservas."}
      </p>

      <form method="get" className={styles.filters}>
        <div className={styles.field}>
          <label htmlFor="filtro-servico">Serviço</label>
          <select
            id="filtro-servico"
            name="servico"
            defaultValue={service?.id ?? ""}
            className={styles.select}
          >
            <option value="">Selecione um serviço…</option>
            {services.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} · {entry.durationMinutes} min
              </option>
            ))}
          </select>
        </div>

        {service && membership.role !== "professional" ? (
          <div className={styles.field}>
            <label htmlFor="filtro-profissional">Profissional</label>
            <select
              id="filtro-profissional"
              name="profissional"
              defaultValue={professional?.id ?? ""}
              className={styles.select}
            >
              <option value="">Todos os profissionais</option>
              {professionals.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <button type="submit" className={styles.submit}>
          Ver horários
        </button>
      </form>

      {!service ? (
        <EmptyState
          title="Escolha um serviço"
          description="Selecione um serviço acima para ver os horários efetivamente disponíveis."
        >
          <ul>
            <li>Cadastre serviços na área Serviços, se o catálogo estiver vazio.</li>
            <li>Defina o expediente dos profissionais na área Expediente.</li>
          </ul>
        </EmptyState>
      ) : (
        <Suspense fallback={<LoadingState label="Calculando horários…" />}>
          <SlotsSection
            tenantId={membership.tenantId}
            serviceId={service.id}
            // Papel professional: id do vínculo, mesmo que não apareça na lista
            // de habilitações do serviço (slots próprios, sem nome duplicado).
            professionalId={scope.forced ? scope.professionalId : (professional?.id ?? null)}
            showProfessionalName={!professional}
            professionals={professionals}
            settings={settings}
          />
        </Suspense>
      )}
    </section>
  );
}

interface SlotsSectionProps {
  tenantId: string;
  serviceId: string;
  professionalId: string | null;
  showProfessionalName: boolean;
  professionals: ProfessionalSummary[];
  settings: NonNullable<Awaited<ReturnType<typeof getTenantSchedulingSettings>>>;
}

async function SlotsSection({
  tenantId,
  serviceId,
  professionalId,
  showProfessionalName,
  professionals,
  settings,
}: SlotsSectionProps) {
  const result = await listAvailableSlots({
    tenantId,
    serviceId,
    ...(professionalId ? { professionalId } : {}),
  });

  if (!result.ok) {
    return <ErrorState title="Não foi possível carregar os horários" description={result.message} />;
  }

  const days = groupSlotsByLocalDay(result.slots, settings.timezone);

  if (days.length === 0) {
    return (
      <EmptyState
        title="Nenhum horário disponível"
        description={`Sem horários livres nos próximos ${settings.maxHorizonDays} dias. Reserve bloqueios e folgas podem estar ocupando o expediente, ou a duração do serviço não cabe nas janelas.`}
      >
        <ul>
          <li>Confira o expediente semanal do profissional (área Expediente).</li>
          <li>Verifique pausas, bloqueios e reservas ativas no período.</li>
        </ul>
      </EmptyState>
    );
  }

  return <DayGroups days={days} showProfessionalName={showProfessionalName} professionals={professionals} />;
}

interface DayGroupsProps {
  days: LocalDayGroup[];
  showProfessionalName: boolean;
  professionals: ProfessionalSummary[];
}

function DayGroups({ days, showProfessionalName, professionals }: DayGroupsProps) {
  const namesById = new Map(professionals.map((entry) => [entry.id, entry.name]));
  const numberFormatter = new Intl.NumberFormat("pt-BR");

  return (
    <ol className={styles.dayList}>
      {days.map((day) => (
        <li key={day.key} className={styles.dayGroup}>
          <header className={styles.dayHeader}>
            <h2 className={styles.dayTitle}>{day.label}</h2>
            <span className={styles.dayCount}>
              {numberFormatter.format(day.slots.length)}
              {day.slots.length === 1 ? " horário" : " horários"}
            </span>
          </header>
          <ul className={styles.slotList}>
            {day.slots.map((slot) => {
              const name = showProfessionalName ? namesById.get(slot.professionalId) : null;
              return (
                <li key={`${slot.startsAt}·${slot.professionalId}`}>
                  <span className={styles.slotChip}>
                    <time className={styles.slotTime} dateTime={slot.startsAt}>
                      {formatSlotRange(slot, day.timeZone)}
                    </time>
                    {name ? <span className={styles.slotPro}>{name}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

interface LocalDayGroup {
  /** Chave ISO do dia local (YYYY-MM-DD) — estável e ordenável. */
  key: string;
  /** Rótulo no fuso da empresa: "seg., 4 de jan." */
  label: string;
  timeZone: string;
  slots: SlotDTO[];
}

/** Agrupa slots por dia local da empresa; a RPC já devolve por starts_at. */
function groupSlotsByLocalDay(slots: readonly SlotDTO[], timeZone: string): LocalDayGroup[] {
  const keyFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const labelFormatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  });

  const groups = new Map<string, LocalDayGroup>();
  for (const slot of slots) {
    const key = keyFormatter.format(new Date(slot.startsAt));
    let group = groups.get(key);
    if (!group) {
      group = { key, label: labelFormatter.format(new Date(slot.startsAt)), timeZone, slots: [] };
      groups.set(key, group);
    }
    group.slots.push(slot);
  }

  return [...groups.values()];
}

/** Faixa "início–fim" do slot no fuso da empresa. */
function formatSlotRange(slot: SlotDTO, timeZone: string): ReactNode {
  const formatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  try {
    return formatter.formatRange(new Date(slot.startsAt), new Date(slot.endsAt));
  } catch {
    return formatter.format(new Date(slot.startsAt));
  }
}

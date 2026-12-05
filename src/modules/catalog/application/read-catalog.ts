// Application — leituras mínimas do catálogo para o motor de disponibilidade
// e a página /portal/agenda (issue #7). Apenas SELECT; RLS confina cada
// leitura à(s) empresa(s) do usuário logado. Falha de infraestrutura é
// exceção com contexto (padrão do módulo auth); erros de negócio do motor
// de slots ficam no módulo scheduling.
//
// Nota de tipagem: o parser de tipos do `.select()` do supabase-js 2.119
// (strict select-query parser) degrada para `never` com subsets de Database
// escritos à mão — a biblioteca é validada contra tipos gerados completos.
// O cast na fronteira reafirma o shape da linha; o contrato real é RLS +
// mapeamento para DTO + testes (tests/catalog-reads.test.ts).
import type {
  ProfessionalRow,
  ProfessionalServiceRow,
  ServiceRow,
  TenantSettingsRow,
} from "../infrastructure/database.types";
import type {
  ProfessionalSummary,
  ServiceSummary,
  TenantSchedulingSettings,
} from "../domain/catalog";
import { createCatalogClient } from "../infrastructure/catalog-gateway";

/** Resultado de leitura reafirmado na fronteira (ver nota de tipagem acima). */
interface ReadResult<Row> {
  data: Row[] | null;
  error: { message: string } | null;
}

interface SingleReadResult<Row> {
  data: Row | null;
  error: { message: string } | null;
}

/** Serviços ativos da empresa, em ordem alfabética (arquivados fora). */
export async function listActiveServices(tenantId: string): Promise<ServiceSummary[]> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .select("id, name, duration_minutes, price_cents")
    .eq("tenant_id", tenantId)
    .is("archived_at", null)
    .order("name")) as unknown as ReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível carregar o catálogo de serviços: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    durationMinutes: row.duration_minutes,
    priceCents: Number(row.price_cents),
  }));
}

/**
 * Profissionais ativos habilitados para o serviço (duas leituras: vínculos
 * e profissionais — embutir por FK composta no PostgREST é frágil).
 */
export async function listProfessionalsForService(
  tenantId: string,
  serviceId: string,
): Promise<ProfessionalSummary[]> {
  const client = await createCatalogClient();

  const links = (await client
    .from("professional_services")
    .select("professional_id")
    .eq("tenant_id", tenantId)
    .eq("service_id", serviceId)) as unknown as ReadResult<ProfessionalServiceRow>;
  if (links.error) {
    throw new Error(`Não foi possível carregar as habilitações: ${links.error.message}`);
  }

  const professionalIds = (links.data ?? []).map((row) => row.professional_id);
  if (professionalIds.length === 0) return [];

  const { data, error } = (await client
    .from("professionals")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .in("id", professionalIds)
    .eq("active", true)
    .order("name")) as unknown as ReadResult<ProfessionalRow>;

  if (error) {
    throw new Error(`Não foi possível carregar a equipe: ${error.message}`);
  }
  return (data ?? []).map((row) => ({ id: row.id, name: row.name }));
}

/**
 * Fuso e políticas de oferta da empresa — a página exibe os slots no fuso do
 * tenant (server-side, Intl) independentemente do fuso do browser.
 */
export async function getTenantSchedulingSettings(
  tenantId: string,
): Promise<TenantSchedulingSettings | null> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("tenants")
    .select("timezone, slot_step_minutes, min_advance_minutes, max_horizon_days")
    .eq("id", tenantId)
    .maybeSingle()) as unknown as SingleReadResult<TenantSettingsRow>;

  if (error) {
    throw new Error(`Não foi possível carregar as configurações da empresa: ${error.message}`);
  }
  if (!data) return null;

  return {
    timezone: data.timezone,
    slotStepMinutes: data.slot_step_minutes,
    minAdvanceMinutes: data.min_advance_minutes,
    maxHorizonDays: data.max_horizon_days,
  };
}

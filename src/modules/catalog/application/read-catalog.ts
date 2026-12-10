// Application — leituras do catálogo: mínimas para o motor de disponibilidade
// e página /portal/agenda (issue #7) e de gestão para /portal/servicos
// (issue #9). Apenas SELECT; RLS confina cada leitura à(s) empresa(s) do
// usuário logado. Falha de infraestrutura é exceção com contexto (padrão do
// módulo auth); erros de negócio do motor de slots ficam no módulo scheduling.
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
  ProfessionalAdminSummary,
  ProfessionalSummary,
  ServiceAdminSummary,
  ServiceDetail,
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

// ---------------------------------------------------------------------------
// Gestão do catálogo (issue #9) — leituras da área /portal/servicos
// ---------------------------------------------------------------------------

/** Todos os serviços da empresa (ativos e arquivados), em ordem alfabética. */
export async function listServicesForManagement(tenantId: string): Promise<ServiceAdminSummary[]> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .select("id, tenant_id, name, description, duration_minutes, price_cents, archived_at")
    .eq("tenant_id", tenantId)
    .order("name")) as unknown as ReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível carregar o catálogo de serviços: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    durationMinutes: row.duration_minutes,
    priceCents: Number(row.price_cents),
    archivedAt: row.archived_at,
  }));
}

/** Serviço completo (com habilitações vigentes) ou null se não existir na empresa. */
export async function getServiceDetail(tenantId: string, serviceId: string): Promise<ServiceDetail | null> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .select("id, tenant_id, name, description, duration_minutes, price_cents, archived_at")
    .eq("tenant_id", tenantId)
    .eq("id", serviceId)
    .maybeSingle()) as unknown as SingleReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível carregar o serviço: ${error.message}`);
  }
  if (!data) return null;

  const links = (await client
    .from("professional_services")
    .select("professional_id")
    .eq("tenant_id", tenantId)
    .eq("service_id", serviceId)) as unknown as ReadResult<ProfessionalServiceRow>;
  if (links.error) {
    throw new Error(`Não foi possível carregar as habilitações: ${links.error.message}`);
  }

  return {
    id: data.id,
    name: data.name,
    description: data.description,
    durationMinutes: data.duration_minutes,
    priceCents: Number(data.price_cents),
    archivedAt: data.archived_at,
    enabledProfessionalIds: (links.data ?? []).map((row) => row.professional_id),
  };
}

/** Profissionais ativos da empresa, em ordem alfabética (opções do form). */
export async function listTenantProfessionals(tenantId: string): Promise<ProfessionalSummary[]> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("professionals")
    .select("id, tenant_id, name, active")
    .eq("tenant_id", tenantId)
    .eq("active", true)
    .order("name")) as unknown as ReadResult<ProfessionalRow>;

  if (error) {
    throw new Error(`Não foi possível carregar a equipe: ${error.message}`);
  }
  return (data ?? []).map((row) => ({ id: row.id, name: row.name }));
}

/** Linha do RPC de vínculos (issue #11, T1). */
interface ProfessionalMembershipRow {
  professional_id: string;
  user_id: string;
  email: string | null;
}

/**
 * Profissionais da empresa (ativos e inativos), para a área Equipe. Com
 * `includeLinkedEmails` (padrão — admin) cruza o e-mail do login vinculado via
 * RPC SECURITY DEFINER list_professional_memberships, admin-only no banco.
 * Recepção lê a lista sem dados de vínculo (skip do RPC — o banco rejeitaria
 * com 'assert_tenant_role'): null é "não consultado", a UI omite a linha.
 */
export interface ProfessionalManagementOptions {
  /** Admin lê os e-mails dos vínculos; recepção opta por false. */
  includeLinkedEmails?: boolean;
}

export async function listProfessionalsForManagement(
  tenantId: string,
  options: ProfessionalManagementOptions = {},
): Promise<ProfessionalAdminSummary[]> {
  const includeLinkedEmails = options.includeLinkedEmails ?? true;
  const client = await createCatalogClient();

  const { data, error } = (await client
    .from("professionals")
    .select("id, tenant_id, name, active")
    .eq("tenant_id", tenantId)
    .order("name")) as unknown as ReadResult<ProfessionalRow>;
  if (error) {
    throw new Error(`Não foi possível carregar a equipe: ${error.message}`);
  }

  const asSummary = (linkedUserEmail: string | null): ((row: ProfessionalRow) => ProfessionalAdminSummary) =>
    (row) => ({
      id: row.id,
      name: row.name,
      active: row.active,
      linkedUserEmail,
    });

  if (!includeLinkedEmails) {
    return (data ?? []).map(asSummary(null));
  }

  const links = (await client.rpc("list_professional_memberships", {
    p_tenant_id: tenantId,
  })) as unknown as {
    data: ProfessionalMembershipRow[] | null;
    error: { message: string } | null;
  };
  if (links.error) {
    throw new Error(`Não foi possível carregar os vínculos da equipe: ${links.error.message}`);
  }

  const emailByProfessionalId = new Map(
    (links.data ?? []).map((row) => [row.professional_id, row.email]),
  );
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    active: row.active,
    linkedUserEmail: emailByProfessionalId.get(row.id) ?? null,
  }));
}

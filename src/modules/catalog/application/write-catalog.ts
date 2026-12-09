// Application — escritas e leituras de gestão do catálogo (issue #9).
// Todas as escritas filtram por `tenant_id` (defesa além do RLS) e lançam
// exceção com contexto em falha de infraestrutura. Linhas são mapeadas para
// DTOs puros; nada de tipos do supabase-js vaza desta camada.
import type {
  ProfessionalRow,
  ProfessionalServiceRow,
  ServiceRow,
} from "../infrastructure/database.types";
import type { ProfessionalSummary } from "../domain/catalog";
import type { ServiceDraft } from "../domain/service";
import { createCatalogClient } from "../infrastructure/catalog-gateway";

/** Resultado de leitura reafirmado na fronteira. */
interface ReadResult<Row> {
  data: Row[] | null;
  error: { message: string } | null;
}

interface SingleReadResult<Row> {
  data: Row | null;
  error: { message: string } | null;
}

/** Serviço da empresa visível na gestão (ativo ou arquivado). */
export interface ManagedService {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number;
  archivedAt: string | null;
}

/** Cria um serviço a partir de draft já validado no domínio. */
export async function createService(
  tenantId: string,
  draft: ServiceDraft,
): Promise<{ id: string; name: string; durationMinutes: number; priceCents: number }> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .insert({
      tenant_id: tenantId,
      name: draft.name,
      description: draft.description,
      duration_minutes: draft.durationMinutes,
      price_cents: draft.priceCents,
    } as never)
    .select("id, name, duration_minutes, price_cents")
    .single()) as unknown as SingleReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível criar o serviço: ${error.message}`);
  }
  if (!data) {
    throw new Error("Não foi possível criar o serviço: o banco não devolveu a linha.");
  }
  return {
    id: data.id,
    name: data.name,
    durationMinutes: data.duration_minutes,
    priceCents: Number(data.price_cents),
  };
}

/** Atualiza um serviço da empresa. Zero linhas atingidas → serviço não encontrado (outra empresa ou inexistente). */
export async function updateService(
  tenantId: string,
  serviceId: string,
  draft: ServiceDraft,
): Promise<{ id: string; name: string; durationMinutes: number; priceCents: number }> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .update({
      name: draft.name,
      description: draft.description,
      duration_minutes: draft.durationMinutes,
      price_cents: draft.priceCents,
    } as never)
    .eq("id", serviceId)
    .eq("tenant_id", tenantId)
    .select("id, name, duration_minutes, price_cents")
    .single()) as unknown as SingleReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível atualizar o serviço: ${error.message}`);
  }
  if (!data) {
    throw new Error("Serviço não encontrado.");
  }
  return {
    id: data.id,
    name: data.name,
    durationMinutes: data.duration_minutes,
    priceCents: Number(data.price_cents),
  };
}

/** Arquiva (archived_at preenchido) ou restaura (null) um serviço da empresa. */
export async function setServiceArchived(
  tenantId: string,
  serviceId: string,
  archived: boolean,
): Promise<void> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .update({ archived_at: archived ? new Date().toISOString() : null } as never)
    .eq("id", serviceId)
    .eq("tenant_id", tenantId)
    .select("id")
    .maybeSingle()) as unknown as SingleReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível ${archived ? "arquivar" : "restaurar"} o serviço: ${error.message}`);
  }
  if (!data) {
    throw new Error("Serviço não encontrado.");
  }
}

/** Sincroniza os vínculos profissionais do serviço: insere os faltantes e remove os excedentes. */
export async function setServiceProfessionals(
  tenantId: string,
  serviceId: string,
  professionalIds: string[],
): Promise<void> {
  const client = await createCatalogClient();

  const { data: current, error: linksError } = (await client
    .from("professional_services")
    .select("professional_id")
    .eq("tenant_id", tenantId)
    .eq("service_id", serviceId)) as unknown as ReadResult<ProfessionalServiceRow>;

  if (linksError) {
    throw new Error(`Não foi possível carregar as habilitações atuais: ${linksError.message}`);
  }

  const currentIds = new Set((current ?? []).map((row) => row.professional_id));
  const targets = new Set(professionalIds);
  const toAdd = professionalIds.filter((id) => !currentIds.has(id));
  const toRemove = [...currentIds].filter((id) => !targets.has(id));

  for (const professionalId of toAdd) {
    const { error } = await client
      .from("professional_services")
      .insert({ tenant_id: tenantId, professional_id: professionalId, service_id: serviceId } as never);
    if (error) {
      throw new Error(`Não foi possível habilitar o profissional para o serviço: ${error.message}`);
    }
  }

  for (const professionalId of toRemove) {
    const { error } = await client
      .from("professional_services")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("service_id", serviceId)
      .eq("professional_id", professionalId);
    if (error) {
      throw new Error(`Não foi possível desabilitar o profissional do serviço: ${error.message}`);
    }
  }
}

/** Serviços da empresa, ativos e arquivados, em ordem alfabética. */
export async function listManagedServices(tenantId: string): Promise<ManagedService[]> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("services")
    .select("id, name, description, duration_minutes, price_cents, archived_at")
    .eq("tenant_id", tenantId)
    .order("name")) as unknown as ReadResult<ServiceRow>;

  if (error) {
    throw new Error(`Não foi possível carregar os serviços da empresa: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    durationMinutes: row.duration_minutes,
    priceCents: Number(row.price_cents),
    archivedAt: row.archived_at ?? null,
  }));
}

/** Profissionais ativos da empresa, em ordem alfabética. */
export async function listTenantProfessionals(tenantId: string): Promise<ProfessionalSummary[]> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("professionals")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .eq("active", true)
    .order("name")) as unknown as ReadResult<ProfessionalRow>;

  if (error) {
    throw new Error(`Não foi possível carregar os profissionais da empresa: ${error.message}`);
  }
  return (data ?? []).map((row) => ({ id: row.id, name: row.name }));
}

/** Vínculos serviço → profissionais da empresa, agrupados por id do serviço. */
export async function listServiceProfessionalLinks(
  tenantId: string,
): Promise<Record<string, string[]>> {
  const client = await createCatalogClient();
  const { data, error } = (await client
    .from("professional_services")
    .select("service_id, professional_id")
    .eq("tenant_id", tenantId)) as unknown as ReadResult<ProfessionalServiceRow>;

  if (error) {
    throw new Error(`Não foi possível carregar as habilitações de serviços: ${error.message}`);
  }
  const links: Record<string, string[]> = {};
  for (const row of data ?? []) {
    (links[row.service_id] ??= []).push(row.professional_id);
  }
  return links;
}

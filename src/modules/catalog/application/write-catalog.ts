// Application — escritas de gestão do catálogo (issue #9, T3). Sem DELETE em
// services (arquivar é update de archived_at; histórico de reservas preservado
// por snapshot). `archived_at` só muda via archiveService/restoreService.
// As policies services_insert/update_front e professional_services_* já
// concedem admin/recepção no banco (RLS é a verdade; aqui é camada de app).
import type { ServiceInsert, ServiceUpdate } from "../infrastructure/database.types";
import { ServiceStateError, type ServiceInput } from "../domain/catalog";
import { createCatalogClient } from "../infrastructure/catalog-gateway";

interface WriteResult {
  error: { message: string } | null;
}

interface SingleReadResult<Row> {
  data: Row | null;
  error: { message: string } | null;
}

interface ArchivedAtRow {
  archived_at: string | null;
}

/** Cria o serviço na empresa e devolve o id gerado no cliente. */
export async function createService(tenantId: string, input: ServiceInput): Promise<string> {
  const id = crypto.randomUUID();
  const client = await createCatalogClient();

  const payload: ServiceInsert = {
    id,
    tenant_id: tenantId,
    name: input.name,
    description: input.description,
    duration_minutes: input.durationMinutes,
    price_cents: input.priceCents,
  };

  const { error } = (await client.from("services").insert(payload)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível criar o serviço: ${error.message}`);
  }
  return id;
}

/**
 * Atualiza um serviço ativo. Serviço arquivado é erro de negócio (edição
 * exige restaurar) e serviço inexistente na empresa é rejeitado — o id é
 * sempre confinado ao tenant na consulta e no update.
 */
export async function updateService(tenantId: string, serviceId: string, input: ServiceInput): Promise<void> {
  const client = await createCatalogClient();

  const current = (await client
    .from("services")
    .select("archived_at")
    .eq("tenant_id", tenantId)
    .eq("id", serviceId)
    .maybeSingle()) as unknown as SingleReadResult<ArchivedAtRow>;

  if (current.error) {
    throw new Error(`Não foi possível carregar o serviço: ${current.error.message}`);
  }
  if (!current.data) {
    throw new ServiceStateError(
      "Serviço não encontrado nesta empresa. Ele pode ter sido movido — volte à lista de serviços.",
    );
  }
  if (current.data.archived_at !== null) {
    throw new ServiceStateError(
      "Este serviço está arquivado. Restaure-o na lista de serviços para poder editar.",
    );
  }

  const payload: ServiceUpdate = {
    name: input.name,
    description: input.description,
    duration_minutes: input.durationMinutes,
    price_cents: input.priceCents,
  };

  const { error } = (await client
    .from("services")
    .update(payload)
    .eq("tenant_id", tenantId)
    .eq("id", serviceId)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível salvar o serviço: ${error.message}`);
  }
}

/** Arquiva o serviço (sai da lista ativa e da agenda; reservas mantêm snapshot). Idempotente. */
export async function archiveService(tenantId: string, serviceId: string): Promise<void> {
  const client = await createCatalogClient();
  const { error } = (await client
    .from("services")
    .update({ archived_at: new Date().toISOString() })
    .eq("tenant_id", tenantId)
    .eq("id", serviceId)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível arquivar o serviço: ${error.message}`);
  }
}

/** Torna o serviço ativo de novo; vínculos de habilitações anteriores ficam preservados. Idempotente. */
export async function restoreService(tenantId: string, serviceId: string): Promise<void> {
  const client = await createCatalogClient();
  const { error } = (await client
    .from("services")
    .update({ archived_at: null })
    .eq("tenant_id", tenantId)
    .eq("id", serviceId)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível restaurar o serviço: ${error.message}`);
  }
}

/**
 * Substitui o conjunto de habilitações do serviço em 1 round-trip transacional
 * (RPC security invoker da T4 — RLS e FKs compostas continuam validando).
 */
export async function setServiceProfessionals(
  tenantId: string,
  serviceId: string,
  professionalIds: readonly string[],
): Promise<void> {
  const client = await createCatalogClient();
  const { error } = (await client.rpc("set_service_professionals", {
    p_tenant_id: tenantId,
    p_service_id: serviceId,
    p_professional_ids: [...professionalIds],
  })) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível salvar as habilitações: ${error.message}`);
  }
}

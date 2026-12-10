// Application — escritas de gestão do catálogo (issues #9 e #11). Sem DELETE
// em services (arquivar é update de archived_at; histórico de reservas
// preservado por snapshot) nem em professionals (desativar é update de
// active para false; reservas e habilitações preservados — soft-disable).
// `archived_at` só muda via archiveService/restoreService. As policies
// services_insert/update_front, professionals_insert/update_admin e
// professional_services_* já concedem os papéis no banco (RLS é a verdade;
// aqui é camada de app).
import type {
  ProfessionalInsert,
  ProfessionalUpdate,
  ServiceInsert,
  ServiceUpdate,
} from "../infrastructure/database.types";
import {
  ProfessionalStateError,
  ServiceStateError,
  type ProfessionalInput,
  type ServiceInput,
} from "../domain/catalog";
import { createCatalogClient } from "../infrastructure/catalog-gateway";

/** `code` traz o SQLSTATE do PostgREST (ex.: P0002, 23505) para traduzir
 * erros orientados das RPCs de vínculo sem vazar detalhes do banco. */
interface WriteResult {
  error: { message: string; code?: string } | null;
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

// ---------------------------------------------------------------------------
// Profissionais (issue #11) — CRUD admin; desativar é soft-disable
// ---------------------------------------------------------------------------

/** Erros orientados do banco (mensagem autoral, SQLSTATE conhecido). */
function orientedMembershipError(error: { message: string; code?: string }): boolean {
  return error.code === "P0002" || error.code === "23505";
}

/** Cria o profissional da agenda (ativo por padrão) e devolve o id gerado. */
export async function createProfessional(tenantId: string, input: ProfessionalInput): Promise<string> {
  const id = crypto.randomUUID();
  const client = await createCatalogClient();

  const payload: ProfessionalInsert = {
    id,
    tenant_id: tenantId,
    name: input.name,
  };

  const { error } = (await client.from("professionals").insert(payload)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível criar o profissional: ${error.message}`);
  }
  return id;
}

/**
 * Renomeia o profissional. Id inexistente na empresa é erro de negócio
 * (ProfessionalStateError) — nunca update mudo.
 */
export async function updateProfessional(
  tenantId: string,
  professionalId: string,
  input: ProfessionalInput,
): Promise<void> {
  const client = await createCatalogClient();

  const current = (await client
    .from("professionals")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("id", professionalId)
    .maybeSingle()) as unknown as SingleReadResult<{ id: string }>;

  if (current.error) {
    throw new Error(`Não foi possível carregar o profissional: ${current.error.message}`);
  }
  if (!current.data) {
    throw new ProfessionalStateError(
      "Profissional não encontrado nesta empresa. Atualize a lista e tente de novo.",
    );
  }

  const payload: ProfessionalUpdate = { name: input.name };
  const { error } = (await client
    .from("professionals")
    .update(payload)
    .eq("tenant_id", tenantId)
    .eq("id", professionalId)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível salvar o profissional: ${error.message}`);
  }
}

/** Ativa/desativa o profissional (idempotente). Desativar tira da agenda e das
 * opções de habilitação sem apagar nada — reservas e vínculos preservados. */
export async function setProfessionalActive(
  tenantId: string,
  professionalId: string,
  active: boolean,
): Promise<void> {
  const client = await createCatalogClient();
  const { error } = (await client
    .from("professionals")
    .update({ active })
    .eq("tenant_id", tenantId)
    .eq("id", professionalId)) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível atualizar o status do profissional: ${error.message}`);
  }
}

/**
 * Vincula uma conta Auth EXISTENTE (por e-mail) como login do profissional —
 * RPC SECURITY DEFINER link_professional_membership (valida admin no banco).
 * E-mail sem conta/duplicidade chegam como ProfessionalStateError orientada.
 */
export async function linkProfessionalMembership(
  tenantId: string,
  professionalId: string,
  email: string,
): Promise<void> {
  const client = await createCatalogClient();
  const { error } = (await client.rpc("link_professional_membership", {
    p_tenant_id: tenantId,
    p_professional_id: professionalId,
    p_email: email,
  })) as unknown as WriteResult;
  if (error) {
    if (orientedMembershipError(error)) {
      throw new ProfessionalStateError(error.message);
    }
    throw new Error(`Não foi possível vincular a conta: ${error.message}`);
  }
}

/** Remove o login do profissional (idempotente): o profissional permanece na
 * agenda; a conta perde o acesso ao portal daquela empresa. */
export async function unlinkProfessionalMembership(
  tenantId: string,
  professionalId: string,
): Promise<void> {
  const client = await createCatalogClient();
  const { error } = (await client.rpc("unlink_professional_membership", {
    p_tenant_id: tenantId,
    p_professional_id: professionalId,
  })) as unknown as WriteResult;
  if (error) {
    throw new Error(`Não foi possível desvincular a conta: ${error.message}`);
  }
}

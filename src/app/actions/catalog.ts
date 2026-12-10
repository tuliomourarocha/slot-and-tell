"use server";

// Actions de gestão do catálogo de serviços (issue #9). Guarda servidor em
// camada (sessão → vínculo ativo → matriz D3 via canAccessArea) e validação
// pura antes de qualquer escrita — o banco revalida por RLS (defesa em camada;
// papel sem permissão devolve erro e nunca muta). Erros de validação voltam
// por useActionState com os valores ecoados; sucesso redireciona (padrão
// signOutAction/selectActiveTenantAction). Mensagens de falha de escrita são
// genéricas: nada de SQLSTATE ou detalhes de RLS vaza para a UI.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  canAccessArea,
  getActiveMembership,
  getSession,
  listMemberships,
} from "@/modules/auth";

import {
  archiveService,
  createService,
  parseServiceInput,
  restoreService,
  ServiceStateError,
  setServiceProfessionals,
  updateService,
} from "@/modules/catalog";
import type { ServiceFieldErrors, ServiceFormRaw } from "@/modules/catalog";

export interface ServiceFormValues {
  name: string;
  description: string;
  durationMinutes: string;
  price: string;
}

export interface ServiceFormState {
  error: string | null;
  errors: ServiceFieldErrors;
  /** Valores digitados, ecoados para re-render (métrica: nada se perde). */
  values: ServiceFormValues;
}

const FORBIDDEN_ERROR =
  "Seu papel não permite gerenciar os serviços desta empresa. Peça acesso a um administrador.";
const GENERIC_WRITE_ERROR = "Não foi possível salvar o serviço agora. Tente novamente em instantes.";

/** Guarda de papel da área Serviços. null → papel sem permissão (erro, sem mutação). */
async function resolveCatalogAccess(): Promise<{ tenantId: string } | null> {
  const session = await getSession();
  if (!session) redirect("/login");

  const memberships = await listMemberships();
  const active = await getActiveMembership(memberships);
  if (!active) redirect("/portal/selecionar-empresa");

  if (!canAccessArea(active.role, "servicos")) return null;
  return { tenantId: active.tenantId };
}

function readRawForm(formData: FormData): { raw: ServiceFormRaw; values: ServiceFormValues } {
  const name = String(formData.get("name") ?? "");
  const description = String(formData.get("description") ?? "");
  const durationMinutes = String(formData.get("durationMinutes") ?? "");
  const price = String(formData.get("price") ?? "");
  return {
    raw: { name, description, durationMinutes, price },
    values: { name, description, durationMinutes, price },
  };
}

/** ids marcados no fieldset de habilitações (checkboxes de mesmo name). */
function readProfessionalIds(formData: FormData): string[] {
  return formData
    .getAll("habilitacoes")
    .map(String)
    .filter((id) => id.length > 0);
}

function stateWithError(values: ServiceFormValues, error: string): ServiceFormState {
  return { error, errors: {}, values };
}

/** Cria serviço + habilitações. Dados inválidos nunca chegam ao Supabase. */
export async function createServiceAction(
  _prev: ServiceFormState,
  formData: FormData,
): Promise<ServiceFormState> {
  const access = await resolveCatalogAccess();
  const { raw, values } = readRawForm(formData);
  if (!access) return stateWithError(values, FORBIDDEN_ERROR);

  const parsed = parseServiceInput(raw);
  if (!parsed.ok) {
    return { error: null, errors: parsed.errors, values };
  }

  const serviceId = await createService(access.tenantId, parsed.value);

  try {
    await setServiceProfessionals(access.tenantId, serviceId, readProfessionalIds(formData));
  } catch (error) {
    console.error("catalog · habilitações não salvas na criação", error);
    // Serviço já criado: leva direto à edição para completar as habilitações
    // (nova submissão do form criaria um serviço duplicado).
    redirect(`/portal/servicos/${serviceId}?aviso=habilitacoes`);
  }

  revalidatePath("/portal/servicos");
  redirect("/portal/servicos");
}

/** Atualiza serviço ativo + habilitações. Arquivado vira erro de negócio. */
export async function updateServiceAction(
  _prev: ServiceFormState,
  formData: FormData,
): Promise<ServiceFormState> {
  const access = await resolveCatalogAccess();
  const { raw, values } = readRawForm(formData);
  if (!access) return stateWithError(values, FORBIDDEN_ERROR);

  const parsed = parseServiceInput(raw);
  if (!parsed.ok) {
    return { error: null, errors: parsed.errors, values };
  }

  const serviceId = String(formData.get("serviceId") ?? "");

  try {
    await updateService(access.tenantId, serviceId, parsed.value);
  } catch (error) {
    if (error instanceof ServiceStateError) {
      return stateWithError(values, error.message);
    }
    console.error("catalog · falha ao salvar serviço", error);
    return stateWithError(values, GENERIC_WRITE_ERROR);
  }

  try {
    await setServiceProfessionals(access.tenantId, serviceId, readProfessionalIds(formData));
  } catch (error) {
    console.error("catalog · falha ao salvar habilitações", error);
    // Campos do serviço foram salvos; nova submissão é segura (update idempotente).
    return stateWithError(
      values,
      "As alterações do serviço foram salvas, mas as habilitações não. Tente salvar de novo.",
    );
  }

  revalidatePath("/portal/servicos");
  redirect("/portal/servicos");
}

/** Arquivar: form action direta (padrão signOutAction); reversível por Restaurar. */
export async function archiveServiceAction(formData: FormData): Promise<void> {
  const access = await resolveCatalogAccess();
  const serviceId = String(formData.get("serviceId") ?? "");
  if (!access || !serviceId) return;

  await archiveService(access.tenantId, serviceId);
  revalidatePath("/portal/servicos");
  redirect("/portal/servicos");
}

/** Restaurar: volta o serviço à lista ativa; habilitações anteriores ficam preservadas. */
export async function restoreServiceAction(formData: FormData): Promise<void> {
  const access = await resolveCatalogAccess();
  const serviceId = String(formData.get("serviceId") ?? "");
  if (!access || !serviceId) return;

  await restoreService(access.tenantId, serviceId);
  revalidatePath("/portal/servicos");
  redirect("/portal/servicos");
}

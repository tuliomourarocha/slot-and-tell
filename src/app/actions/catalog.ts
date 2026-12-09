"use server";

// Actions do catálogo de serviços (issue #9). Todas exigem sessão ativa e
// empresa ativa selecionada; validam a entrada no domínio antes de qualquer
// gravação; mensagens genéricas não vazam infraestrutura.
import { redirect } from "next/navigation";

import { revalidatePath } from "next/cache";

import {
  getActiveMembership,
  getSession,
  listMemberships,
} from "@/modules/auth";
import {
  createService,
  setServiceArchived,
  setServiceProfessionals,
  type ServiceDraft,
  updateService,
  parseServiceDraft,
  ServiceDraftError,
} from "@/modules/catalog";

export interface CatalogActionState {
  error: string | null;
}

// Mensagem única, sem expor a causa (validação vs banco vs permissão).
const GENERIC_ERROR = "Não foi possível completar a operação. Tente novamente.";

async function activeTenantId(): Promise<string> {
  const session = await getSession();
  if (!session) redirect("/login");
  const memberships = await listMemberships();
  const active = await getActiveMembership(memberships);
  if (!active) redirect("/portal/selecionar-empresa");
  return active.tenantId;
}

function draftFromFormData(formData: FormData): ServiceDraft {
  return parseServiceDraft({
    name: formData.get("name"),
    description: formData.get("description"),
    durationMinutes: formData.get("durationMinutes"),
    priceReais: formData.get("priceReais"),
  });
}

export async function createServiceAction(
  _prev: CatalogActionState,
  formData: FormData,
): Promise<CatalogActionState> {
  const tenantId = await activeTenantId();
  try {
    const draft = draftFromFormData(formData);
    await createService(tenantId, draft);
    revalidatePath("/portal/servicos");
    return { error: null };
  } catch (error) {
    if (error instanceof ServiceDraftError) return { error: error.message };
    return { error: GENERIC_ERROR };
  }
}

export async function updateServiceAction(
  _prev: CatalogActionState,
  formData: FormData,
): Promise<CatalogActionState> {
  const tenantId = await activeTenantId();
  const serviceId = String(formData.get("serviceId") ?? "");
  if (!serviceId) return { error: GENERIC_ERROR };
  try {
    const draft = draftFromFormData(formData);
    await updateService(tenantId, serviceId, draft);
    revalidatePath("/portal/servicos");
    return { error: null };
  } catch (error) {
    if (error instanceof ServiceDraftError) return { error: error.message };
    return { error: GENERIC_ERROR };
  }
}

export async function archiveServiceAction(
  _prev: CatalogActionState,
  formData: FormData,
): Promise<CatalogActionState> {
  const tenantId = await activeTenantId();
  const serviceId = String(formData.get("serviceId") ?? "");
  const archived = String(formData.get("archived") ?? "") === "true";
  if (!serviceId) return { error: GENERIC_ERROR };
  try {
    await setServiceArchived(tenantId, serviceId, archived);
    revalidatePath("/portal/servicos");
    return { error: null };
  } catch {
    return { error: GENERIC_ERROR };
  }
}

export async function updateProfessionalsAction(
  _prev: CatalogActionState,
  formData: FormData,
): Promise<CatalogActionState> {
  const tenantId = await activeTenantId();
  const serviceId = String(formData.get("serviceId") ?? "");
  const professionalIds = formData.getAll("professional").map((value) => String(value));
  if (!serviceId) return { error: GENERIC_ERROR };
  try {
    await setServiceProfessionals(tenantId, serviceId, professionalIds);
    revalidatePath("/portal/servicos");
    return { error: null };
  } catch (error) {
    if (error instanceof ServiceDraftError) return { error: error.message };
    return { error: GENERIC_ERROR };
  }
}

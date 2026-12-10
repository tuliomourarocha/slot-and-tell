// Server actions da área Equipe (issue #11, T3): CRUD de professionals e
// vínculo opcional com conta Auth via memberships (RPCs security definer).
// Guarda de papel: decidePortalAccess com requiredRoles ["admin"] — a área
// Equipe continua visível para recepção (leitura), mas só admin escreve; a
// RLS professionals_insert/update_admin é a última linha de defesa.
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  createProfessional,
  linkProfessionalMembership,
  parseProfessionalInput,
  ProfessionalStateError,
  setProfessionalActive,
  unlinkProfessionalMembership,
  updateProfessional,
} from "@/modules/catalog";
import {
  decidePortalAccess,
  getActiveMembership,
  getSession,
  listMemberships,
} from "@/modules/auth";

export interface ProfessionalFormValues {
  name: string;
}

export interface ProfessionalFormState {
  error: string | null;
  errors: { name?: string };
  /** Valores digitados, ecoados para re-render (métrica: nada se perde). */
  values: ProfessionalFormValues;
}

export interface LinkFormState {
  error: string | null;
  values: { email: string };
}

const FORBIDDEN_ERROR =
  "Seu papel não permite gerenciar a equipe desta empresa. Peça acesso a um administrador.";
const GENERIC_WRITE_ERROR = "Não foi possível salvar o profissional agora. Tente novamente em instantes.";
const GENERIC_LINK_ERROR = "Não foi possível vincular a conta agora. Tente novamente em instantes.";

// Regex módulo-level, criada uma vez; sem flag /g — sem lastIndex compartilhado.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_EMPTY = "Informe o e-mail da conta (ex.: nome@empresa.com).";
const EMAIL_INVALID = "E-mail inválido. Use o formato nome@empresa.com.";

function parseEmail(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const email = raw.trim();
  if (email.length === 0) return { ok: false, error: EMAIL_EMPTY };
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return { ok: false, error: EMAIL_INVALID };
  return { ok: true, value: email };
}

/**
 * Guarda de escrita da área Equipe. null → papel sem permissão (erro, sem
 * mutação). Reaproveita a decisão pura testada (decidePortalAccess) com a
 * empresa ativa já revalidada — mesmo fluxo de resolveCatalogAccess.
 */
async function resolveEquipeAccess(): Promise<{ tenantId: string } | null> {
  const session = await getSession();
  if (!session) redirect("/login");

  const memberships = await listMemberships();
  const active = await getActiveMembership(memberships);
  if (!active) redirect("/portal/selecionar-empresa");

  const decision = decidePortalAccess({
    session: { userId: session.id },
    memberships,
    cookieTenantId: active.tenantId,
    requiredRoles: ["admin"],
    areaId: "equipe",
  });
  return decision.status === "ok" ? { tenantId: decision.membership.tenantId } : null;
}

function professionalError(error: unknown, fallback: string): string {
  console.error("equipe · escrita falhou", error);
  if (error instanceof ProfessionalStateError) return error.message;
  return fallback;
}

/** Cria o profissional (ativo). Dados inválidos nunca chegam ao Supabase. */
export async function createProfessionalAction(
  _prev: ProfessionalFormState,
  formData: FormData,
): Promise<ProfessionalFormState> {
  const raw = String(formData.get("name") ?? "");
  const values = { name: raw };
  const access = await resolveEquipeAccess();
  if (!access) return { error: FORBIDDEN_ERROR, errors: {}, values };

  const parsed = parseProfessionalInput(raw);
  if (!parsed.ok) return { error: null, errors: parsed.errors, values };

  try {
    await createProfessional(access.tenantId, parsed.value);
  } catch (error) {
    return { error: professionalError(error, GENERIC_WRITE_ERROR), errors: {}, values };
  }

  revalidatePath("/portal/equipe");
  redirect("/portal/equipe");
}

/** Renomeia o profissional. Id de outra empresa nunca atualiza (eq tenant). */
export async function updateProfessionalAction(
  _prev: ProfessionalFormState,
  formData: FormData,
): Promise<ProfessionalFormState> {
  const raw = String(formData.get("name") ?? "");
  const professionalId = String(formData.get("professionalId") ?? "");
  const values = { name: raw };
  const access = await resolveEquipeAccess();
  if (!access) return { error: FORBIDDEN_ERROR, errors: {}, values };

  const parsed = parseProfessionalInput(raw);
  if (!parsed.ok) return { error: null, errors: parsed.errors, values };

  try {
    await updateProfessional(access.tenantId, professionalId, parsed.value);
  } catch (error) {
    return { error: professionalError(error, GENERIC_WRITE_ERROR), errors: {}, values };
  }

  revalidatePath("/portal/equipe");
  redirect("/portal/equipe");
}

/** Desativa/reativa: form action direta (padrão archiveServiceAction). */
export async function setProfessionalActiveAction(formData: FormData): Promise<void> {
  const access = await resolveEquipeAccess();
  const professionalId = String(formData.get("professionalId") ?? "");
  const active = formData.get("active") === "true";
  if (!access || !professionalId) return;

  await setProfessionalActive(access.tenantId, professionalId, active);
  revalidatePath("/portal/equipe");
  redirect("/portal/equipe");
}

/** Vincula e-mail de conta existente como login do profissional. */
export async function linkProfessionalMembershipAction(
  _prev: LinkFormState,
  formData: FormData,
): Promise<LinkFormState> {
  const rawEmail = String(formData.get("email") ?? "");
  const professionalId = String(formData.get("professionalId") ?? "");
  const values = { email: rawEmail };
  const access = await resolveEquipeAccess();
  if (!access) return { error: FORBIDDEN_ERROR, values };

  const email = parseEmail(rawEmail);
  if (!email.ok) return { error: email.error, values };

  try {
    await linkProfessionalMembership(access.tenantId, professionalId, email.value);
  } catch (error) {
    return { error: professionalError(error, GENERIC_LINK_ERROR), values };
  }

  revalidatePath("/portal/equipe");
  redirect("/portal/equipe");
}

/** Desvincula o login do profissional (idempotente): form action direta. */
export async function unlinkProfessionalMembershipAction(formData: FormData): Promise<void> {
  const access = await resolveEquipeAccess();
  const professionalId = String(formData.get("professionalId") ?? "");
  if (!access || !professionalId) return;

  await unlinkProfessionalMembership(access.tenantId, professionalId);
  revalidatePath("/portal/equipe");
  redirect("/portal/equipe");
}

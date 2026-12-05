// Application — caso de uso: horários efetivamente disponíveis (issue #7).
// Converte a resposta da RPC em DTOs de domínio e erros acionáveis tipados.
// Erros de negócio são resultado explícito, nunca exceção — a chamada vem de
// Server Components do portal (e do agente futuro, mesma fonte).
import type {
  AvailableSlotsQuery,
  AvailableSlotsResult,
  SchedulingErrorCode,
} from "../domain/slot";
import { callListAvailableSlots } from "../infrastructure/slots-gateway";

// Convenção da migration: erros de negócio chegam como "<código>: <frase>".
// O token antes de ":" é a fonte primária; o SQLSTATE 42501 do
// assert_tenant_role cobre o caso de acesso negado sem token próprio.
const ERROR_TOKENS: readonly SchedulingErrorCode[] = [
  "tenant_archived",
  "service_not_found",
  "service_archived",
  "professional_not_found",
  "professional_not_enabled",
  "access_denied",
];

function stripToken(message: string): string {
  return message.split(":", 2)[1]?.trim() ?? message;
}

export async function listAvailableSlots(query: AvailableSlotsQuery): Promise<AvailableSlotsResult> {
  const response = await callListAvailableSlots({
    tenantId: query.tenantId,
    serviceId: query.serviceId,
    ...(query.professionalId ? { professionalId: query.professionalId } : {}),
    ...(query.fromIso ? { fromIso: query.fromIso } : {}),
  });

  if (response.ok) {
    return {
      ok: true,
      slots: response.rows.map((row) => ({
        professionalId: row.professional_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      })),
    };
  }

  const token = response.error.message.split(":", 1)[0]?.trim();
  if (token !== undefined && (ERROR_TOKENS as readonly string[]).includes(token)) {
    return { ok: false, code: token as SchedulingErrorCode, message: stripToken(response.error.message) };
  }
  if (response.error.code === "42501") {
    return {
      ok: false,
      code: "access_denied",
      message: "Você não tem acesso aos horários desta empresa.",
    };
  }
  return {
    ok: false,
    code: "unexpected",
    message: `Não foi possível calcular os horários: ${response.error.message}`,
  };
}

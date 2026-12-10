// Domínio — escopo de agenda por papel (issue #11, US4).
// Profissional vê e opera apenas a própria agenda: o id do profissional vem
// do vínculo (membership), nunca de parâmetro de URL — o servidor ignora
// `?profissional` forjado. Puro e testável (tests/portal-access.test.ts).
import type { Role } from "./role";

export interface AgendaScope {
  /** Profissional efetivo do filtro; null = todos (papeis que veem todos). */
  professionalId: string | null;
  /** true quando o id é forçado pelo vínculo (URL não muda o resultado). */
  forced: boolean;
  /** true para profissional sem vínculo de agenda — precisa de cadastro admin. */
  unlinked: boolean;
}

export function resolveAgendaScope(
  role: Role,
  membershipProfessionalId: string | null,
  requestedProfessionalId: string | null,
): AgendaScope {
  if (role !== "professional") {
    return { professionalId: requestedProfessionalId, forced: false, unlinked: false };
  }
  if (!membershipProfessionalId) {
    return { professionalId: null, forced: false, unlinked: true };
  }
  return { professionalId: membershipProfessionalId, forced: true, unlinked: false };
}

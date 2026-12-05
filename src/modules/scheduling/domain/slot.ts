// Domínio — contrato de slots efetivamente disponíveis (issue #7).
// Tipos puros, sem framework: o que o banco devolve (linhas da RPC) é
// convertido aqui em linguagem do negócio e nunca vaza ORM/SDK.

/** Slot ofertado para agendamento. */
export interface SlotDTO {
  /** Profissional que executa o serviço (a RPC força o próprio quando o papel é professional). */
  professionalId: string;
  /** Início em ISO 8601 com fuso (timestamptz vindo do banco). */
  startsAt: string;
  /** Fim em ISO 8601 (início + duração do serviço, cabe inteiro na janela). */
  endsAt: string;
}

/**
 * Erros acionáveis do motor, mapeados da convenção da RPC
 * `list_available_slots`: mensagem "<código>: <frase>" com SQLSTATE dedicado
 * (P0002 não encontrado, 22023 estado inválido, 42501 acesso negado).
 */
export type SchedulingErrorCode =
  | "tenant_archived"
  | "service_not_found"
  | "service_archived"
  | "professional_not_found"
  | "professional_not_enabled"
  | "access_denied"
  | "unexpected";

/** Entrada do caso de uso. IDs da empresa ativa e do serviço escolhido. */
export interface AvailableSlotsQuery {
  tenantId: string;
  serviceId: string;
  /** Filtro opcional; o papel professional é forçado ao próprio no banco. */
  professionalId?: string;
  /** Instante ISO de partida; ausente usa now() no banco (antecedência relativa à chamada). */
  fromIso?: string;
}

/** Resultado explícito: slots ou erro tipado — nunca exceção para erro de negócio. */
export type AvailableSlotsResult =
  | { ok: true; slots: SlotDTO[] }
  | { ok: false; code: SchedulingErrorCode; message: string };

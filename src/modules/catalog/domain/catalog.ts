// Domínio — resumos de catálogo e configuração da empresa (issues #7 e #9).
// Tipos puros: o que as páginas do portal precisam para filtrar, exibir e
// escrever. Nenhum import de framework/infra (Dependency Rule).

export interface ServiceSummary {
  id: string;
  name: string;
  /** Duração em minutos (motor de slots usa a duração do serviço). */
  durationMinutes: number;
  /** Preço em centavos. */
  priceCents: number;
}

export interface ProfessionalSummary {
  id: string;
  name: string;
}

// ---------------------------------------------------------------------------
// Gestão do catálogo (issue #9): escrita, detalhe e erro de negócio
// ---------------------------------------------------------------------------

/** Serviço validado, pronto para escrita (create/update). */
export interface ServiceInput {
  name: string;
  description: string | null;
  /** Duração em minutos (1–1440). */
  durationMinutes: number;
  /** Preço em unidades mínimas — centavos de BRL (0–10.000.000). */
  priceCents: number;
}

/** Linha de gestão: todos os serviços da empresa, arquivados inclusive. */
export interface ServiceAdminSummary {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number;
  /** Instante ISO do arquivamento; null quando o serviço está ativo. */
  archivedAt: string | null;
}

/** Serviço completo para o formulário de edição, com habilitações vigentes. */
export interface ServiceDetail extends ServiceAdminSummary {
  enabledProfessionalIds: string[];
}

/** Profissional validado, pronto para escrita (create/update). */
export interface ProfessionalInput {
  name: string;
}

/** Linha de gestão da equipe: profissional + login vinculado (issue #11). */
export interface ProfessionalAdminSummary {
  id: string;
  name: string;
  /** Inativar é soft-disable: sai da agenda/habilitações, histórico preservado. */
  active: boolean;
  /** E-mail da conta Auth vinculada (membership role professional); null = sem login. */
  linkedUserEmail: string | null;
}

/**
 * Erro de negócio (estado inválido da entidade — ex.: editar serviço
 * arquivado), distinto de falha de infraestrutura. A UI traduz a mensagem
 * sem expor detalhes do banco.
 */
export class ServiceStateError extends Error {}

/**
 * Erro de negócio do cadastro de profissionais (issue #11): profissional
 * inexistente na empresa ou mensagem orientada da RPC de vínculo (e-mail sem
 * conta, duplicidade). A UI mostra a mensagem sem expor detalhes do banco.
 */
export class ProfessionalStateError extends Error {}

/** Parâmetros de oferta da empresa (fuso e políticas do motor de slots). */
export interface TenantSchedulingSettings {
  /** Fuso IANA da empresa — exibição de todos os instantes (server-side). */
  timezone: string;
  slotStepMinutes: number;
  minAdvanceMinutes: number;
  maxHorizonDays: number;
}

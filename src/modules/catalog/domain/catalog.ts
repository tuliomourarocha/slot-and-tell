// Domínio — resumos de catálogo e configuração da empresa (issue #7).
// Tipos puros: o que a página do portal precisa para filtrar e exibir.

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

/** Parâmetros de oferta da empresa (fuso e políticas do motor de slots). */
export interface TenantSchedulingSettings {
  /** Fuso IANA da empresa — exibição de todos os instantes (server-side). */
  timezone: string;
  slotStepMinutes: number;
  minAdvanceMinutes: number;
  maxHorizonDays: number;
}

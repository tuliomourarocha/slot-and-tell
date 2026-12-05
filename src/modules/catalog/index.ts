// Fronteira pública do módulo "catalog". Exporte apenas o contrato estável;
// módulos não importam internals uns dos outros (ver README, seção Arquitetura).
export const MODULE_NAME = "catalog" as const;

// Domínio
export type {
  ServiceSummary,
  ProfessionalSummary,
  TenantSchedulingSettings,
} from "./domain/catalog";

// Application — leituras mínimas (somente SELECT, RLS no banco)
export {
  listActiveServices,
  listProfessionalsForService,
  getTenantSchedulingSettings,
} from "./application/read-catalog";

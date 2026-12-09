// Fronteira pública do módulo "catalog". Exporte apenas o contrato estável;
// módulos não importam internals uns dos outros (ver README, seção Arquitetura).
export const MODULE_NAME = "catalog" as const;

// Domínio
export type {
  ServiceSummary,
  ProfessionalSummary,
  TenantSchedulingSettings,
} from "./domain/catalog";
export type { ManagedService } from "./application/write-catalog";
export type { ServiceDraft } from "./domain/service";
export { parseServiceDraft, ServiceDraftError } from "./domain/service";

// Application — leituras (somente SELECT, RLS no banco)
export {
  listActiveServices,
  listProfessionalsForService,
  getTenantSchedulingSettings,
} from "./application/read-catalog";

// Application — escritas e leituras de gestão (issue #9)
export {
  createService,
  updateService,
  setServiceArchived,
  setServiceProfessionals,
  listManagedServices,
  listTenantProfessionals,
  listServiceProfessionalLinks,
} from "./application/write-catalog";

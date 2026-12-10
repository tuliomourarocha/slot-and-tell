// Fronteira pública do módulo "catalog". Exporte apenas o contrato estável;
// módulos não importam internals uns dos outros (ver README, seção Arquitetura).
export const MODULE_NAME = "catalog" as const;

// Domínio
export type {
  ServiceSummary,
  ProfessionalSummary,
  ProfessionalInput,
  ProfessionalAdminSummary,
  TenantSchedulingSettings,
  ServiceInput,
  ServiceAdminSummary,
  ServiceDetail,
} from "./domain/catalog";
export { ServiceStateError, ProfessionalStateError } from "./domain/catalog";

// Application — leituras (somente SELECT, RLS no banco)
export {
  listActiveServices,
  listProfessionalsForService,
  getTenantSchedulingSettings,
  listServicesForManagement,
  getServiceDetail,
  listTenantProfessionals,
  listProfessionalsForManagement,
} from "./application/read-catalog";

// Application — validação e escritas de gestão (issue #9)
export {
  parseServiceInput,
  parseProfessionalInput,
  formatPriceInput,
  type ServiceFormRaw,
  type ServiceFieldKey,
  type ServiceFieldErrors,
  type ParsedService,
  type ParsedProfessional,
  type ProfessionalFieldErrors,
  SERVICE_NAME_MAX,
  SERVICE_DESCRIPTION_MAX,
  SERVICE_DURATION_MIN,
  SERVICE_DURATION_MAX,
  SERVICE_PRICE_MAX_CENTS,
  PROFESSIONAL_NAME_MAX,
} from "./application/validate-catalog";
export {
  createService,
  updateService,
  archiveService,
  restoreService,
  setServiceProfessionals,
  createProfessional,
  updateProfessional,
  setProfessionalActive,
  linkProfessionalMembership,
  unlinkProfessionalMembership,
} from "./application/write-catalog";

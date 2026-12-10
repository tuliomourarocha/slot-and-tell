// Fronteira pública do módulo "catalog". Exporte apenas o contrato estável;
// módulos não importam internals uns dos outros (ver README, seção Arquitetura).
export const MODULE_NAME = "catalog" as const;

// Domínio
export type {
  ServiceSummary,
  ProfessionalSummary,
  TenantSchedulingSettings,
  ServiceInput,
  ServiceAdminSummary,
  ServiceDetail,
} from "./domain/catalog";
export { ServiceStateError } from "./domain/catalog";

// Application — leituras (somente SELECT, RLS no banco)
export {
  listActiveServices,
  listProfessionalsForService,
  getTenantSchedulingSettings,
  listServicesForManagement,
  getServiceDetail,
  listTenantProfessionals,
} from "./application/read-catalog";

// Application — validação e escritas de gestão (issue #9)
export {
  parseServiceInput,
  formatPriceInput,
  type ServiceFormRaw,
  type ServiceFieldKey,
  type ServiceFieldErrors,
  type ParsedService,
  SERVICE_NAME_MAX,
  SERVICE_DESCRIPTION_MAX,
  SERVICE_DURATION_MIN,
  SERVICE_DURATION_MAX,
  SERVICE_PRICE_MAX_CENTS,
} from "./application/validate-catalog";
export {
  createService,
  updateService,
  archiveService,
  restoreService,
  setServiceProfessionals,
} from "./application/write-catalog";

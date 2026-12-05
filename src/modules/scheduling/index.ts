// Fronteira pública do módulo "scheduling". Exporte apenas o contrato estável;
// módulos não importam internals uns dos outros (ver README, seção Arquitetura).
export const MODULE_NAME = "scheduling" as const;

// Domínio
export type {
  SlotDTO,
  SchedulingErrorCode,
  AvailableSlotsQuery,
  AvailableSlotsResult,
} from "./domain/slot";

// Application — fonte única de horários disponíveis (portal e agente).
export { listAvailableSlots } from "./application/list-available-slots";

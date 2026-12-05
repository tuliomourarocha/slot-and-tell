// Infrastructure — tipos do banco usados pelo módulo scheduling (subconjunto
// mínimo, gerado à mão a partir de supabase/migrations/20261204000001).
// Amplie conforme a migration evoluir; nada aqui vaza para fora do módulo.

export interface SlotRow {
  professional_id: string;
  starts_at: string;
  ends_at: string;
}

export interface SchedulingDatabase {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      list_available_slots: {
        Args: {
          p_tenant_id: string;
          p_service_id: string;
          p_professional_id?: string | null;
          p_from_ts?: string | null;
        };
        Returns: SlotRow[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

// Infrastructure — tipos do banco usados pelo módulo catalog (subconjunto
// mínimo, gerado à mão a partir de supabase/migrations). Módulo somente
// leitura: Insert/Update são `never` no nível de tipos.
export interface ServiceRow {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number;
}

export interface ProfessionalRow {
  id: string;
  name: string;
}

export interface ProfessionalServiceRow {
  professional_id: string;
}

export interface TenantSettingsRow {
  id: string;
  timezone: string;
  slot_step_minutes: number;
  min_advance_minutes: number;
  max_horizon_days: number;
}

export interface CatalogDatabase {
  public: {
    Tables: {
      services: {
        Row: ServiceRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      professionals: {
        Row: ProfessionalRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      professional_services: {
        Row: ProfessionalServiceRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      tenants: {
        Row: TenantSettingsRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

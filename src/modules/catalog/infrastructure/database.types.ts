// Infrastructure — tipos do banco usados pelo módulo catalog (subconjunto
// mínimo, gerado à mão a partir de supabase/migrations). `services` e
// `professional_services` ganham tipos reais de escrita (issue #9); as demais
// tabelas continuam somente leitura com Insert/Update como `never`.
export interface ServiceRow {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  price_cents: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServiceInsert {
  tenant_id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  price_cents: number;
  archived_at?: string | null;
}

export interface ServiceUpdate {
  name?: string;
  description?: string | null;
  duration_minutes?: number;
  price_cents?: number;
  archived_at?: string | null;
}

export interface ProfessionalRow {
  id: string;
  tenant_id: string;
  name: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProfessionalServiceRow {
  id: string;
  tenant_id: string;
  professional_id: string;
  service_id: string;
  created_at: string;
}

export interface ProfessionalServiceInsert {
  tenant_id: string;
  professional_id: string;
  service_id: string;
}

export interface ProfessionalServiceUpdate {
  professional_id?: string;
  service_id?: string;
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
        Insert: ServiceInsert;
        Update: ServiceUpdate;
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
        Insert: ProfessionalServiceInsert;
        Update: ProfessionalServiceUpdate;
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

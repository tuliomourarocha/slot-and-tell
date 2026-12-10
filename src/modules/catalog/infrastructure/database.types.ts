// Infrastructure — tipos do banco usados pelo módulo catalog (subconjunto
// mínimo, gerado à mão a partir de supabase/migrations). O módulo era somente
// leitura (Insert/Update `never`); a issue #9 acrescentou as formas de escrita
// de services e professional_services. Leituras seguem usando Row + cast na
// fronteira (ver nota de tipagem em application/read-catalog.ts).
//
// Detalhe de tipagem: as linhas são type aliases (não interfaces) — o
// supabase-js valida o Database contra GenericSchema (Record<string, unknown>)
// e interfaces não têm index signature implícita, o que degradaria
// insert/update/rpc para `never`.
export type ServiceRow = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  price_cents: number;
  archived_at: string | null;
};

export type ServiceInsert = {
  id?: string;
  tenant_id: string;
  name: string;
  description?: string | null;
  duration_minutes: number;
  price_cents: number;
  archived_at?: string | null;
};

export type ServiceUpdate = {
  name?: string;
  description?: string | null;
  duration_minutes?: number;
  price_cents?: number;
  archived_at?: string | null;
};

export type ProfessionalRow = {
  id: string;
  tenant_id: string;
  name: string;
  active: boolean;
};

export type ProfessionalInsert = {
  id?: string;
  tenant_id: string;
  name: string;
  active?: boolean;
};

export type ProfessionalUpdate = {
  name?: string;
  active?: boolean;
};

export type ProfessionalServiceRow = {
  id: string;
  tenant_id: string;
  professional_id: string;
  service_id: string;
  created_at: string;
};

export type ProfessionalServiceInsert = {
  tenant_id: string;
  professional_id: string;
  service_id: string;
};

export type TenantSettingsRow = {
  id: string;
  timezone: string;
  slot_step_minutes: number;
  min_advance_minutes: number;
  max_horizon_days: number;
};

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
        Insert: ProfessionalInsert;
        Update: ProfessionalUpdate;
        Relationships: [];
      };
      professional_services: {
        Row: ProfessionalServiceRow;
        Insert: ProfessionalServiceInsert;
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
    Functions: {
      /** Substituição atômica das habilitações de um serviço (issue #9, T4). */
      set_service_professionals: {
        Args: {
          p_tenant_id: string;
          p_service_id: string;
          p_professional_ids: string[];
        };
        Returns: null;
      };
      /** E-mail da conta Auth vinculada a cada profissional (issue #11, T1). */
      list_professional_memberships: {
        Args: { p_tenant_id: string };
        Returns: {
          professional_id: string;
          user_id: string;
          email: string | null;
        }[];
      };
      /** Vincula conta Auth existente (por e-mail) como login do profissional (issue #11). */
      link_professional_membership: {
        Args: { p_tenant_id: string; p_professional_id: string; p_email: string };
        Returns: null;
      };
      /** Desvincula o login do profissional; idempotente (issue #11). */
      unlink_professional_membership: {
        Args: { p_tenant_id: string; p_professional_id: string };
        Returns: null;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

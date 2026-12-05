// Infrastructure — adapter Supabase do módulo catalog (somente leitura).
// O client vem do contrato público do módulo auth (mesma sessão SSR); o cast
// restringe o tipo ao subconjunto de leitura do catálogo. Todas as leituras
// passam por RLS (tenants/services/professionals/professional_services).
import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseServerClient } from "@/modules/auth";

import type { CatalogDatabase } from "./database.types";

export async function createCatalogClient(): Promise<SupabaseClient<CatalogDatabase>> {
  return (await createSupabaseServerClient()) as unknown as SupabaseClient<CatalogDatabase>;
}

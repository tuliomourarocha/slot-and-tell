// Infrastructure — adapter da RPC pública list_available_slots (issue #7).
// Única ponta do módulo com o banco. O client Supabase vem do contrato
// público do módulo auth (mesma sessão SSR, cookies do portal); o cast
// restringe o tipo ao subconjunto do scheduling — o módulo é server-only
// por construção (só é usado por Server Components do portal).
import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseServerClient } from "@/modules/auth";

import type { SchedulingDatabase } from "./database.types";

export interface RawSlotRow {
  professional_id: string;
  starts_at: string;
  ends_at: string;
}

export interface GatewayError {
  /** SQLSTATE da RPC (ex.: 42501, P0002, 22023) ou nulo quando indisponível. */
  code: string | null;
  message: string;
}

export type SlotsGatewayResult =
  | { ok: true; rows: RawSlotRow[] }
  | { ok: false; error: GatewayError };

export interface SlotsGatewayArgs {
  tenantId: string;
  serviceId: string;
  professionalId?: string;
  fromIso?: string;
}

export async function callListAvailableSlots(args: SlotsGatewayArgs): Promise<SlotsGatewayResult> {
  const client = (await createSupabaseServerClient()) as unknown as SupabaseClient<SchedulingDatabase>;

  // Chaves ausentes deixam a RPC usar os defaults (profissional nulo,
  // p_from_ts = now() no banco — antecedência sempre relativa à consulta).
  const rpcArgs: SchedulingDatabase["public"]["Functions"]["list_available_slots"]["Args"] = {
    p_tenant_id: args.tenantId,
    p_service_id: args.serviceId,
  };
  if (args.professionalId) rpcArgs.p_professional_id = args.professionalId;
  if (args.fromIso) rpcArgs.p_from_ts = args.fromIso;

  const { data, error } = await client.rpc("list_available_slots", rpcArgs);

  if (error) {
    return { ok: false, error: { code: error.code ?? null, message: error.message } };
  }
  return { ok: true, rows: data ?? [] };
}

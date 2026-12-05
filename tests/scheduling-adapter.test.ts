import { beforeEach, describe, expect, it, vi } from "vitest";

import { listAvailableSlots } from "@/modules/scheduling";

// Client Supabase mockado: o adapter só enxerga o contrato público do módulo
// auth (createSupabaseServerClient), então o mock o substitui por um client
// com a RPC espiada — nenhum internal de módulo é importado aqui.
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("@/modules/auth", () => ({
  MODULE_NAME: "auth",
  createSupabaseServerClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}));

describe("scheduling · listAvailableSlots (adapter da RPC list_available_slots)", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
  });

  it("converte linhas da RPC em SlotDTO sem vazar tipos do supabase-js", async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          professional_id: "prof-1",
          starts_at: "2027-01-04T09:00:00+00:00",
          ends_at: "2027-01-04T09:30:00+00:00",
        },
      ],
      error: null,
    });

    const result = await listAvailableSlots({ tenantId: "tenant-1", serviceId: "service-1" });

    expect(result).toEqual({
      ok: true,
      slots: [
        {
          professionalId: "prof-1",
          startsAt: "2027-01-04T09:00:00+00:00",
          endsAt: "2027-01-04T09:30:00+00:00",
        },
      ],
    });
    expect(mocks.rpc).toHaveBeenCalledWith("list_available_slots", {
      p_tenant_id: "tenant-1",
      p_service_id: "service-1",
    });
  });

  it("repassa profissional e instante de partida apenas quando informados", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    await listAvailableSlots({
      tenantId: "tenant-1",
      serviceId: "service-1",
      professionalId: "prof-9",
      fromIso: "2027-01-04T10:00:00+00:00",
    });

    expect(mocks.rpc).toHaveBeenCalledWith("list_available_slots", {
      p_tenant_id: "tenant-1",
      p_service_id: "service-1",
      p_professional_id: "prof-9",
      p_from_ts: "2027-01-04T10:00:00+00:00",
    });
  });

  it("mapeia resposta sem linhas para lista vazia", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    const result = await listAvailableSlots({ tenantId: "tenant-1", serviceId: "service-1" });

    expect(result).toEqual({ ok: true, slots: [] });
  });

  it.each([
    {
      message: "tenant_archived: a empresa não está ativa",
      code: "22023",
      expectedCode: "tenant_archived",
      expectedMessage: "a empresa não está ativa",
    },
    {
      message: "service_not_found: serviço não encontrado nesta empresa",
      code: "P0002",
      expectedCode: "service_not_found",
      expectedMessage: "serviço não encontrado nesta empresa",
    },
    {
      message: "service_archived: serviço fora do catálogo ativo",
      code: "22023",
      expectedCode: "service_archived",
      expectedMessage: "serviço fora do catálogo ativo",
    },
    {
      message: "professional_not_found: profissional não encontrado nesta empresa",
      code: "P0002",
      expectedCode: "professional_not_found",
      expectedMessage: "profissional não encontrado nesta empresa",
    },
    {
      message: "professional_not_enabled: profissional não habilitado para este serviço",
      code: "22023",
      expectedCode: "professional_not_enabled",
      expectedMessage: "profissional não habilitado para este serviço",
    },
    {
      message: "acesso negado: papel insuficiente na empresa",
      code: "42501",
      expectedCode: "access_denied",
      expectedMessage: "Você não tem acesso aos horários desta empresa.",
    },
    {
      message: "explosão no motor",
      code: "XX999",
      expectedCode: "unexpected",
      expectedMessage: "Não foi possível calcular os horários: explosão no motor",
    },
  ])(
    "mapeia erro da RPC ($expectedCode)",
    async ({ message, code, expectedCode, expectedMessage }) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });

      const result = await listAvailableSlots({ tenantId: "tenant-1", serviceId: "service-1" });

      expect(result).toEqual({ ok: false, code: expectedCode, message: expectedMessage });
    },
  );
});

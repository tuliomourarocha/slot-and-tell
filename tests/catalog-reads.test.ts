import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTenantSchedulingSettings,
  listActiveServices,
  listProfessionalsForManagement,
  listProfessionalsForService,
} from "@/modules/catalog";

// Client Supabase mockado: leituras do catálogo via contrato público do
// módulo auth. O builder simulado registra os filtros aplicados e resolve
// o resultado enfileirado por chamada de `.from(tabela)`.
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/modules/auth", () => ({
  MODULE_NAME: "auth",
  createSupabaseServerClient: vi.fn(async () => ({ from: mocks.from, rpc: mocks.rpc })),
}));

interface AppliedFilter {
  method: string;
  args: unknown[];
}

interface BuilderResult {
  data: unknown;
  error: { message: string } | null;
}

function makeBuilder(result: BuilderResult, filters: AppliedFilter[]) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "in", "order", "maybeSingle", "single"]) {
    builder[method] = vi.fn((...args: unknown[]) => {
      filters.push({ method, args });
      return builder;
    });
  }
  builder.then = (
    onFulfilled?: (value: BuilderResult) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise.resolve(result).then(onFulfilled, onRejected);
  return builder;
}

function filter(filters: AppliedFilter[], method: string, nth = 0): unknown[] | undefined {
  const matches = filters.filter((entry) => entry.method === method);
  return matches[nth]?.args;
}

describe("catalog · leituras mínimas (somente SELECT via RLS)", () => {
  beforeEach(() => {
    mocks.from.mockReset();
  });

  it("listActiveServices mapeia linhas e filtra empresa + serviços ativos", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder(
        {
          data: [
            { id: "s1", name: "Corte", duration_minutes: 40, price_cents: 4500 },
            { id: "s2", name: "Barba", duration_minutes: 30, price_cents: 3500 },
          ],
          error: null,
        },
        filters,
      ),
    );

    const services = await listActiveServices("tenant-1");

    expect(services).toEqual([
      { id: "s1", name: "Corte", durationMinutes: 40, priceCents: 4500 },
      { id: "s2", name: "Barba", durationMinutes: 30, priceCents: 3500 },
    ]);
    expect(mocks.from).toHaveBeenCalledWith("services");
    expect(filter(filters, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(filter(filters, "is")).toEqual(["archived_at", null]);
    expect(filter(filters, "order")).toEqual(["name"]);
  });

  it("listActiveServices lança erro com contexto quando a leitura falha", async () => {
    mocks.from.mockImplementation(() =>
      makeBuilder({ data: null, error: { message: "rls negou" } }, []),
    );

    await expect(listActiveServices("tenant-1")).rejects.toThrow(
      "Não foi possível carregar o catálogo de serviços: rls negou",
    );
  });

  it("listProfessionalsForService cruza habilitações com profissionais ativos", async () => {
    const linkFilters: AppliedFilter[] = [];
    const proFilters: AppliedFilter[] = [];
    mocks.from
      .mockImplementationOnce(() =>
        makeBuilder(
          { data: [{ professional_id: "b" }, { professional_id: "a" }], error: null },
          linkFilters,
        ),
      )
      .mockImplementationOnce(() =>
        makeBuilder(
          {
            data: [
              { id: "a", name: "Ana" },
              { id: "b", name: "Bruno" },
            ],
            error: null,
          },
          proFilters,
        ),
      );

    const professionals = await listProfessionalsForService("tenant-1", "service-1");

    expect(professionals).toEqual([
      { id: "a", name: "Ana" },
      { id: "b", name: "Bruno" },
    ]);
    expect(mocks.from).toHaveBeenNthCalledWith(1, "professional_services");
    expect(mocks.from).toHaveBeenNthCalledWith(2, "professionals");
    expect(filter(linkFilters, "eq", 1)).toEqual(["service_id", "service-1"]);
    expect(filter(proFilters, "in")).toEqual(["id", ["b", "a"]]);
    expect(filter(proFilters, "eq", 1)).toEqual(["active", true]);
    expect(filter(proFilters, "order")).toEqual(["name"]);
  });

  it("listProfessionalsForService evita a segunda leitura sem habilitações", async () => {
    mocks.from.mockImplementationOnce(() =>
      makeBuilder({ data: [], error: null }, []),
    );

    const professionals = await listProfessionalsForService("tenant-1", "service-1");

    expect(professionals).toEqual([]);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it("getTenantSchedulingSettings mapeia fuso e políticas de oferta", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementationOnce(() =>
      makeBuilder(
        {
          data: {
            timezone: "America/Sao_Paulo",
            slot_step_minutes: 15,
            min_advance_minutes: 30,
            max_horizon_days: 21,
          },
          error: null,
        },
        filters,
      ),
    );

    const settings = await getTenantSchedulingSettings("tenant-1");

    expect(settings).toEqual({
      timezone: "America/Sao_Paulo",
      slotStepMinutes: 15,
      minAdvanceMinutes: 30,
      maxHorizonDays: 21,
    });
    expect(filter(filters, "eq")).toEqual(["id", "tenant-1"]);
    expect(filter(filters, "maybeSingle")).toEqual([]);
  });

  it("getTenantSchedulingSettings devolve null sem linha da empresa", async () => {
    mocks.from.mockImplementationOnce(() =>
      makeBuilder({ data: null, error: null }, []),
    );

    const settings = await getTenantSchedulingSettings("tenant-1");

    expect(settings).toBeNull();
  });
});

describe("listProfessionalsForManagement (issue #11)", () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.rpc.mockReset();
  });

  it("lê profissionais (ativos e inativos) e cruza e-mails do RPC de vínculos", async () => {
    mocks.from.mockImplementation(() =>
      makeBuilder(
        {
          data: [
            { id: "pro-1", tenant_id: "tenant-1", name: "Ana", active: true },
            { id: "pro-2", tenant_id: "tenant-1", name: "Bruno", active: false },
          ],
          error: null,
        },
        [],
      ),
    );
    mocks.rpc.mockResolvedValue({
      data: [{ professional_id: "pro-2", user_id: "u2", email: "bruno@empresa.com" }],
      error: null,
    });

    const result = await listProfessionalsForManagement("tenant-1");

    expect(result).toEqual([
      { id: "pro-1", name: "Ana", active: true, linkedUserEmail: null },
      { id: "pro-2", name: "Bruno", active: false, linkedUserEmail: "bruno@empresa.com" },
    ]);
    expect(mocks.from).toHaveBeenCalledWith("professionals");
    expect(mocks.rpc).toHaveBeenCalledWith("list_professional_memberships", {
      p_tenant_id: "tenant-1",
    });
  });

  it("recepção (includeLinkedEmails: false) não chama o RPC admin-only de vínculos", async () => {
    mocks.from.mockImplementation(() =>
      makeBuilder(
        {
          data: [
            { id: "pro-1", tenant_id: "tenant-1", name: "Ana", active: true },
            { id: "pro-2", tenant_id: "tenant-1", name: "Bruno", active: false },
          ],
          error: null,
        },
        [],
      ),
    );
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "assert_tenant_role negou" } });

    const result = await listProfessionalsForManagement("tenant-1", {
      includeLinkedEmails: false,
    });

    expect(result).toEqual([
      { id: "pro-1", name: "Ana", active: true, linkedUserEmail: null },
      { id: "pro-2", name: "Bruno", active: false, linkedUserEmail: null },
    ]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("falha de leitura da equipe propaga erro com contexto", async () => {
    mocks.from.mockImplementation(() =>
      makeBuilder({ data: null, error: { message: "rls negou" } }, []),
    );

    await expect(listProfessionalsForManagement("tenant-1")).rejects.toThrow(
      "Não foi possível carregar a equipe: rls negou",
    );
  });

  it("falha do RPC de vínculos propaga erro com contexto", async () => {
    mocks.from.mockImplementation(() => makeBuilder({ data: [], error: null }, []));
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "acesso negado" } });

    await expect(listProfessionalsForManagement("tenant-1")).rejects.toThrow(
      "Não foi possível carregar os vínculos da equipe: acesso negado",
    );
  });
});

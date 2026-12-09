import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createService,
  listManagedServices,
  listServiceProfessionalLinks,
  listTenantProfessionals,
  parseServiceDraft,
  setServiceArchived,
  setServiceProfessionals,
  ServiceDraftError,
  updateService,
} from "@/modules/catalog";

// Client Supabase mockado: escritas/leituras do catálogo via contrato público
// do módulo auth. O builder simulado registra os filtros aplicados e resolve
// o resultado enfileirado por chamada de `.from(tabela)`.
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
}));

vi.mock("@/modules/auth", () => ({
  MODULE_NAME: "auth",
  createSupabaseServerClient: vi.fn(async () => ({ from: mocks.from })),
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
  for (const method of [
    "select",
    "eq",
    "is",
    "in",
    "order",
    "maybeSingle",
    "single",
    "insert",
    "update",
    "delete",
  ]) {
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

describe("catalog · validadores de domínio (parseServiceDraft)", () => {
  it("aceita draft válido e converte preço para centavos", () => {
    const draft = parseServiceDraft({
      name: "Corte",
      description: "Corte de cabelo",
      durationMinutes: 40,
      priceReais: "45,50",
    });
    expect(draft).toEqual({
      name: "Corte",
      description: "Corte de cabelo",
      durationMinutes: 40,
      priceCents: 4550,
    });
  });

  it("descrição vazia vira null", () => {
    const draft = parseServiceDraft({
      name: "Corte",
      description: "",
      durationMinutes: 30,
      priceReais: 35,
    });
    expect(draft.description).toBeNull();
  });

  it("nome vazio lança ServiceDraftError no campo name", () => {
    expect(() =>
      parseServiceDraft({ name: "", description: "", durationMinutes: 30, priceReais: 35 }),
    ).toThrow(ServiceDraftError);
    try {
      parseServiceDraft({ name: "", description: "", durationMinutes: 30, priceReais: 35 });
    } catch (error) {
      expect((error as ServiceDraftError).field).toBe("name");
    }
  });

  it("nome acima de 80 caracteres lança no campo name", () => {
    expect(() =>
      parseServiceDraft({
        name: "a".repeat(81),
        description: "",
        durationMinutes: 30,
        priceReais: 35,
      }),
    ).toThrow(ServiceDraftError);
  });

  it("duração zero, não inteira ou fora de faixa lança no campo durationMinutes", () => {
    for (const value of [0, "abc", 1.5, -5, 1441]) {
      expect(() =>
        parseServiceDraft({ name: "Corte", description: "", durationMinutes: value, priceReais: 35 }),
      ).toThrow(ServiceDraftError);
    }
  });

  it("preço negativo ou não numérico lança no campo priceCents", () => {
    for (const value of [-5, "abc", "", "1,234"]) {
      expect(() =>
        parseServiceDraft({ name: "Corte", description: "", durationMinutes: 30, priceReais: value }),
      ).toThrow(ServiceDraftError);
    }
  });

  it("preço acima de 2 casas decimais lança no campo priceCents", () => {
    expect(() =>
      parseServiceDraft({ name: "Corte", description: "", durationMinutes: 30, priceReais: "10.123" }),
    ).toThrow(ServiceDraftError);
  });
});

describe("catalog · escritas e leituras de gestão (somente SELECT/INSERT/UPDATE/DELETE via RLS)", () => {
  beforeEach(() => {
    mocks.from.mockReset();
  });

  it("createService insere com tenant_id e mapeia a linha", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder(
        { data: { id: "s1", name: "Corte", duration_minutes: 40, price_cents: 4500 }, error: null },
        filters,
      ),
    );

    const created = await createService("tenant-1", {
      name: "Corte",
      description: null,
      durationMinutes: 40,
      priceCents: 4500,
    });

    expect(created).toEqual({ id: "s1", name: "Corte", durationMinutes: 40, priceCents: 4500 });
    expect(mocks.from).toHaveBeenCalledWith("services");
    expect(filter(filters, "insert")).toEqual([
      {
        tenant_id: "tenant-1",
        name: "Corte",
        description: null,
        duration_minutes: 40,
        price_cents: 4500,
      },
    ]);
  });

  it("updateService atualiza e mapeia; zero linhas → serviço não encontrado", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder({ data: { id: "s1", name: "Corte", duration_minutes: 30, price_cents: 3000 }, error: null }, filters),
    );

    const updated = await updateService("tenant-1", "s1", {
      name: "Corte",
      description: null,
      durationMinutes: 30,
      priceCents: 3000,
    });
    expect(updated.durationMinutes).toBe(30);
    expect(filter(filters, "eq", 1)).toEqual(["tenant_id", "tenant-1"]);

    // segunda chamada devolve 0 rows → lança "não encontrado"
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, []));
    await expect(
      updateService("tenant-1", "outro-tenant", { name: "X", description: null, durationMinutes: 10, priceCents: 100 }),
    ).rejects.toThrow("Serviço não encontrado.");
  });

  it("setServiceArchived arquiva e restaura; zero rows → não encontrado", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder({ data: { id: "s1" }, error: null }, filters),
    );

    await setServiceArchived("tenant-1", "s1", true);
    expect(filter(filters, "update")).toEqual([{ archived_at: expect.any(String) }]);
    expect(filter(filters, "eq", 1)).toEqual(["tenant_id", "tenant-1"]);

    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, []));
    await expect(setServiceArchived("tenant-1", "s2", true)).rejects.toThrow("Serviço não encontrado.");
  });

  it("setServiceProfessionals insere faltantes e remove excedentes", async () => {
    const linkFilters: AppliedFilter[] = [];
    const writes: AppliedFilter[] = [];
    mocks.from
      .mockImplementationOnce(() => makeBuilder({ data: [{ professional_id: "a" }, { professional_id: "b" }], error: null }, linkFilters))
      .mockImplementation(() => makeBuilder({ data: null, error: null }, writes));

    await setServiceProfessionals("tenant-1", "s1", ["b", "c"]);

    expect(mocks.from).toHaveBeenNthCalledWith(1, "professional_services");
    expect(linkFilters).toHaveLength(3); // select + eq + eq
    // insere c, remove a
    const insertArgs = writes.filter((entry) => entry.method === "insert").map((entry) => entry.args[0]);
    expect(insertArgs).toEqual([
      { tenant_id: "tenant-1", professional_id: "c", service_id: "s1" },
    ]);
    const deleteCalls = writes.filter((entry) => entry.method === "delete");
    expect(deleteCalls).toHaveLength(1);
    const eqCalls = writes
      .filter((entry) => entry.method === "eq")
      .map((entry) => entry.args);
    expect(eqCalls).toContainEqual(["tenant_id", "tenant-1"]);
    expect(eqCalls).toContainEqual(["service_id", "s1"]);
    expect(eqCalls).toContainEqual(["professional_id", "a"]);
  });

  it("setServiceProfessionals sem alvos salva sem vínculos (válido)", async () => {
    const linkFilters: AppliedFilter[] = [];
    const writes: AppliedFilter[] = [];
    mocks.from
      .mockImplementationOnce(() => makeBuilder({ data: [{ professional_id: "a" }], error: null }, linkFilters))
      .mockImplementation(() => makeBuilder({ data: null, error: null }, writes));

    await setServiceProfessionals("tenant-1", "s1", []);

    const insertArgs = writes.filter((entry) => entry.method === "insert").map((entry) => entry.args[0]);
    expect(insertArgs).toEqual([]);
    const deleteCalls = writes.filter((entry) => entry.method === "delete");
    expect(deleteCalls).toHaveLength(1);
  });

  it("listManagedServices mapeia ativos e arquivados com description e archivedAt", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder(
        {
          data: [
            { id: "s1", name: "Corte", description: null, duration_minutes: 40, price_cents: 4500, archived_at: null },
            { id: "s2", name: "Barba", description: "Aparar", duration_minutes: 30, price_cents: 3500, archived_at: "2027-01-01T00:00:00Z" },
          ],
          error: null,
        },
        filters,
      ),
    );

    const services = await listManagedServices("tenant-1");
    expect(services).toEqual([
      { id: "s1", name: "Corte", description: null, durationMinutes: 40, priceCents: 4500, archivedAt: null },
      { id: "s2", name: "Barba", description: "Aparar", durationMinutes: 30, priceCents: 3500, archivedAt: "2027-01-01T00:00:00Z" },
    ]);
    expect(filter(filters, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(filter(filters, "order")).toEqual(["name"]);
  });

  it("listTenantProfessionals devolve apenas ativos em ordem alfabética", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder(
        { data: [{ id: "p1", name: "Ana" }, { id: "p2", name: "Bruno" }], error: null },
        filters,
      ),
    );

    const pros = await listTenantProfessionals("tenant-1");
    expect(pros).toEqual([{ id: "p1", name: "Ana" }, { id: "p2", name: "Bruno" }]);
    expect(filter(filters, "eq", 1)).toEqual(["active", true]);
    expect(filter(filters, "order")).toEqual(["name"]);
  });

  it("listServiceProfessionalLinks agrupa vínculos por serviço", async () => {
    const filters: AppliedFilter[] = [];
    mocks.from.mockImplementation(() =>
      makeBuilder(
        {
          data: [
            { service_id: "s1", professional_id: "p2" },
            { service_id: "s1", professional_id: "p1" },
            { service_id: "s2", professional_id: "p1" },
          ],
          error: null,
        },
        filters,
      ),
    );

    const links = await listServiceProfessionalLinks("tenant-1");
    expect(links).toEqual({ s1: ["p2", "p1"], s2: ["p1"] });
    expect(filter(filters, "eq")).toEqual(["tenant_id", "tenant-1"]);
  });
});

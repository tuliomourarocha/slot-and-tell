import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  archiveService,
  createService,
  restoreService,
  ServiceStateError,
  setServiceProfessionals,
  updateService,
} from "@/modules/catalog";

// Client Supabase mockado (padrão tests/catalog-reads.test.ts): escritas de
// gestão do catálogo. O builder registra os métodos aplicados e resolve o
// resultado enfileirado por chamada de `.from(tabela)`.
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/modules/auth", () => ({
  MODULE_NAME: "auth",
  createSupabaseServerClient: vi.fn(async () => ({ from: mocks.from, rpc: mocks.rpc })),
}));

interface AppliedCall {
  method: string;
  args: unknown[];
}

interface BuilderResult {
  data: unknown;
  error: { message: string } | null;
}

function makeBuilder(result: BuilderResult, calls: AppliedCall[]) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "in", "order", "maybeSingle", "single", "insert", "update", "delete", "rpc"]) {
    builder[method] = vi.fn((...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    });
  }
  builder.then = (
    onFulfilled?: (value: BuilderResult) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise.resolve(result).then(onFulfilled, onRejected);
  return builder;
}

function call(calls: AppliedCall[], method: string, nth = 0): unknown[] | undefined {
  const matches = calls.filter((entry) => entry.method === method);
  return matches[nth]?.args;
}

const input = {
  name: "Corte",
  description: "Corte na tesoura",
  durationMinutes: 40,
  priceCents: 4590,
};

describe("catalog · escritas de gestão (create/update/archive/restore/habilitações)", () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.rpc.mockReset();
  });

  it("createService insere com tenant_id e devolve o id gerado", async () => {
    const calls: AppliedCall[] = [];
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, calls));

    const id = await createService("tenant-1", input);

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.from).toHaveBeenCalledWith("services");
    expect(call(calls, "insert")).toEqual([
      {
        id: expect.any(String),
        tenant_id: "tenant-1",
        name: "Corte",
        description: "Corte na tesoura",
        duration_minutes: 40,
        price_cents: 4590,
      },
    ]);
  });

  it("createService lança erro com contexto quando o insert falha", async () => {
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: { message: "rls negou" } }, []));

    await expect(createService("tenant-1", input)).rejects.toThrow(
      "Não foi possível criar o serviço: rls negou",
    );
  });

  it("updateService grava os campos em serviço ativo (pré-leitura sem erro)", async () => {
    const readCalls: AppliedCall[] = [];
    const writeCalls: AppliedCall[] = [];
    mocks.from
      .mockImplementationOnce(() => makeBuilder({ data: { archived_at: null }, error: null }, readCalls))
      .mockImplementationOnce(() => makeBuilder({ data: null, error: null }, writeCalls));

    await updateService("tenant-1", "service-1", input);

    expect(mocks.from).toHaveBeenCalledTimes(2);
    expect(call(readCalls, "select")).toEqual(["archived_at"]);
    expect(call(readCalls, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(call(readCalls, "eq", 1)).toEqual(["id", "service-1"]);
    expect(call(writeCalls, "update")).toEqual([
      {
        name: "Corte",
        description: "Corte na tesoura",
        duration_minutes: 40,
        price_cents: 4590,
      },
    ]);
    expect(call(writeCalls, "eq", 1)).toEqual(["id", "service-1"]);
  });

  it("updateService bloqueia edição de serviço arquivado com erro de negócio (sem update)", async () => {
    const readCalls: AppliedCall[] = [];
    mocks.from.mockImplementationOnce(() =>
      makeBuilder({ data: { archived_at: "2026-12-01T10:00:00.000Z" }, error: null }, readCalls),
    );

    const promise = updateService("tenant-1", "service-1", input);
    await expect(promise).rejects.toThrow(ServiceStateError);
    await expect(promise).rejects.toThrow(/arquivado/);
    expect(mocks.from).toHaveBeenCalledTimes(1); // só a pré-leitura, nenhum update
    expect(call(readCalls, "update")).toBeUndefined();
  });

  it("updateService rejeita serviço inexistente na empresa", async () => {
    mocks.from.mockImplementationOnce(() => makeBuilder({ data: null, error: null }, []));

    await expect(updateService("tenant-1", "service-404", input)).rejects.toThrow(/não encontrado/);
  });

  it("archiveService marca archived_at agora, confinado à empresa; idempotente", async () => {
    const calls: AppliedCall[] = [];
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, calls));

    await archiveService("tenant-1", "service-1");
    await archiveService("tenant-1", "service-1");

    expect(call(calls, "update")).toEqual([{ archived_at: expect.any(String) }]);
    expect(call(calls, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(call(calls, "eq", 1)).toEqual(["id", "service-1"]);
    expect(mocks.from).toHaveBeenCalledTimes(2);
  });

  it("restoreService limpa archived_at (vínculos permanecem; nenhuma exclusão)", async () => {
    const calls: AppliedCall[] = [];
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, calls));

    await restoreService("tenant-1", "service-1");

    expect(call(calls, "update")).toEqual([{ archived_at: null }]);
    expect(call(calls, "delete")).toBeUndefined();
  });

  it("setServiceProfessionals chama a RPC transacional com os argumentos", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await setServiceProfessionals("tenant-1", "service-1", ["pro-b", "pro-a"]);

    expect(mocks.rpc).toHaveBeenCalledWith("set_service_professionals", {
      p_tenant_id: "tenant-1",
      p_service_id: "service-1",
      p_professional_ids: ["pro-b", "pro-a"],
    });
  });

  it("setServiceProfessionals aceita lista vazia (limpar habilitações)", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await setServiceProfessionals("tenant-1", "service-1", []);

    expect(mocks.rpc).toHaveBeenCalledWith(
      "set_service_professionals",
      expect.objectContaining({ p_professional_ids: [] }),
    );
  });

  it("setServiceProfessionals lança erro com contexto quando a RPC falha", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "fk cruzada" } });

    await expect(setServiceProfessionals("tenant-1", "service-1", ["pro-b"])).rejects.toThrow(
      "Não foi possível salvar as habilitações: fk cruzada",
    );
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  archiveService,
  createProfessional,
  createService,
  linkProfessionalMembership,
  ProfessionalStateError,
  restoreService,
  ServiceStateError,
  setProfessionalActive,
  setServiceProfessionals,
  unlinkProfessionalMembership,
  updateProfessional,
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

describe("catalog · profissionais e vínculos de acesso (issue #11)", () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.rpc.mockReset();
  });

  it("createProfessional insere com tenant_id (ativo por padrão no banco) e devolve o id", async () => {
    const calls: AppliedCall[] = [];
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, calls));

    const id = await createProfessional("tenant-1", { name: "Ana Souza" });

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.from).toHaveBeenCalledWith("professionals");
    expect(call(calls, "insert")).toEqual([
      { id: expect.any(String), tenant_id: "tenant-1", name: "Ana Souza" },
    ]);
  });

  it("createProfessional lança erro com contexto quando o insert falha", async () => {
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: { message: "rls negou" } }, []));

    await expect(createProfessional("tenant-1", { name: "Ana Souza" })).rejects.toThrow(
      "Não foi possível criar o profissional: rls negou",
    );
  });

  it("updateProfessional renomeia com pré-leitura confinada ao tenant", async () => {
    const readCalls: AppliedCall[] = [];
    const writeCalls: AppliedCall[] = [];
    mocks.from
      .mockImplementationOnce(() => makeBuilder({ data: { id: "pro-1" }, error: null }, readCalls))
      .mockImplementationOnce(() => makeBuilder({ data: null, error: null }, writeCalls));

    await updateProfessional("tenant-1", "pro-1", { name: "Ana S." });

    expect(mocks.from).toHaveBeenCalledTimes(2);
    expect(call(readCalls, "select")).toEqual(["id"]);
    expect(call(readCalls, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(call(readCalls, "eq", 1)).toEqual(["id", "pro-1"]);
    expect(call(writeCalls, "update")).toEqual([{ name: "Ana S." }]);
    expect(call(writeCalls, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(call(writeCalls, "eq", 1)).toEqual(["id", "pro-1"]);
  });

  it("updateProfessional rejeita profissional inexistente com erro de negócio (sem update)", async () => {
    mocks.from.mockImplementationOnce(() => makeBuilder({ data: null, error: null }, []));

    const promise = updateProfessional("tenant-1", "pro-404", { name: "X" });
    await expect(promise).rejects.toThrow(ProfessionalStateError);
    await expect(promise).rejects.toThrow(/não encontrado/);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it("setProfessionalActive grava active, confinado ao tenant; idempotente e sem delete", async () => {
    const calls: AppliedCall[] = [];
    mocks.from.mockImplementation(() => makeBuilder({ data: null, error: null }, calls));

    await setProfessionalActive("tenant-1", "pro-1", false);
    await setProfessionalActive("tenant-1", "pro-1", false);

    expect(call(calls, "update")).toEqual([{ active: false }]);
    expect(call(calls, "eq")).toEqual(["tenant_id", "tenant-1"]);
    expect(call(calls, "eq", 1)).toEqual(["id", "pro-1"]);
    expect(call(calls, "delete")).toBeUndefined();
    expect(mocks.from).toHaveBeenCalledTimes(2);
  });

  it("linkProfessionalMembership chama a RPC security definer com os argumentos", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await linkProfessionalMembership("tenant-1", "pro-1", "ana@empresa.com");

    expect(mocks.rpc).toHaveBeenCalledWith("link_professional_membership", {
      p_tenant_id: "tenant-1",
      p_professional_id: "pro-1",
      p_email: "ana@empresa.com",
    });
  });

  it("e-mail sem conta (P0002) vira erro de negócio orientado", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: {
        code: "P0002",
        message: "Nenhuma conta com este e-mail. A conta precisa existir antes do vínculo.",
      },
    });

    await expect(linkProfessionalMembership("tenant-1", "pro-1", "sem@conta.com")).rejects.toThrow(
      ProfessionalStateError,
    );
    await expect(linkProfessionalMembership("tenant-1", "pro-1", "sem@conta.com")).rejects.toThrow(
      /Nenhuma conta com este e-mail/,
    );
  });

  it("duplicidade de vínculo (23505) vira erro de negócio orientado", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "23505", message: "Este profissional já tem login vinculado nesta empresa." },
    });

    await expect(linkProfessionalMembership("tenant-1", "pro-1", "a@b.com")).rejects.toThrow(
      /já tem login/,
    );
  });

  it("erro desconhecido na RPC de vínculo é falha de infraestrutura (não estado)", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "rls negou" } });

    await expect(linkProfessionalMembership("tenant-1", "pro-1", "a@b.com")).rejects.toThrow(
      "Não foi possível vincular a conta: rls negou",
    );
  });

  it("unlinkProfessionalMembership chama a RPC idempotente", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await unlinkProfessionalMembership("tenant-1", "pro-1");

    expect(mocks.rpc).toHaveBeenCalledWith("unlink_professional_membership", {
      p_tenant_id: "tenant-1",
      p_professional_id: "pro-1",
    });
  });

  it("unlinkProfessionalMembership lança erro com contexto quando a RPC falha", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "papel insuficiente" } });

    await expect(unlinkProfessionalMembership("tenant-1", "pro-1")).rejects.toThrow(
      "Não foi possível desvincular a conta: papel insuficiente",
    );
  });
});

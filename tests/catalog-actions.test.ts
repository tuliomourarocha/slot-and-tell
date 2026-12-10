import { beforeEach, describe, expect, it, vi } from "vitest";

// Actions de /portal/servicos com guard de papel (issue #9, T5). next/navigation
// e next/cache mockados: redirect() lança marcador NEXT_REDIRECT:<url> para
// asserção; revalidatePath é espiado. Os módulos auth/catalog mantêm a matriz
// D3 e a validação reais — só sessão/vínculos e escritas são substituídos.
const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listMemberships: vi.fn(),
  getActiveMembership: vi.fn(),
  createService: vi.fn(),
  updateService: vi.fn(),
  archiveService: vi.fn(),
  restoreService: vi.fn(),
  setServiceProfessionals: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("@/modules/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/auth")>();
  return {
    ...actual,
    getSession: mocks.getSession,
    listMemberships: mocks.listMemberships,
    getActiveMembership: mocks.getActiveMembership,
  };
});

vi.mock("@/modules/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/catalog")>();
  return {
    ...actual,
    createService: mocks.createService,
    updateService: mocks.updateService,
    archiveService: mocks.archiveService,
    restoreService: mocks.restoreService,
    setServiceProfessionals: mocks.setServiceProfessionals,
  };
});

import {
  archiveServiceAction,
  createServiceAction,
  restoreServiceAction,
  updateServiceAction,
} from "@/app/actions/catalog";
import type { ServiceFormState } from "@/app/actions/catalog";
import { ServiceStateError } from "@/modules/catalog";

const admin = {
  tenantId: "tenant-1",
  tenantName: "Barbearia Vila Nova",
  role: "admin" as const,
  professionalId: null,
};

const professional = {
  tenantId: "tenant-1",
  tenantName: "Barbearia Vila Nova",
  role: "professional" as const,
  professionalId: "pro-1",
};

const formData = (over: Record<string, string | string[]> = {}): FormData => {
  const form = new FormData();
  form.set("name", "Corte");
  form.set("description", "Corte na tesoura");
  form.set("durationMinutes", "40");
  form.set("price", "45,90");
  for (const [key, value] of Object.entries(over)) {
    if (Array.isArray(value)) {
      for (const item of value) form.append(key, item);
    } else {
      form.set(key, value);
    }
  }
  return form;
};

const expectState = (): ServiceFormState => ({
  error: null,
  errors: {},
  values: { name: "", description: "", durationMinutes: "", price: "" },
});

describe("catalog · server actions com guard de papel", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.getSession.mockResolvedValue({ id: "user-1", email: "a@b.c", name: "Ana" });
    mocks.listMemberships.mockResolvedValue([admin]);
    mocks.getActiveMembership.mockResolvedValue(admin);
  });

  it("admin cria serviço + habilitações e é redirecionado à lista", async () => {
    mocks.createService.mockResolvedValue("service-9");
    mocks.setServiceProfessionals.mockResolvedValue(undefined);

    await expect(
      createServiceAction(expectState(), formData({ habilitacoes: ["b1", "b2"] })),
    ).rejects.toThrow("NEXT_REDIRECT:/portal/servicos");

    expect(mocks.createService).toHaveBeenCalledWith("tenant-1", {
      name: "Corte",
      description: "Corte na tesoura",
      durationMinutes: 40,
      priceCents: 4590,
    });
    expect(mocks.setServiceProfessionals).toHaveBeenCalledWith("tenant-1", "service-9", [
      "b1",
      "b2",
    ]);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/servicos");
  });

  it("dados inválidos não geram gravação nenhuma e os valores digitados voltam", async () => {
    const state = await createServiceAction(
      expectState(),
      formData({ name: "Corte sujo  ", durationMinutes: "0", price: "45,90" }),
    );

    expect(state.error).toBeNull();
    expect(state.errors.durationMinutes).toBeDefined();
    expect(state.errors.name).toBeUndefined();
    expect(state.values.name).toBe("Corte sujo  "); // eco sem alteração
    expect(state.values.durationMinutes).toBe("0");
    expect(mocks.createService).not.toHaveBeenCalled();
    expect(mocks.setServiceProfessionals).not.toHaveBeenCalled();
  });

  it("preço ambíguo é rejeitado por campo, sem tocar o Supabase", async () => {
    const state = await createServiceAction(expectState(), formData({ price: "1.234,56" }));

    expect(state.errors.price).toContain("ambíguo");
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  it("papel sem permissão (professional) recebe erro e nada é escrito", async () => {
    mocks.listMemberships.mockResolvedValue([professional]);
    mocks.getActiveMembership.mockResolvedValue(professional);

    const state = await createServiceAction(expectState(), formData());

    expect(state.error).toMatch(/papel/i);
    expect(mocks.createService).not.toHaveBeenCalled();
    expect(mocks.setServiceProfessionals).not.toHaveBeenCalled();
  });

  it("sessão ausente redireciona ao login sem escrever", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(createServiceAction(expectState(), formData())).rejects.toThrow(
      "NEXT_REDIRECT:/login",
    );
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  it("admin atualiza serviço ativo + habilitações e é redirecionado", async () => {
    mocks.updateService.mockResolvedValue(undefined);
    mocks.setServiceProfessionals.mockResolvedValue(undefined);

    await expect(
      updateServiceAction(expectState(), formData({ serviceId: "service-1", habilitacoes: ["b2"] })),
    ).rejects.toThrow("NEXT_REDIRECT:/portal/servicos");

    expect(mocks.updateService).toHaveBeenCalledWith("tenant-1", "service-1", {
      name: "Corte",
      description: "Corte na tesoura",
      durationMinutes: 40,
      priceCents: 4590,
    });
    expect(mocks.setServiceProfessionals).toHaveBeenCalledWith("tenant-1", "service-1", ["b2"]);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/servicos");
  });

  it("serviço arquivado vira erro de negócio e habilitações não são tocadas", async () => {
    mocks.updateService.mockRejectedValue(
      new ServiceStateError("Este serviço está arquivado. Restaure-o na lista de serviços para poder editar."),
    );

    const state = await updateServiceAction(
      expectState(),
      formData({ serviceId: "service-1", price: "55,00" }),
    );

    expect(state.error).toMatch(/arquivado/);
    expect(state.values.price).toBe("55,00");
    expect(mocks.setServiceProfessionals).not.toHaveBeenCalled();
  });

  it("falha ao salvar habilitações informa próximo passo sem redirecionar", async () => {
    mocks.updateService.mockResolvedValue(undefined);
    mocks.setServiceProfessionals.mockRejectedValue(new Error("boom"));

    const state = await updateServiceAction(
      expectState(),
      formData({ serviceId: "service-1" }),
    );

    expect(state.error).toMatch(/habilitações/);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("falha de escrita genérica não vaza detalhes do banco", async () => {
    mocks.updateService.mockRejectedValue(new Error("new row violates row-level security policy"));

    const state = await updateServiceAction(expectState(), formData({ serviceId: "service-1" }));

    expect(state.error).toMatch(/não foi possível salvar o serviço/i);
    expect(state.error).not.toMatch(/row-level|policy/i);
  });

  it("admin arquiva e restaura por form action direta", async () => {
    mocks.archiveService.mockResolvedValue(undefined);
    await expect(archiveServiceAction(formData({ serviceId: "service-1" }))).rejects.toThrow(
      "NEXT_REDIRECT:/portal/servicos",
    );
    expect(mocks.archiveService).toHaveBeenCalledWith("tenant-1", "service-1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/servicos");

    mocks.revalidatePath.mockClear();
    mocks.restoreService.mockResolvedValue(undefined);
    await expect(restoreServiceAction(formData({ serviceId: "service-1" }))).rejects.toThrow(
      "NEXT_REDIRECT:/portal/servicos",
    );
    expect(mocks.restoreService).toHaveBeenCalledWith("tenant-1", "service-1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/servicos");
  });

  it("archive sem permissão é no-op: nenhuma mutação acontece", async () => {
    mocks.listMemberships.mockResolvedValue([professional]);
    mocks.getActiveMembership.mockResolvedValue(professional);

    await expect(archiveServiceAction(formData({ serviceId: "service-1" }))).resolves.toBeUndefined();

    expect(mocks.archiveService).not.toHaveBeenCalled();
  });
});

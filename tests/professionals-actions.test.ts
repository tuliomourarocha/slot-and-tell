import { beforeEach, describe, expect, it, vi } from "vitest";

// Actions de /portal/equipe (issue #11, T3) com guard admin-only. next/navigation
// e next/cache mockados (padrão tests/catalog-actions.test.ts): redirect() lança
// marcador NEXT_REDIRECT:<url>; revalidatePath é espiado. As validações reais
// (parseProfessionalInput, decidePortalAccess) permanecem — só sessão/vínculos
// e escritas são substituídos.
const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listMemberships: vi.fn(),
  getActiveMembership: vi.fn(),
  createProfessional: vi.fn(),
  updateProfessional: vi.fn(),
  setProfessionalActive: vi.fn(),
  linkProfessionalMembership: vi.fn(),
  unlinkProfessionalMembership: vi.fn(),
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
    createProfessional: mocks.createProfessional,
    updateProfessional: mocks.updateProfessional,
    setProfessionalActive: mocks.setProfessionalActive,
    linkProfessionalMembership: mocks.linkProfessionalMembership,
    unlinkProfessionalMembership: mocks.unlinkProfessionalMembership,
  };
});

import {
  createProfessionalAction,
  linkProfessionalMembershipAction,
  setProfessionalActiveAction,
  unlinkProfessionalMembershipAction,
  updateProfessionalAction,
  type LinkFormState,
  type ProfessionalFormState,
} from "@/app/actions/professionals";
import { ProfessionalStateError } from "@/modules/catalog";

const admin = {
  tenantId: "tenant-1",
  tenantName: "Barbearia Vila Nova",
  role: "admin" as const,
  professionalId: null,
};

const receptionist = {
  tenantId: "tenant-1",
  tenantName: "Barbearia Vila Nova",
  role: "receptionist" as const,
  professionalId: null,
};

const formData = (over: Record<string, string> = {}): FormData => {
  const form = new FormData();
  form.set("name", "Ana Souza");
  form.set("professionalId", "pro-1");
  form.set("email", "ana@empresa.com");
  for (const [key, value] of Object.entries(over)) form.set(key, value);
  return form;
};

const professionalState = (): ProfessionalFormState => ({
  error: null,
  errors: {},
  values: { name: "" },
});

const linkState = (): LinkFormState => ({ error: null, values: { email: "" } });

describe("equipe · server actions com guard admin (issue #11)", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.getSession.mockResolvedValue({ id: "user-1", email: "a@b.c", name: "Ana" });
    mocks.listMemberships.mockResolvedValue([admin]);
    mocks.getActiveMembership.mockResolvedValue(admin);
  });

  it("admin cria profissional e a lista é revalidada", async () => {
    mocks.createProfessional.mockResolvedValue("pro-9");

    await expect(createProfessionalAction(professionalState(), formData())).rejects.toThrow(
      "NEXT_REDIRECT:/portal/equipe",
    );

    expect(mocks.createProfessional).toHaveBeenCalledWith("tenant-1", { name: "Ana Souza" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/equipe");
  });

  it("nome inválido não grava e volta como erro de campo com eco", async () => {
    const state = await createProfessionalAction(professionalState(), formData({ name: "   " }));

    expect(state.errors.name).toBeDefined();
    expect(state.values.name).toBe("   ");
    expect(mocks.createProfessional).not.toHaveBeenCalled();
  });

  it("recepção (área de leitura) recebe erro e nada é escrito", async () => {
    mocks.listMemberships.mockResolvedValue([receptionist]);
    mocks.getActiveMembership.mockResolvedValue(receptionist);

    const state = await createProfessionalAction(professionalState(), formData());

    expect(state.error).toMatch(/papel não permite/i);
    expect(mocks.createProfessional).not.toHaveBeenCalled();
  });

  it("sessão ausente redireciona ao login sem escrever", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(createProfessionalAction(professionalState(), formData())).rejects.toThrow(
      "NEXT_REDIRECT:/login",
    );
    expect(mocks.createProfessional).not.toHaveBeenCalled();
  });

  it("admin renomeia profissional e é redirecionado", async () => {
    mocks.updateProfessional.mockResolvedValue(undefined);

    await expect(
      updateProfessionalAction(professionalState(), formData({ name: "Ana S." })),
    ).rejects.toThrow("NEXT_REDIRECT:/portal/equipe");

    expect(mocks.updateProfessional).toHaveBeenCalledWith("tenant-1", "pro-1", { name: "Ana S." });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/equipe");
  });

  it("profissional inexistente (erro de negócio) vira mensagem de estado", async () => {
    mocks.updateProfessional.mockRejectedValue(
      new ProfessionalStateError(
        "Profissional não encontrado nesta empresa. Atualize a lista e tente de novo.",
      ),
    );

    const state = await updateProfessionalAction(professionalState(), formData({ name: "X" }));

    expect(state.error).toMatch(/não encontrado/);
  });

  it("falha genérica de escrita não vaza detalhes do banco", async () => {
    mocks.updateProfessional.mockRejectedValue(
      new Error("new row violates row-level security policy"),
    );

    const state = await updateProfessionalAction(professionalState(), formData({ name: "X" }));

    expect(state.error).toMatch(/não foi possível salvar o profissional/i);
    expect(state.error).not.toMatch(/row-level|policy/i);
  });

  it("admin desativa/reativa por form action direta", async () => {
    mocks.setProfessionalActive.mockResolvedValue(undefined);
    await expect(setProfessionalActiveAction(formData({ active: "false" }))).rejects.toThrow(
      "NEXT_REDIRECT:/portal/equipe",
    );
    expect(mocks.setProfessionalActive).toHaveBeenCalledWith("tenant-1", "pro-1", false);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/equipe");

    mocks.setProfessionalActive.mockClear();
    mocks.revalidatePath.mockClear();
    await expect(setProfessionalActiveAction(formData({ active: "true" }))).rejects.toThrow(
      "NEXT_REDIRECT:/portal/equipe",
    );
    expect(mocks.setProfessionalActive).toHaveBeenCalledWith("tenant-1", "pro-1", true);
  });

  it("desativar sem permissão é no-op: nenhuma mutação acontece", async () => {
    mocks.listMemberships.mockResolvedValue([receptionist]);
    mocks.getActiveMembership.mockResolvedValue(receptionist);

    await setProfessionalActiveAction(formData({ active: "false" }));

    expect(mocks.setProfessionalActive).not.toHaveBeenCalled();
  });

  it("admin vincula e-mail de conta existente ao profissional", async () => {
    mocks.linkProfessionalMembership.mockResolvedValue(undefined);

    await expect(
      linkProfessionalMembershipAction(linkState(), formData({ professionalId: "pro-2" })),
    ).rejects.toThrow("NEXT_REDIRECT:/portal/equipe");

    expect(mocks.linkProfessionalMembership).toHaveBeenCalledWith(
      "tenant-1",
      "pro-2",
      "ana@empresa.com",
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/equipe");
  });

  it("e-mail malformado é rejeitado antes do Supabase", async () => {
    const state = await linkProfessionalMembershipAction(
      linkState(),
      formData({ email: "sem-arroba" }),
    );

    expect(state.error).toMatch(/inválido/i);
    expect(mocks.linkProfessionalMembership).not.toHaveBeenCalled();
  });

  it("e-mail sem conta mostra mensagem orientada e nenhum vínculo é criado", async () => {
    mocks.linkProfessionalMembership.mockRejectedValue(
      new ProfessionalStateError(
        "Nenhuma conta com este e-mail. A conta precisa existir antes do vínculo.",
      ),
    );

    const state = await linkProfessionalMembershipAction(linkState(), formData());

    expect(state.error).toMatch(/Nenhuma conta com este e-mail/);
    expect(state.values.email).toBe("ana@empresa.com");
  });

  it("falha genérica de vínculo não vaza detalhes do banco", async () => {
    mocks.linkProfessionalMembership.mockRejectedValue(
      new Error("permission denied for table memberships"),
    );

    const state = await linkProfessionalMembershipAction(linkState(), formData());

    expect(state.error).toMatch(/não foi possível vincular/i);
    expect(state.error).not.toMatch(/permission denied/i);
  });

  it("admin desvincula por form action direta (idempotente: RPC delete 0 linhas)", async () => {
    mocks.unlinkProfessionalMembership.mockResolvedValue(undefined);

    await expect(
      unlinkProfessionalMembershipAction(formData({ professionalId: "pro-2" })),
    ).rejects.toThrow("NEXT_REDIRECT:/portal/equipe");

    expect(mocks.unlinkProfessionalMembership).toHaveBeenCalledWith("tenant-1", "pro-2");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/portal/equipe");
  });

  it("desvincular sem permissão é no-op", async () => {
    mocks.listMemberships.mockResolvedValue([receptionist]);
    mocks.getActiveMembership.mockResolvedValue(receptionist);

    await unlinkProfessionalMembershipAction(formData());

    expect(mocks.unlinkProfessionalMembership).not.toHaveBeenCalled();
  });
});

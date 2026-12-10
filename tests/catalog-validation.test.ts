import { describe, expect, it } from "vitest";

import {
  SERVICE_DESCRIPTION_MAX,
  SERVICE_DURATION_MAX,
  SERVICE_NAME_MAX,
  SERVICE_PRICE_MAX_CENTS,
  formatPriceInput,
  parseServiceInput,
} from "@/modules/catalog";
import type { ServiceFormRaw } from "@/modules/catalog";

const valid: ServiceFormRaw = {
  name: "Corte",
  description: "Corte na tesoura",
  durationMinutes: "40",
  price: "45,90",
};

const withRaw = (over: Partial<ServiceFormRaw>): ServiceFormRaw => ({ ...valid, ...over });

describe("catalog · validação server-side do formulário de serviço", () => {
  it("aceita dados válidos e normaliza (trim, descrição vazia → null)", () => {
    const parsed = parseServiceInput({
      name: "  Corte  ",
      description: "   ",
      durationMinutes: " 40 ",
      price: " 45,90 ",
    });

    expect(parsed).toEqual({
      ok: true,
      value: {
        name: "Corte",
        description: null,
        durationMinutes: 40,
        priceCents: 4590,
      },
    });
  });

  it("nome: obrigatório (só espaços), 1 e 120 caracteres válidos, 121 inválido", () => {
    expect(parseServiceInput(withRaw({ name: "   " })).ok).toBe(false);
    expect(parseServiceInput(withRaw({ name: "a" })).ok).toBe(true);
    expect(parseServiceInput(withRaw({ name: "a".repeat(SERVICE_NAME_MAX) })).ok).toBe(true);

    const parsed = parseServiceInput(withRaw({ name: "a".repeat(SERVICE_NAME_MAX + 1) }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.name).toBeDefined();
  });

  it("descrição: até 500 válido, 501 inválido", () => {
    expect(parseServiceInput(withRaw({ description: "a".repeat(SERVICE_DESCRIPTION_MAX) })).ok).toBe(true);

    const parsed = parseServiceInput(
      withRaw({ description: "a".repeat(SERVICE_DESCRIPTION_MAX + 1) }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.description).toBeDefined();
  });

  it("duração: bordas 1 e 1440 válidas; 0, 1441, decimal e texto inválidos", () => {
    expect(parseServiceInput(withRaw({ durationMinutes: "1" })).ok).toBe(true);
    expect(parseServiceInput(withRaw({ durationMinutes: String(SERVICE_DURATION_MAX) })).ok).toBe(true);

    for (const duration of ["0", String(SERVICE_DURATION_MAX + 1), "40.5", "40,5", "abc", ""]) {
      const parsed = parseServiceInput(withRaw({ durationMinutes: duration }));
      expect(parsed.ok, `duração "${duration}" deveria ser rejeitada`).toBe(false);
      if (!parsed.ok) expect(parsed.errors.durationMinutes).toBeDefined();
    }
  });

  it("preço: vírgula, ponto e centavos inteiros mapeiam para centavos", () => {
    expect(parseServiceInput(withRaw({ price: "45,90" }))).toEqual({
      ok: true,
      value: expect.objectContaining({ priceCents: 4590 }),
    });
    expect(parseServiceInput(withRaw({ price: "45.90" }))).toEqual({
      ok: true,
      value: expect.objectContaining({ priceCents: 4590 }),
    });
    expect(parseServiceInput(withRaw({ price: "4590" }))).toEqual({
      ok: true,
      value: expect.objectContaining({ priceCents: 4590 }),
    });
    // Uma casa decimal: "45,9" é R$ 45,90.
    expect(parseServiceInput(withRaw({ price: "45,9" }))).toEqual({
      ok: true,
      value: expect.objectContaining({ priceCents: 4590 }),
    });
    expect(parseServiceInput(withRaw({ price: "0" }))).toEqual({
      ok: true,
      value: expect.objectContaining({ priceCents: 0 }),
    });
    expect(parseServiceInput(withRaw({ price: "0,00" }))).toEqual({
      ok: true,
      value: expect.objectContaining({ priceCents: 0 }),
    });
  });

  it("preço: '1.234,56' e '1.234' são ambíguos e rejeitados com orientação", () => {
    for (const price of ["1.234,56", "1.234", "10.000,00"]) {
      const parsed = parseServiceInput(withRaw({ price }));
      expect(parsed.ok, `preço "${price}" deveria ser ambíguo`).toBe(false);
      if (!parsed.ok) expect(parsed.errors.price).toContain("ambíguo");
    }
  });

  it("preço: mais de duas casas decimais é rejeitado", () => {
    const parsed = parseServiceInput(withRaw({ price: "1234,567" }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.price).toContain("duas casas decimais");
  });

  it("preço: limite superior 10.000.000 centavos (borda)", () => {
    expect(parseServiceInput(withRaw({ price: String(SERVICE_PRICE_MAX_CENTS) })).ok).toBe(true);
    expect(parseServiceInput(withRaw({ price: "100000,00" })).ok).toBe(true);

    const parsed = parseServiceInput(withRaw({ price: String(SERVICE_PRICE_MAX_CENTS + 1) }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.price).toBeDefined();
  });

  it("preço: obrigatório, negativo, símbolo de moeda e texto são rejeitados", () => {
    for (const price of ["", "-45,90", "R$ 45,90", "45,90x", "quarenta"]) {
      const parsed = parseServiceInput(withRaw({ price }));
      expect(parsed.ok, `preço "${price}" deveria ser rejeitado`).toBe(false);
      if (!parsed.ok) expect(parsed.errors.price).toBeDefined();
    }
  });

  it("erros por campo: campos válidos não recebem erro (erro inline por campo)", () => {
    const parsed = parseServiceInput(
      withRaw({ name: "", durationMinutes: "0", price: "abc" }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(Object.keys(parsed.errors).sort()).toEqual(["durationMinutes", "name", "price"]);
    }
  });

  it("formatPriceInput e parse são inversos (eco do valor salvo na edição)", () => {
    expect(formatPriceInput(4590)).toBe("45,90");
    expect(formatPriceInput(4505)).toBe("45,05");
    expect(formatPriceInput(0)).toBe("0,00");
    expect(formatPriceInput(123456)).toBe("1234,56");

    for (const cents of [0, 4590, 4505, 123456, SERVICE_PRICE_MAX_CENTS]) {
      const parsed = parseServiceInput(withRaw({ price: formatPriceInput(cents) }));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.value.priceCents).toBe(cents);
    }
  });
});

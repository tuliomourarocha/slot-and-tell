// Application — validação server-side do formulário de serviço (issue #9, T1).
// Pura: nenhum import de infra/framework (Dependency Rule); bordas cobertas em
// tests/catalog-validation.test.ts. Regras do PLAN:
//   nome trim 1–120 · descrição opcional ≤500 · duração int 1–1440 ·
//   preço "45,90" | "45.90" | "4590" (centavos) → int 0–10.000.000,
//   rejeitando formas ambíguas ("1.234,56") com mensagem que orienta.
import type { ProfessionalInput, ServiceInput } from "../domain/catalog";

export interface ServiceFormRaw {
  name: string;
  description: string;
  durationMinutes: string;
  price: string;
}

export type ServiceFieldKey = "name" | "description" | "durationMinutes" | "price";

export type ServiceFieldErrors = Partial<Record<ServiceFieldKey, string>>;

export type ParsedService =
  | { ok: true; value: ServiceInput }
  | { ok: false; errors: ServiceFieldErrors };

export const SERVICE_NAME_MAX = 120;
export const SERVICE_DESCRIPTION_MAX = 500;
export const SERVICE_DURATION_MIN = 1;
export const SERVICE_DURATION_MAX = 1440; // 24 h
export const SERVICE_PRICE_MAX_CENTS = 10_000_000; // R$ 100.000,00

const NAME_EMPTY = "Informe o nome do serviço (ex.: Corte).";
const NAME_TOO_LONG = `O nome pode ter até ${SERVICE_NAME_MAX} caracteres. Encurte e tente de novo.`;
const DESCRIPTION_TOO_LONG = `A descrição pode ter até ${SERVICE_DESCRIPTION_MAX} caracteres. Encurte e tente de novo.`;
const DURATION_EMPTY = "Informe a duração em minutos (ex.: 40).";
const DURATION_INVALID = "A duração deve ser um número inteiro de minutos, entre 1 e 1440.";
const PRICE_EMPTY = "Informe o preço do serviço (ex.: 45,90).";
const PRICE_FORMAT =
  "Preço inválido. Use vírgula ou ponto como separador decimal (ex.: 45,90) ou informe apenas centavos (ex.: 4590).";
const PRICE_AMBIGUOUS =
  "Preço ambíguo: não use separador de milhar. Digite em reais com até duas casas decimais (ex.: 1234,56) ou em centavos (ex.: 123456).";
const PRICE_DECIMALS = "Use no máximo duas casas decimais no preço (ex.: 45,90).";
const PRICE_TOO_HIGH = "O preço máximo aceito é R$ 100.000,00. Ajuste o valor e tente de novo.";

// Regex módulo-nível: criados uma vez, não a cada chamada do parse (js-hoist-regexp).
// Nenhum tem flag /g — sem estado de lastIndex compartilhado.
const ONLY_DIGITS = /^\d+$/;
const TWO_DECIMALS = /^\d{1,2}$/;
const THOUSANDS_STYLE = /^\d{1,3}[.,]\d{3}$/;
const MANY_DECIMALS = /^\d+[.,]\d{3,}$/;

interface ParsedField<T> {
  /** Valor normalizado — confiável somente quando error é null. */
  value: T;
  error: string | null;
}

function parseNameField(raw: string): ParsedField<string> {
  const name = raw.trim();
  if (name.length === 0) return { value: name, error: NAME_EMPTY };
  if (name.length > SERVICE_NAME_MAX) return { value: name, error: NAME_TOO_LONG };
  return { value: name, error: null };
}

function parseDescriptionField(raw: string): ParsedField<string | null> {
  const description = raw.trim();
  if (description.length === 0) return { value: null, error: null };
  if (description.length > SERVICE_DESCRIPTION_MAX) {
    return { value: description, error: DESCRIPTION_TOO_LONG };
  }
  return { value: description, error: null };
}

function parseDurationField(raw: string): ParsedField<number> {
  const value = raw.trim();
  if (value.length === 0) return { value: 0, error: DURATION_EMPTY };
  if (!ONLY_DIGITS.test(value)) return { value: 0, error: DURATION_INVALID };
  const minutes = Number(value);
  if (minutes < SERVICE_DURATION_MIN || minutes > SERVICE_DURATION_MAX) {
    return { value: 0, error: DURATION_INVALID };
  }
  return { value: minutes, error: null };
}

/**
 * Preço em centavos. Formas aceitas (PLAN): somente dígitos (já em centavos,
 * "4590" → 4590) e decimal com um único separador e até duas casas
 * ("45,90" | "45.90" | "45,9" → 4590). "1.234,56" é ambíguo por design e
 * rejeitado com orientação, em vez de adivinhar.
 */
function parsePriceField(raw: string): ParsedField<number> {
  const value = raw.trim();
  if (value.length === 0) return { value: 0, error: PRICE_EMPTY };

  // Somente dígitos: valor já em centavos. Comprimento limitado evita
  // imprecisão de Number em strings longas antes da checagem de limite.
  if (ONLY_DIGITS.test(value)) {
    if (value.length > 9) return { value: 0, error: PRICE_TOO_HIGH };
    const cents = Number(value);
    return cents > SERVICE_PRICE_MAX_CENTS ? { value: 0, error: PRICE_TOO_HIGH } : { value: cents, error: null };
  }

  // Vírgula e ponto juntos: notação de milhar ("1.234,56") — ambígua.
  if (value.includes(".") && value.includes(",")) return { value: 0, error: PRICE_AMBIGUOUS };

  // Um único separador, até duas casas decimais.
  const parts = value.replace(",", ".").split(".");
  const reais = parts[0] ?? "";
  const decimals = parts[1];
  if (parts.length === 2 && ONLY_DIGITS.test(reais) && TWO_DECIMALS.test(decimals ?? "")) {
    const cents = Number(reais) * 100 + Number((decimals ?? "").padEnd(2, "0"));
    return cents > SERVICE_PRICE_MAX_CENTS ? { value: 0, error: PRICE_TOO_HIGH } : { value: cents, error: null };
  }

  // "1.234" (milhar) ou "45,905" (três casas): rejeita orientando.
  if (THOUSANDS_STYLE.test(value)) return { value: 0, error: PRICE_AMBIGUOUS };
  if (MANY_DECIMALS.test(value)) return { value: 0, error: PRICE_DECIMALS };

  return { value: 0, error: PRICE_FORMAT };
}

export const PROFESSIONAL_NAME_MAX = 120;

const PROFESSIONAL_NAME_EMPTY = "Informe o nome do profissional (ex.: Ana Souza).";
const PROFESSIONAL_NAME_TOO_LONG = `O nome pode ter até ${PROFESSIONAL_NAME_MAX} caracteres. Encurte e tente de novo.`;

export type ProfessionalFieldErrors = { name?: string };

export type ParsedProfessional =
  | { ok: true; value: ProfessionalInput }
  | { ok: false; errors: ProfessionalFieldErrors };

/** Valida o nome do profissional (issue #11): trim, 1–120 caracteres. */
export function parseProfessionalInput(name: string): ParsedProfessional {
  const trimmed = name.trim();
  if (trimmed.length === 0) return { ok: false, errors: { name: PROFESSIONAL_NAME_EMPTY } };
  if (trimmed.length > PROFESSIONAL_NAME_MAX) {
    return { ok: false, errors: { name: PROFESSIONAL_NAME_TOO_LONG } };
  }
  return { ok: true, value: { name: trimmed } };
}

/** Valida o formulário completo; devolve erros por campo ou o valor pronto. */
export function parseServiceInput(raw: ServiceFormRaw): ParsedService {
  const name = parseNameField(raw.name);
  const description = parseDescriptionField(raw.description);
  const duration = parseDurationField(raw.durationMinutes);
  const price = parsePriceField(raw.price);

  const errors: ServiceFieldErrors = {};
  if (name.error) errors.name = name.error;
  if (description.error) errors.description = description.error;
  if (duration.error) errors.durationMinutes = duration.error;
  if (price.error) errors.price = price.error;

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      name: name.value,
      description: description.value,
      durationMinutes: duration.value,
      priceCents: price.value,
    },
  };
}

/** Centavos → texto do input ("4590" → "45,90"), inverso do parse decimal. */
export function formatPriceInput(priceCents: number): string {
  return (priceCents / 100).toFixed(2).replace(".", ",");
}

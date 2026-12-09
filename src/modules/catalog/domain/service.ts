// Domínio — validação pura de entrada para escrita de serviços (issue #9).
// Sem framework: tipos e funções puras, estilo `parseRole` (src/modules/auth/domain/role.ts).
export interface ServiceDraft {
  name: string;
  description: string | null;
  /** Duração em minutos. */
  durationMinutes: number;
  /** Preço em centavos (unidades mínimas, p. ex. BRL centavos). */
  priceCents: number;
}

/** Erro de validação de draft com identificação do campo. */
export class ServiceDraftError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
    this.name = "ServiceDraftError";
  }
}

const NAME_MAX = 80;
const DESCRIPTION_MAX = 500;
const DURATION_MIN = 1;
const DURATION_MAX = 1440;
const DECIMALS_MAX = 2;

/** Nome: obrigatório, 1 a 80 caracteres após trim. */
function parseName(value: unknown): string {
  const text = String(value ?? "").trim();
  if (text.length === 0) throw new ServiceDraftError("name", "O nome do serviço é obrigatório.");
  if (text.length > NAME_MAX) throw new ServiceDraftError("name", `O nome deve ter no máximo ${NAME_MAX} caracteres.`);
  return text;
}

/** Descrição: opcional, vazia vira null, no máximo 500 caracteres. */
function parseDescription(value: unknown): string | null {
  const text = value === null || value === undefined ? "" : String(value).trim();
  if (text.length === 0) return null;
  if (text.length > DESCRIPTION_MAX) throw new ServiceDraftError("description", `A descrição deve ter no máximo ${DESCRIPTION_MAX} caracteres.`);
  return text;
}

/** Duração: inteiro entre 1 e 1.440 minutos. */
function parseDurationMinutes(value: unknown): number {
  const text = value === null || value === undefined ? "" : String(value).trim();
  if (text.length === 0) throw new ServiceDraftError("durationMinutes", "Informe a duração em minutos.");
  const n = Number(text);
  if (!Number.isInteger(n) || n < DURATION_MIN || n > DURATION_MAX)
    throw new ServiceDraftError("durationMinutes", `A duração deve ser um número inteiro entre ${DURATION_MIN} e ${DURATION_MAX} minutos.`);
  return n;
}

/** Preço em reais: >= 0, no máximo 2 casas decimais, convertido para centavos via round. */
function parsePriceReais(value: unknown): number {
  const text = value === null || value === undefined ? "" : String(value).trim().replace(",", ".");
  if (text.length === 0) throw new ServiceDraftError("priceCents", "Informe o preço.");
  const match = text.match(/^-?\d+(?:\.(\d+))?$/);
  if (!match) throw new ServiceDraftError("priceCents", "Informe um preço válido.");
  const decimals = match[1]?.length ?? 0;
  if (decimals > DECIMALS_MAX) throw new ServiceDraftError("priceCents", `O preço deve ter no máximo ${DECIMALS_MAX} casas decimais.`);
  const reais = Number(text);
  if (!Number.isFinite(reais) || reais < 0) throw new ServiceDraftError("priceCents", "O preço não pode ser negativo.");
  return Math.round(reais * 100);
}

/** Converte dados brutos do formulário em ServiceDraft validado; lança ServiceDraftError em campo inválido. */
export function parseServiceDraft(input: {
  name: unknown;
  description: unknown;
  durationMinutes: unknown;
  priceReais: unknown;
}): ServiceDraft {
  return {
    name: parseName(input.name),
    description: parseDescription(input.description),
    durationMinutes: parseDurationMinutes(input.durationMinutes),
    priceCents: parsePriceReais(input.priceReais),
  };
}

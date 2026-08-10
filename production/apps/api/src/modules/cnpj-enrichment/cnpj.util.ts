/**
 * Fase 15 (doc 12 §3) — validação real de CNPJ (dígito verificador, algoritmo módulo 11
 * oficial da Receita Federal), fail-fast ANTES de qualquer chamada à API externa (critério
 * explícito desta fase: "nunca gastar uma chamada de API com CNPJ obviamente inválido").
 */

const FIRST_DIGIT_WEIGHTS = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const SECOND_DIGIT_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

export function normalizeCnpj(raw: string): string {
  return raw.replace(/\D/g, "");
}

function checkDigit(digits: number[], weights: number[]): number {
  const sum = digits.reduce((acc, digit, index) => acc + digit * weights[index]!, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

/** `true` só para 14 dígitos numéricos com os 2 dígitos verificadores reais corretos — nunca aceita sequência repetida (ex. "00000000000000", formalmente reprovada pelo próprio algoritmo da Receita, mas checada à parte por clareza). */
export function isValidCnpj(raw: string): boolean {
  const digits = normalizeCnpj(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const numbers = digits.split("").map(Number);
  const firstCheck = checkDigit(numbers.slice(0, 12), FIRST_DIGIT_WEIGHTS);
  if (firstCheck !== numbers[12]) return false;
  const secondCheck = checkDigit(numbers.slice(0, 13), SECOND_DIGIT_WEIGHTS);
  return secondCheck === numbers[13];
}

export function formatCnpj(raw: string): string {
  const digits = normalizeCnpj(raw);
  if (digits.length !== 14) return raw;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

/** Primeiro CNPJ formatado ou não-formatado encontrado num texto livre (usado sobre o texto extraído de um PDF real) — só candidato, ainda precisa passar por `isValidCnpj`. */
export function findCnpjCandidateInText(text: string): string | null {
  const formatted = text.match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g);
  if (!formatted) return null;
  for (const candidate of formatted) {
    if (isValidCnpj(candidate)) return normalizeCnpj(candidate);
  }
  return null;
}

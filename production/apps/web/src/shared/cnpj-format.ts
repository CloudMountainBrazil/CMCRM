/**
 * Duplicado deliberadamente de `apps/api/src/modules/cnpj-enrichment/cnpj.util.ts`
 * (mesmo motivo já usado no projeto para `agent-catalog.ts`: frontend/backend são bundles
 * independentes, sem pacote compartilhado de utils puros) — só a validação e a formatação,
 * usadas aqui para decidir se vale consultar o backend e para dizer à pessoa que o dígito
 * não confere. A validação REAL do servidor segue sendo a fonte de verdade: este arquivo
 * nunca autoriza nada, só evita gastar uma consulta com um CNPJ obviamente errado.
 */
const FIRST_DIGIT_WEIGHTS = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const SECOND_DIGIT_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function checkDigit(digits: number[], weights: number[]): number {
  const sum = digits.reduce((acc, digit, index) => acc + digit * weights[index]!, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

export function onlyDigits(raw: string): string {
  return raw.replace(/\D/g, "");
}

export function isValidCnpjFormat(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const numbers = digits.split("").map(Number);
  const firstCheck = checkDigit(numbers.slice(0, 12), FIRST_DIGIT_WEIGHTS);
  if (firstCheck !== numbers[12]) return false;
  const secondCheck = checkDigit(numbers.slice(0, 13), SECOND_DIGIT_WEIGHTS);
  return secondCheck === numbers[13];
}

/** `00.000.000/0001-00`. Devolve a entrada intacta quando não há 14 dígitos — nunca formata pela metade. */
export function formatCnpj(raw: string): string {
  const digits = onlyDigits(raw);
  if (digits.length !== 14) return raw;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

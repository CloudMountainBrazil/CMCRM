/**
 * Duplicado deliberadamente de `apps/api/src/modules/cnpj-enrichment/cnpj.util.ts`
 * (mesmo motivo já usado no projeto para `agent-catalog.ts`: frontend/backend são bundles
 * independentes, sem pacote compartilhado de utils puros) — só a validação (usada aqui para
 * decidir se vale consultar o backend ao sair do campo, nunca para pular a validação REAL do
 * servidor, que segue sendo a fonte de verdade).
 */
const FIRST_DIGIT_WEIGHTS = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const SECOND_DIGIT_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function checkDigit(digits: number[], weights: number[]): number {
  const sum = digits.reduce((acc, digit, index) => acc + digit * weights[index]!, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

export function isValidCnpjFormat(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const numbers = digits.split("").map(Number);
  const firstCheck = checkDigit(numbers.slice(0, 12), FIRST_DIGIT_WEIGHTS);
  if (firstCheck !== numbers[12]) return false;
  const secondCheck = checkDigit(numbers.slice(0, 13), SECOND_DIGIT_WEIGHTS);
  return secondCheck === numbers[13];
}

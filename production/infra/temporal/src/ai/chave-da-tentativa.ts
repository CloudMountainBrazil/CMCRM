import { Context } from "@temporalio/activity";

/**
 * Obra "Cobrança de IA à prova de reenvio", decisão do dono de 12/11/2026: "chave nova por
 * tentativa". O workflow gera a chave UMA vez (`uuid4`); dentro da Activity ela vira
 * `<chave>:<attempt>`. Assim o retry INTERNO (429/5xx/rede, `callWithRetry`) reusa a mesma chave,
 * mas quando o orquestrador refaz a etapa inteira (nova tentativa da Activity) a chave é outra
 * e a chamada é cobrada de novo, como hoje — com a chave fixa, uma etapa que perdeu a resposta
 * falharia para sempre no 409 da fase 2. Formato aceito pelo proxy: 1-200 caracteres [A-Za-z0-9._:-].
 * Sem chave de entrada (workflow em voo antigo), devolve `undefined` e o gateway sorteia uma.
 */
export function chaveDaTentativa(chave: string | undefined): string | undefined {
  if (!chave) return undefined;
  let attempt = 1;
  try {
    attempt = Context.current().info.attempt;
  } catch {
    // fora de uma Activity (chamada direta em teste): tentativa 1.
  }
  return `${chave}:${attempt}`;
}

import { Logger } from "@nestjs/common";
import type { Kysely } from "kysely";
import { construirOfflineFallback, type Database } from "db";

const logger = new Logger("IAcache");

/**
 * IAcache (D17, contrato C1 §2b): o fallback direto ao provedor das chamadas SÍNCRONAS da API
 * (explicação de pontuação do lead, ficha do PreSales, CNPJ por imagem), com as MESMAS regras do
 * worker (`opcoesDoGateway`, activities.ts): quem decide é o `ai-gateway` — só status 0 ou 5xx do
 * proxy (nunca 4xx), saldo do teto, validade do envelope e relógio íntegro, conferidos a CADA
 * chamada. Aqui só se monta a entrada.
 *
 * Sem cache de processo (mesma disciplina da chave da instalação) e sem nunca derrubar a chamada
 * normal: qualquer falha ao ler a configuração offline vira "sem fallback" (D16 puro).
 */
export async function opcoesOfflineDaApi(
  db: Kysely<Database>,
): Promise<{ offline?: NonNullable<Awaited<ReturnType<typeof construirOfflineFallback>>> }> {
  try {
    const offline = await construirOfflineFallback(db);
    return offline ? { offline } : {};
  } catch (erro) {
    logger.warn(
      `falha ao ler a configuração offline; seguindo sem fallback: ${erro instanceof Error ? erro.message : String(erro)}`,
    );
    return {};
  }
}

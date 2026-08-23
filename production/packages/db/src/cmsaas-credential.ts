import type { Kysely } from "kysely";
import { decryptSecret } from "integrations-security";
import type { Database } from "./types.js";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 6 (ADR 0013 §2.4, decisão D8):
 * **fonte única** da API key da instalação contra o CMSaaS.
 *
 * ## O problema que isto resolve
 *
 * Até aqui `CMSAAS_INSTALLATION_API_KEY` era lida de `process.env` em **três** pontos, por **dois
 * processos distintos**, cada um com o seu próprio `.env`:
 *
 * | ponto | processo | para quê |
 * |---|---|---|
 * | `infra/temporal/src/activities.ts` (`runCmsaasHeartbeat`) | worker Temporal | heartbeat |
 * | `infra/temporal/src/activities.ts` (`callCmsaasAiProxyTest`) | worker Temporal | ai-proxy |
 * | `apps/api/src/modules/billing/ai-usage.service.ts` | API | consumo de IA |
 *
 * É a armadilha da lista escrita duas vezes, na forma de credencial: trocar a chave exigia editar
 * dois arquivos em dois processos e reiniciar os dois, e esquecer um deixava metade da instalação
 * autenticando com a chave antiga — sem erro visível até a chave velha ser revogada.
 *
 * ## Por que isto NÃO tem cache
 *
 * Deliberado, e é o ponto inteiro da decisão D8: o worker **relê a cada execução**, não só no
 * boot. Um cache de processo aqui reintroduziria exatamente o defeito que a mudança elimina —
 * trocar a chave pela tela funcionaria na API (processo curto, por requisição) e não no worker
 * (processo longo), até alguém reiniciá-lo. Uma leitura de uma linha por heartbeat, num intervalo
 * de 1800s, não é um custo que valha esse risco.
 *
 * ## Precedência, e por que o `.env` continua existindo
 *
 * O banco vence. O `.env` fica como **fallback de bootstrap**: numa instalação recém-criada não há
 * linha nenhuma na tabela, e sem esse caminho o primeiro heartbeat não teria como acontecer — o
 * que também impediria de configurar a chave pela tela, já que a tela precisa da instalação viva.
 * `source` volta junto justamente para a tela poder dizer de onde a chave em uso veio, em vez de
 * afirmar que está "configurada" sem dizer onde.
 */
export type CmsaasApiKeySource = "banco" | "env" | "ausente";

export interface CmsaasApiKeyResolution {
  apiKey: string;
  source: CmsaasApiKeySource;
  /** Últimos 4 caracteres da chave em uso, ou `null`. Nunca a chave. */
  maskedHint: string | null;
}

export function maskedHintOf(plaintext: string): string | null {
  const trimmed = plaintext.trim();
  return trimmed.length >= 4 ? trimmed.slice(-4) : null;
}

export async function resolveCmsaasApiKey(db: Kysely<Database>): Promise<CmsaasApiKeyResolution> {
  const row = await db
    .selectFrom("platform_cmsaas_credential")
    .select(["api_key_encrypted", "masked_hint"])
    .where("id", "=", "singleton")
    .executeTakeFirst();

  if (row) {
    // Uma credencial que não decifra é um erro real e precisa aparecer como erro real — nunca cair
    // em silêncio para o `.env`, que é justamente o estado ambíguo que esta tabela veio eliminar
    // (a instalação usaria uma chave que ninguém configurou e a tela diria que está tudo certo).
    // Fail-fast do `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` ausente/errado vem de `decryptSecret`.
    const apiKey = decryptSecret(row.api_key_encrypted);
    return { apiKey, source: "banco", maskedHint: row.masked_hint ?? maskedHintOf(apiKey) };
  }

  const doEnv = process.env.CMSAAS_INSTALLATION_API_KEY ?? "";
  if (doEnv) return { apiKey: doEnv, source: "env", maskedHint: maskedHintOf(doEnv) };

  return { apiKey: "", source: "ausente", maskedHint: null };
}

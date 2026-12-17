import { BadRequestException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { lerEstadoDoPar, type Database } from "db";

/**
 * CMPEX F7, K1-CRM-B — a configuração do par CMCRM <-> CMPEX por organização.
 *
 * Mora em `integration_settings` (`integration_key = 'cmpex'`, sem tabela nova): `enabled` liga o
 * outbox, `config` leva o que não é segredo e `secret_ciphertext` leva a chave de SAÍDA do par.
 *
 *  - `pairId`: o `pair_id` do CMSaaS. Uma organização só é alcançável pela porta `external/cmpex/v1`
 *    se este valor for igual ao do par que a chave verificada identifica (D01: o CMSaaS decide).
 *  - `eventsUrl`: o endereço do CMPEX (o "endereço do par"), SEM valor de fábrica. A rota é definida
 *    pelo CMPEX e fixa: `POST {eventsUrl}/api/external/cmcrm/v1/eventos` (A3). Nome MagicDNS completo, https (regra do dono 27/10/2026:
 *    integração entre produtos nunca por IP de LAN).
 *  - `wonRequiresAcceptedProposal` (C13): "ganha exige proposta aceita". Padrão desligado.
 *  - A credencial que o CMCRM apresenta ao CMPEX (`X-Pair-Key`) NÃO é configuração: vem do campo
 *    `pair_key_cmpex` da licença assinada do CMSaaS (A4) e fica em `platform_cmpex_pair`.
 */
export const CMPEX_INTEGRATION_KEY = "cmpex";

export interface CmpexConfig {
  pairId: string | null;
  eventsUrl: string | null;
  wonRequiresAcceptedProposal: boolean;
}

export function lerConfig(config: unknown): CmpexConfig {
  const c = (config && typeof config === "object" ? config : {}) as Record<string, unknown>;
  const texto = (v: unknown): string | null =>
    typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
  return {
    pairId: texto(c.pairId),
    eventsUrl: texto(c.eventsUrl),
    wonRequiresAcceptedProposal:
      c.wonRequiresAcceptedProposal === true || c.wonRequiresAcceptedProposal === "true",
  };
}

/** A3: o caminho do receptor, definido pelo CMPEX. O endereço do par (`eventsUrl`) vem da configuração. */
export const CMPEX_EVENTOS_PATH = "/api/external/cmcrm/v1/eventos";

/** `POST {endereço do par}/api/external/cmcrm/v1/eventos`; barra final do endereço é tolerada. */
export function urlDeEventos(enderecoDoPar: string): string {
  let base = enderecoDoPar.trim();
  while (base.endsWith("/")) base = base.slice(0, -1);
  return `${base}${CMPEX_EVENTOS_PATH}`;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Endereço de entrega aceitável: https, nome (FQDN) e sem credencial embutida. Nunca IP. */
export function validarEventsUrl(valor: string): string | null {
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    return "eventsUrl não é uma URL válida";
  }
  if (url.protocol !== "https:") return "eventsUrl deve usar https";
  if (url.username || url.password) return "eventsUrl não pode levar credencial";
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    return "eventsUrl é o endereço do CMPEX (https://nome), sem caminho: o caminho /api/external/cmcrm/v1/eventos é fixo";
  }
  const host = url.hostname;
  if (IPV4.test(host) || host.includes(":") || !host.includes(".")) {
    return "eventsUrl deve usar o nome completo (FQDN) do CMPEX, nunca um IP";
  }
  return null;
}

/**
 * O que `IntegrationCatalogService.configureGeneric` confere antes de gravar a entrada `cmpex`.
 *
 * L8 (decisão da LEAD_CMPEX, 17/12/2026): "ganha exige proposta aceita" fica BLOQUEADA quando esta
 * instalação não tem par com o PreSales — a proposta aceita só vem do PreSales
 * (`proposals.service.ts` nunca grava `aceita`). Sem este bloqueio a organização nunca conseguiria
 * ganhar nada, e não existe caminho humano novo para "aceite do cliente".
 */
export async function validarConfiguracaoCmpex(
  db: Kysely<Database> | Transaction<Database>,
  values: Record<string, unknown>,
): Promise<void> {
  const eventsUrl = values.eventsUrl;
  if (typeof eventsUrl === "string" && eventsUrl.trim().length > 0) {
    const erro = validarEventsUrl(eventsUrl.trim());
    if (erro) throw new BadRequestException(erro);
  }
  const exige =
    values.wonRequiresAcceptedProposal === true || values.wonRequiresAcceptedProposal === "true";
  if (exige) {
    const par = await lerEstadoDoPar(db as Kysely<Database>);
    if (!par.hasKey) {
      throw new BadRequestException(
        "A opção 'ganha exige proposta aceita' só pode ser ligada com o par do PreSales ativo: a proposta aceita só chega pelo PreSales.",
      );
    }
  }
}

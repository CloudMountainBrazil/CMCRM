import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { ConfigService } from "@nestjs/config";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";

/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a autenticação da porta de
 * máquina DESTE lado, e o espelho exato de `server/utils/pairKey.ts` do PreSales (F1).
 *
 * ## Quem é a autoridade sobre o par
 *
 * O CMSaaS, sempre (D04). O CMCRM tem uma cópia da chave guardada — ela chega pela licença
 * assinada (D39) — mas essa cópia serve para CHAMAR, não para julgar quem chama. Julgar pela
 * cópia local teria um custo escondido: entre a revogação do par e o próximo heartbeat existe uma
 * janela de até 20 minutos em que a chave já não vale no CMSaaS e ainda valeria aqui. A porta
 * pergunta a quem sabe.
 *
 * ## O que amarra a chave a ESTA instalação
 *
 * A chave é uma só para o par inteiro, então possuí-la não diz de que lado se está falando. O que
 * amarra é o `sides.cmcrm.installation_id` que o CMSaaS devolve bater com o `installation_id` que
 * a licença identifica aqui (`platform_installation_status`). Sem essa conferência, a chave de um
 * par de OUTRO cliente, atendido pelo mesmo CMSaaS, entraria e escreveria neste tenant. A F1
 * registrou o mesmo cuidado do lado dela, e é o motivo de a decisão estar escrita nos dois.
 *
 * Consequência aceita, idêntica à do outro lado: uma instalação que ainda não recebeu licença
 * nenhuma não resolve par nenhum — e é o correto, porque ela ainda não sabe quem é.
 *
 * ## Por que o cache é de processo, e não Redis
 *
 * A API do CMCRM não tem Redis (o rate limit global desta mesma API já vive em memória, pela mesma
 * razão e com a mesma limitação declarada: numa instalação de instância única o contador é exato;
 * com réplicas, cada uma tem o seu). Um cache por processo aqui tem o mesmo perfil: no pior caso
 * cada réplica pergunta uma vez por minuto ao CMSaaS, o que é barato e correto.
 */

const CACHE_TTL_OK_MS = 60_000;
// A negativa também é cacheada: uma chave errada em retentativa automática do outro lado bateria
// no CMSaaS a cada tentativa.
const CACHE_TTL_NEGATIVA_MS = 30_000;
const VERIFY_TIMEOUT_MS = 8_000;

export interface PairSideInfo {
  product: "cmcrm" | "presales";
  installation_id: string;
  label: string;
  environment: string;
  status: string;
}

export interface VerifiedPair {
  pairId: string;
  customerId: string;
  customerName: string | null;
  /** D03: par que cruza ambientes — marcado visivelmente nos dois lados. */
  crossEnvironment: boolean;
  sides: { cmcrm: PairSideInfo; presales: PairSideInfo };
}

export type PairVerification =
  | { ok: true; pair: VerifiedPair }
  | { ok: false; status: 401 | 403 | 502; error: string; message: string };

interface CmsaasPairResponse {
  pair_id: string;
  status: string;
  active: boolean;
  customer_id: string;
  customer_name?: string | null;
  cross_environment: boolean;
  sides: { cmcrm: PairSideInfo; presales: PairSideInfo };
}

@Injectable()
export class PairKeyVerifierService {
  private readonly logger = new Logger(PairKeyVerifierService.name);
  private readonly cache = new Map<string, { expiraEm: number; veredito: PairVerification }>();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /** `CMSAAS_BASE_URL` sem barra final — a mesma normalização que a função livre fazia antes. */
  private cmsaasBaseUrl(): string {
    let base = requireEnv(this.config, "CMSAAS_BASE_URL");
    while (base.endsWith("/")) base = base.slice(0, -1);
    return base;
  }

  /** sha256 da chave crua: a chave em si nunca vira índice de cache, log nem mensagem de erro. */
  private chaveDeCache(bruta: string): string {
    return createHash("sha256").update(bruta).digest("hex");
  }

  private guardar(ck: string, veredito: PairVerification, ttlMs: number): void {
    // Teto de segurança: sem ele, uma enxurrada de chaves inventadas viraria consumo de memória.
    // Descarta só a entrada mais antiga (ordem de inserção do Map). Zerar tudo (achado do piloto,
    // 15/12/2026) deixava quem inunda chaves inventadas expulsar também a chave legítima.
    while (this.cache.size >= 500) {
      const maisAntiga = this.cache.keys().next().value;
      if (maisAntiga === undefined) break;
      this.cache.delete(maisAntiga);
    }
    this.cache.set(ck, { expiraEm: Date.now() + ttlMs, veredito });
  }

  private async perguntarAoCmsaas(
    chave: string,
  ): Promise<
    | { tipo: "ok"; corpo: CmsaasPairResponse }
    | { tipo: "desconhecida" }
    | { tipo: "suspensa"; message: string }
    | { tipo: "inalcancavel" }
  > {
    try {
      const res = await fetch(`${this.cmsaasBaseUrl()}/api/pair/v1/verify`, {
        method: "GET",
        headers: { "X-Pair-Key": chave },
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });
      if (res.status === 401) return { tipo: "desconhecida" };
      if (res.status === 403) {
        const corpo = (await res.json().catch(() => ({}))) as { message?: string };
        return {
          tipo: "suspensa",
          message: corpo?.message || "O par existe, mas uma das instalações não está ativa.",
        };
      }
      if (!res.ok) return { tipo: "inalcancavel" };
      const corpo = (await res.json()) as CmsaasPairResponse;
      if (!corpo?.sides?.cmcrm?.installation_id) return { tipo: "inalcancavel" };
      return { tipo: "ok", corpo };
    } catch {
      // Rede, DNS, TLS ou timeout. Diferente de "chave inválida" de propósito: quem recebe 502
      // sabe que pode repetir; quem recebe 401 não.
      return { tipo: "inalcancavel" };
    }
  }

  /** O `installation_id` desta instalação, como a licença assinada a identifica. */
  private async instalacaoLocal(): Promise<string | null> {
    const linha = await this.db
      .selectFrom("platform_installation_status")
      .select("installation_id")
      .where("id", "=", "singleton")
      .executeTakeFirst();
    return linha?.installation_id ?? null;
  }

  /** Nunca lança: todo caminho de falha vira veredito com status HTTP, porque quem chama é um guard. */
  async verificar(chaveBruta: string): Promise<PairVerification> {
    const chave = (chaveBruta || "").trim();
    if (!chave) {
      return {
        ok: false,
        status: 401,
        error: "pair_key_required",
        message: "X-Pair-Key header required.",
      };
    }

    const ck = this.chaveDeCache(chave);
    const guardado = this.cache.get(ck);
    if (guardado && guardado.expiraEm > Date.now()) return guardado.veredito;
    if (guardado) this.cache.delete(ck);

    const instalacao = await this.instalacaoLocal();
    if (!instalacao) {
      // Sem licença verificada, esta instalação ainda não sabe quem é — e sem saber quem é não
      // tem como afirmar que um par é seu. Não é cacheado: o primeiro heartaço resolve.
      return {
        ok: false,
        status: 401,
        error: "installation_not_identified",
        message: "This installation has not verified its license yet, so it cannot resolve a pair.",
      };
    }

    const resposta = await this.perguntarAoCmsaas(chave);

    if (resposta.tipo === "inalcancavel") {
      // Não cacheado: repetir daqui a um segundo pode dar certo.
      return {
        ok: false,
        status: 502,
        error: "pairing_authority_unreachable",
        message: "Could not reach the CMSaaS to verify the pair key.",
      };
    }

    if (resposta.tipo === "desconhecida") {
      const veredito: PairVerification = {
        ok: false,
        status: 401,
        error: "invalid_pair_key",
        message: "Invalid or revoked pair key.",
      };
      this.guardar(ck, veredito, CACHE_TTL_NEGATIVA_MS);
      return veredito;
    }

    if (resposta.tipo === "suspensa") {
      // O 403 do CMSaaS atravessa: chave válida cujo lado foi suspenso continua 403 aqui.
      // Traduzir para 401 faria o PreSales pedir chave nova, que não resolveria nada.
      const veredito: PairVerification = {
        ok: false,
        status: 403,
        error: "pair_not_active",
        message: resposta.message,
      };
      this.guardar(ck, veredito, CACHE_TTL_NEGATIVA_MS);
      return veredito;
    }

    const par = resposta.corpo;
    if (!par.active) {
      const veredito: PairVerification = {
        ok: false,
        status: 403,
        error: "pair_not_active",
        message: "O par existe, mas não está ativo.",
      };
      this.guardar(ck, veredito, CACHE_TTL_NEGATIVA_MS);
      return veredito;
    }

    if (par.sides.cmcrm.installation_id !== instalacao) {
      this.logger.warn(
        `cdc16: chave do par válida no CMSaaS, mas o lado CMCRM do par é a instalação ${par.sides.cmcrm.installation_id}, e não esta`,
      );
      const veredito: PairVerification = {
        ok: false,
        status: 401,
        error: "pair_not_for_this_installation",
        message: "This pair key belongs to a pair whose CMCRM side is another installation.",
      };
      this.guardar(ck, veredito, CACHE_TTL_NEGATIVA_MS);
      return veredito;
    }

    const veredito: PairVerification = {
      ok: true,
      pair: {
        pairId: par.pair_id,
        customerId: par.customer_id,
        customerName: par.customer_name ?? null,
        crossEnvironment: Boolean(par.cross_environment),
        sides: par.sides,
      },
    };
    this.guardar(ck, veredito, CACHE_TTL_OK_MS);
    return veredito;
  }
}

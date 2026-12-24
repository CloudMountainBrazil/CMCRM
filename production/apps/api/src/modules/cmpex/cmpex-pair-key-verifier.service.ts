import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";

/**
 * CMPEX F7, K1-CRM-B (C6) — autenticação da porta `external/cmpex/v1`: a chave do par CMCRM <-> CMPEX.
 *
 * Mesmo desenho do `PairKeyVerifierService` do PreSales (a autoridade é o CMSaaS; cache de processo
 * de 60 s/30 s; a chave nunca vira índice de cache nem aparece em log), com três diferenças que são
 * o ponto desta classe:
 *
 *  1. O par PRECISA ter o lado `cmpex`. A chave de um par CMCRM-PreSales é válida no CMSaaS e abre a
 *     porta do PreSales — e NÃO abre esta: sem `sides.cmpex` a resposta é 401 `pair_not_for_cmpex`.
 *  2. `cross_environment` é recusado (regra do dono: dev com dev, demo com demo).
 *  3. A classe é separada e não toca o verificador do PreSales: a porta `external/presales/v1`
 *     continua byte a byte igual.
 *
 * Dependência declarada: o CMSaaS ainda não publica o par `cmpex`. Até lá os testes usam um
 * simulador local de `GET /api/pair/v1/verify` (marcado como simulador; não é homologação).
 */
const CACHE_TTL_OK_MS = 60_000;
const CACHE_TTL_NEGATIVA_MS = 30_000;
const VERIFY_TIMEOUT_MS = 8_000;

export interface CmpexPairSide {
  product: string;
  installation_id: string;
  label: string;
  environment: string;
  status: string;
}

export interface VerifiedCmpexPair {
  pairId: string;
  customerId: string;
  sides: { cmcrm: CmpexPairSide; cmpex: CmpexPairSide };
}

export type CmpexPairVerification =
  | { ok: true; pair: VerifiedCmpexPair }
  | { ok: false; status: 401 | 403 | 502; error: string; message: string };

interface CmsaasPairResponse {
  pair_id: string;
  active: boolean;
  customer_id: string;
  cross_environment: boolean;
  sides: { cmcrm?: CmpexPairSide; cmpex?: CmpexPairSide };
}

@Injectable()
export class CmpexPairKeyVerifierService {
  private readonly logger = new Logger(CmpexPairKeyVerifierService.name);
  private readonly cache = new Map<string, { expiraEm: number; veredito: CmpexPairVerification }>();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private cmsaasBaseUrl(): string {
    let base = requireEnv(this.config, "CMSAAS_BASE_URL");
    while (base.endsWith("/")) base = base.slice(0, -1);
    return base;
  }

  private guardar(ck: string, veredito: CmpexPairVerification, ttlMs: number): void {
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
    | { tipo: "suspensa" }
    | { tipo: "inalcancavel" }
  > {
    try {
      const res = await fetch(`${this.cmsaasBaseUrl()}/api/pair/v1/verify`, {
        method: "GET",
        headers: { "X-Pair-Key": chave },
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });
      if (res.status === 401) return { tipo: "desconhecida" };
      if (res.status === 403) return { tipo: "suspensa" };
      if (!res.ok) return { tipo: "inalcancavel" };
      const corpo = (await res.json()) as CmsaasPairResponse;
      if (!corpo?.sides?.cmcrm?.installation_id) return { tipo: "inalcancavel" };
      return { tipo: "ok", corpo };
    } catch {
      return { tipo: "inalcancavel" };
    }
  }

  private async instalacaoLocal(): Promise<string | null> {
    const linha = await this.db
      .selectFrom("platform_installation_status")
      .select("installation_id")
      .where("id", "=", "singleton")
      .executeTakeFirst();
    return linha?.installation_id ?? null;
  }

  /** Nunca lança: todo caminho de falha vira veredito com status HTTP. */
  async verificar(chaveBruta: string): Promise<CmpexPairVerification> {
    const chave = (chaveBruta || "").trim();
    if (!chave) {
      return {
        ok: false,
        status: 401,
        error: "pair_key_required",
        message: "X-Pair-Key header required.",
      };
    }
    const ck = createHash("sha256").update(chave).digest("hex");
    const guardado = this.cache.get(ck);
    if (guardado && guardado.expiraEm > Date.now()) return guardado.veredito;
    if (guardado) this.cache.delete(ck);

    const instalacao = await this.instalacaoLocal();
    if (!instalacao) {
      return {
        ok: false,
        status: 401,
        error: "installation_not_identified",
        message: "This installation has not verified its license yet, so it cannot resolve a pair.",
      };
    }

    const resposta = await this.perguntarAoCmsaas(chave);
    if (resposta.tipo === "inalcancavel") {
      return {
        ok: false,
        status: 502,
        error: "pairing_authority_unreachable",
        message: "Could not reach the CMSaaS to verify the pair key.",
      };
    }
    const negar = (status: 401 | 403, error: string, message: string): CmpexPairVerification => {
      const veredito: CmpexPairVerification = { ok: false, status, error, message };
      this.guardar(ck, veredito, CACHE_TTL_NEGATIVA_MS);
      return veredito;
    };
    if (resposta.tipo === "desconhecida") {
      return negar(401, "invalid_pair_key", "Invalid or revoked pair key.");
    }
    if (resposta.tipo === "suspensa") {
      return negar(403, "pair_not_active", "The pair exists, but one of its sides is not active.");
    }

    const par = resposta.corpo;
    if (!par.active) return negar(403, "pair_not_active", "The pair exists, but it is not active.");
    // O ponto desta classe: a chave tem de ser de um par que tenha o lado CMPEX.
    if (par.sides.cmpex?.product !== "cmpex" || !par.sides.cmpex.installation_id) {
      return negar(
        401,
        "pair_not_for_cmpex",
        "This pair key does not belong to a CMCRM-CMPEX pair.",
      );
    }
    if (par.sides.cmcrm?.installation_id !== instalacao) {
      this.logger.warn("cmpex: chave de par válida, mas o lado CMCRM do par é outra instalação");
      return negar(
        401,
        "pair_not_for_this_installation",
        "This pair key belongs to a pair whose CMCRM side is another installation.",
      );
    }
    if (par.cross_environment) {
      return negar(
        403,
        "cross_environment_refused",
        "Pairs that cross environments are refused (dev with dev, demo with demo).",
      );
    }

    const veredito: CmpexPairVerification = {
      ok: true,
      pair: {
        pairId: par.pair_id,
        customerId: par.customer_id,
        sides: { cmcrm: par.sides.cmcrm, cmpex: par.sides.cmpex },
      },
    };
    this.guardar(ck, veredito, CACHE_TTL_OK_MS);
    return veredito;
  }
}

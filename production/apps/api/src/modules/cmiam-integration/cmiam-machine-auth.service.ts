import { Inject, Injectable } from "@nestjs/common";
import {
  authenticateMachineRequest,
  matchMachineRoute,
  type MachineAuthHooks,
  type MachineAuthResult,
  type RawMachineRequest,
} from "@cmiam/product-sdk";
import type { Database } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { getEffectiveBlockMode } from "../platform-operations/license-block-mode.js";
import { CmiamMachineLimits } from "./cmiam-machine-limits.js";
import { findMachineKey, findMachineKeyOwner, recordMachineJti } from "./cmiam-machine-store.js";
import { IMPLEMENTED_ROUTES } from "./cmiam-machine-routes.service.js";
import { readIntegrationMode } from "./integration-mode.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * R17 vale também em `preparing`: o acesso de emergência chega ANTES da virada (doc 03 §4.1, como o
 * CMPEX). O SDK 0.7.0 a declara `managed`, então o produto apresenta `managed` SÓ para ela.
 * Assinatura, chave, escopo, gatilho, `jti` e licença seguem com o SDK. O login de contingência
 * continua fechado fora de `managed`, e R06/R19 seguem só em `managed` (suspensão e desligamento em
 * `preparing` chegam pelo feed P05).
 */
/**
 * `organization_id` do payload de um JWS compacto, LIDO SEM VERIFICAR a assinatura. Serve só para
 * escolher em que organização procurar o `kid` (`iam_machine_key` tem RLS por tenant). Nunca é
 * tratado como verdade: o SDK exige que a chave achada ali pertença a esse escopo, que a
 * assinatura feche com ela e que o claim seja igual ao `tenantId` da chave.
 */
export function unverifiedOrganizationId(authorization: string | undefined): string | undefined {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/.exec(
    authorization ?? "",
  )?.[1];
  if (!token) return undefined;
  try {
    const claims = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as {
      organization_id?: unknown;
    };
    return typeof claims.organization_id === "string" && UUID.test(claims.organization_id)
      ? claims.organization_id
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * F3 do CMIaM — passos 1 a 13 do doc 03 §3 pelo `authenticateMachineRequest` do SDK; este serviço
 * só entrega os ganchos que são do PRODUTO (chaves, `jti`, modo, licença, rotas disponíveis).
 * Os limites (IP e tamanho no passo 1, `kid` no passo 9) são do `CmiamMachineLimits`. O
 * `GlobalRateLimitGuard` também limita o IP desta rota, em balde próprio e com o mesmo teto; o
 * 429 que ele lança chega ao cliente no envelope do contrato pelo filtro do controller.
 *
 * `findKey` procura o `kid` na organização que o token AFIRMA (RLS por tenant). Se não achar lá,
 * `cmiam_machine_key_owner` (migration 0127) diz em que organização o `kid` mora e a chave é lida
 * por essa organização: o SDK confere a assinatura e só então compara tenant com tenant, devolvendo
 * `TENANT_MISMATCH` (403) a quem prova ter a chave; `kid` inexistente, ambíguo ou revogado segue
 * `TOKEN_INVALID`.
 */
@Injectable()
export class CmiamMachineAuthService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmiamMachineLimits) private readonly limits: CmiamMachineLimits,
  ) {}

  authenticate(raw: RawMachineRequest, clientIp: string): Promise<MachineAuthResult> {
    const organizationId = unverifiedOrganizationId(raw.authorization);
    const rota = matchMachineRoute(raw.method, raw.target.split("?", 1)[0] ?? "")?.id ?? "";
    const hooks: MachineAuthHooks = {
      findKey: async (kid) => {
        const own = organizationId ? await findMachineKey(this.db, organizationId, kid) : undefined;
        if (own) return own;
        const owner = await findMachineKeyOwner(this.db, kid);
        return owner && owner !== organizationId ? findMachineKey(this.db, owner, kid) : undefined;
      },
      limitByIp: () => this.limits.byIp(clientIp),
      limitByKid: (kid, route) => this.limits.byKid(kid, route),
      recordJti: (jti, retainUntilSec) =>
        recordMachineJti(this.db, organizationId as string, jti, retainUntilSec),
      integrationMode: async () => {
        const modo = await readIntegrationMode(this.db, organizationId as string);
        return modo === "preparing" && rota === "R17" ? "managed" : modo;
      },
      licenseBlocked: async () => (await getEffectiveBlockMode(this.db)) !== null,
      routeAvailable: (route) => IMPLEMENTED_ROUTES.includes(route),
    };
    return authenticateMachineRequest(
      {
        product: "cmcrm",
        now: () => Math.floor(Date.now() / 1000),
        maxBodyBytes: this.limits.values.maxBodyBytes,
      },
      hooks,
      raw,
    );
  }
}

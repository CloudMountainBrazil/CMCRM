import "dotenv/config";
import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import { OidcClient, pinnedFetch, probeAvailability } from "@cmiam/product-sdk";
import { createDb, createPool } from "db";
import { CmiamCommandError } from "../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { lerConfigDoAmbiente } from "../src/modules/cmiam-login/cmiam-login.config.js";
import {
  declararContingencia,
  encerrarContingencia,
  liberarLocalmente,
  statusDaContingencia,
} from "../src/modules/cmiam-contingency/cmiam-contingency.commands.js";

/**
 * F3 do CMIaM, C-1 — comando LOCAL `cmiam-contingency` (doc 02 §3.4), executado no servidor do
 * produto por quem tem acesso a ele. Não existe tela nem rota da API para declarar.
 *
 * Conecta como `cmcrm_iam_admin` (`IAM_ADMIN_DATABASE_URL`), nunca como `cmcrm_app`. Cada ação deixa
 * `audit_log` com o operador do sistema operacional. Nunca imprime chave nem URL de banco.
 *
 *   pnpm --filter api exec tsx scripts/cmiam-contingency.ts <comando> --organization-id=<uuid> ...
 *
 *   status
 *   declare --reason="<texto>" [--ttl-minutes=60]    (só a partir de ANOMALY; faz uma sonda e recusa se available/service_refused)
 *   end --reason="<texto>"
 *   grant --local-user-id=<uuid> --grant-type=<mfa_waiver|no_credential> --reason="<texto>"
 *         (D-4, sem administrador: autor = usuário do SO, alerta crítico, sem segunda aprovação;
 *          exibe o grant_code UMA vez; exige o pepper `CMIAM_CONTINGENCY_PEPPER_FILE` e `CMIAM_*`)
 *
 * `declare` lê `CMIAM_*` do ambiente (inclusive `CMIAM_PROBE_BASE_URL`) para fazer a sonda pelo
 * canal fixado, igual à API. Saída: 0 ok; 2 uso; 3 recusa de regra; 1 falha inesperada.
 */

function operadorReal(): string {
  // `sudo` esconde o usuário real atrás de root: SUDO_USER é quem de fato digitou o comando.
  return process.env.SUDO_USER || userInfo().username;
}

function uso(mensagem?: string, saida = 2): never {
  if (mensagem) console.error(`erro: ${mensagem}`);
  console.error(
    'uso: cmiam-contingency <status|declare|end|grant> --organization-id=<uuid> [--reason="<texto>"] [--ttl-minutes=60]\n' +
      '     cmiam-contingency grant --organization-id=<uuid> --local-user-id=<uuid> --grant-type=<mfa_waiver|no_credential> --reason="<texto>"',
  );
  process.exit(saida);
}

/** A mesma sonda que a API faz: canal fixado (CA e pino), 2 s, JWKS buscado no CMIaM. */
function sondaDoAmbiente(): () => ReturnType<typeof probeAvailability> {
  let cfg;
  try {
    cfg = lerConfigDoAmbiente();
  } catch (erro) {
    throw new CmiamCommandError(
      "CONFIG",
      erro instanceof Error ? erro.message : "configuração inválida",
    );
  }
  if (!cfg?.probeBaseUrl) {
    throw new CmiamCommandError(
      "CONFIG",
      "CMIAM_PROBE_BASE_URL e a configuração CMIAM_* são obrigatórias para declarar",
    );
  }
  const client = new OidcClient({
    issuer: cfg.issuer,
    baseUrl: cfg.baseUrl,
    ...(cfg.authorizationEndpoint ? { authorizationEndpoint: cfg.authorizationEndpoint } : {}),
    clientId: cfg.clientId,
    redirectUri: cfg.redirectUri,
    boundOrg: cfg.boundOrg,
    keys: [cfg.clientKey],
    includeKid: true,
    contractVersions: ["1"],
    fetchImpl: pinnedFetch({ caPem: cfg.caPem, pins: cfg.pins }),
  });
  const base = cfg.probeBaseUrl;
  return () => probeAvailability(client, base, { timeoutMs: 2_000 });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "organization-id": { type: "string" },
      reason: { type: "string" },
      "ttl-minutes": { type: "string" },
      "local-user-id": { type: "string" },
      "grant-type": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [comando] = positionals;
  if (values.help || comando === "help") uso(undefined, 0);
  const organizationId = values["organization-id"];
  if (!comando) uso();
  if (!organizationId) uso("informe --organization-id=<uuid>");

  const url = process.env.IAM_ADMIN_DATABASE_URL;
  if (!url) {
    throw new CmiamCommandError(
      "CONFIG",
      "IAM_ADMIN_DATABASE_URL ausente (role cmcrm_iam_admin; ver .env.example)",
    );
  }
  const pool = createPool(url, 1);
  const db = createDb(pool);
  const operador = operadorReal();
  try {
    switch (comando) {
      case "status": {
        console.log(
          JSON.stringify(await statusDaContingencia(db, organizationId, operador), null, 2),
        );
        break;
      }
      case "declare": {
        const ttl = values["ttl-minutes"] === undefined ? undefined : Number(values["ttl-minutes"]);
        const r = await declararContingencia(db, organizationId, {
          reason: values.reason,
          ...(ttl === undefined ? {} : { ttlMinutes: ttl }),
          operator: operador,
          probe: sondaDoAmbiente(),
        });
        console.error(
          `ALERTA CRÍTICO: contingência DECLARADA por ${operador} até ${r.until.toISOString()}. ` +
            "O login por contingência está aberto neste servidor.",
        );
        console.log(
          `declarada até ${r.until.toISOString()} (sonda: ${r.probe.cls}/${r.probe.reason})`,
        );
        break;
      }
      case "end": {
        const r = await encerrarContingencia(db, organizationId, {
          reason: values.reason,
          operator: operador,
        });
        console.log(`declaração encerrada; estado: ${r.state}`);
        break;
      }
      case "grant": {
        const r = await liberarLocalmente(db, organizationId, {
          localUserId: values["local-user-id"],
          grantType: values["grant-type"],
          reason: values.reason,
          operator: operador,
          probe: sondaDoAmbiente(),
        });
        console.error(
          `ALERTA CRÍTICO: liberação ${r.grantType} emitida por ${operador} até ${r.expiresAt.toISOString()}` +
            (r.targetIsAdmin ? " para conta ADMINISTRADORA, sem segunda aprovação." : "."),
        );
        console.error("O grant_code abaixo é exibido UMA vez e não fica guardado em claro.");
        console.log(`grant_id=${r.grantId}\ngrant_code=${r.grantCode}`);
        break;
      }
      default:
        uso(`comando desconhecido: ${comando}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof CmiamCommandError) {
    console.error(`recusado (${error.code}): ${error.message}`);
    process.exit(error.code === "USAGE" || error.code === "CONFIG" ? 2 : 3);
  }
  console.error(`falha inesperada: ${error instanceof Error ? error.name : "erro"}`);
  process.exit(1);
});

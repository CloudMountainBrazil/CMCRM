import "dotenv/config";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import { createDb, createPool } from "db";
import {
  CmiamCommandError,
  EMERGENCY_WINDOW_MAX_MINUTES,
  addKey,
  bootstrapLink,
  closeEmergencyWindow,
  getStatus,
  openEmergencyWindow,
  relatorioDaVirada,
  revokeKey,
  setMode,
} from "../src/modules/cmiam-integration/cmiam-integration.commands.js";

/**
 * F3 do CMIaM — comando LOCAL `cmiam-integration`, executado no servidor do produto por quem tem
 * acesso a ele. É o único jeito de mudar o modo da integração, cadastrar/revogar chave pública de
 * máquina e gravar o vínculo do primeiro administrador. Nenhuma rota da API faz isso.
 *
 * Conecta como `cmcrm_iam_admin` (`IAM_ADMIN_DATABASE_URL`, senha própria no `.env`) — nunca como
 * `cmcrm_app`, que só LÊ essas tabelas. Cada ação deixa uma linha em `audit_log` com o operador do
 * sistema operacional. Nunca imprime chave nem URL de banco.
 *
 *   pnpm --filter api exec tsx scripts/cmiam-integration.ts <comando> --organization-id=<uuid> ...
 *
 *   status
 *   cutover-report
 *   mode <local|preparing|managed|frozen> [--issuer=<url>] [--confirmacao="SEM ACESSO: N (xxxxxxxx)"]
 *   keys list
 *   keys add --class=<read|write|admin|contingency> (--jwk-file=<arquivo> | --jwk='<json>')
 *            [--kid=<kid>] [--not-before=<ISO>] [--not-after=<ISO>] [--issuer=<url>]
 *            (--issuer é obrigatório na instalação que nasceu integrada, que não passa por `mode`)
 *   keys revoke --kid=<kid>
 *   bootstrap-link --account-link-id=<uuid> --external-id=<uuid> --local-user-id=<uuid>
 *   emergency-window open [--minutes=30] | close | status
 *
 * Saída: 0 ok; 2 uso; 3 recusa de regra (transição, modo, conflito); 1 falha inesperada.
 */

function operadorReal(): string {
  // `sudo` esconde o usuário real atrás de root: SUDO_USER é quem de fato digitou o comando.
  return process.env.SUDO_USER || userInfo().username;
}

function uso(mensagem?: string): never {
  if (mensagem) console.error(`erro: ${mensagem}`);
  console.error(
    "uso: cmiam-integration <status|cutover-report|mode|keys|bootstrap-link|emergency-window> --organization-id=<uuid> [...]",
  );
  process.exit(2);
}

function data(valor: string | undefined, nome: string): Date | undefined {
  if (!valor) return undefined;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) uso(`${nome} precisa ser uma data ISO`);
  return d;
}

function imprimirRelatorio(r: Awaited<ReturnType<typeof relatorioDaVirada>>): void {
  console.log(`contas ativas: ${r.ativas}; ficam SEM ACESSO: ${r.semAcesso.length}`);
  for (const c of r.semAcesso) {
    console.log(
      `  - ${c.name} <${c.email}> (${c.role === "org_admin" ? "Administrador" : "Membro"})`,
    );
  }
  console.log(
    `DESLIGADAS ou suspensas no CMIaM que ainda entram com a senha local: ${r.desligadasNoCmiam.length}`,
  );
  for (const c of r.desligadasNoCmiam) {
    console.log(
      `  - ${c.name} <${c.email}> (${c.role === "org_admin" ? "Administrador" : "Membro"})`,
    );
  }
  console.log(`vinculadas SEM ACESSO DE EMERGÊNCIA (CMIaM fora do ar): ${r.semEmergencia.length}`);
  for (const c of r.semEmergencia) {
    console.log(
      `  - ${c.name} <${c.email}> (${c.role === "org_admin" ? "Administrador" : "Membro"})`,
    );
  }
  for (const p of r.pendencias) console.log(`impede a virada: ${p}`);
  if (r.pendencias.length === 0) {
    console.log(
      "Todos passam a entrar pelo CMIaM, as sessões locais caem e não há volta pela tela.",
    );
    console.log(`Para ligar: mode managed --confirmacao="${r.confirmacao}"`);
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "organization-id": { type: "string" },
      issuer: { type: "string" },
      confirmacao: { type: "string" },
      class: { type: "string" },
      "jwk-file": { type: "string" },
      jwk: { type: "string" },
      kid: { type: "string" },
      "not-before": { type: "string" },
      "not-after": { type: "string" },
      "account-link-id": { type: "string" },
      "external-id": { type: "string" },
      "local-user-id": { type: "string" },
      minutes: { type: "string" },
    },
  });
  const [comando, sub] = positionals;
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
        console.log(JSON.stringify(await getStatus(db, organizationId, operador), null, 2));
        break;
      }
      case "cutover-report": {
        imprimirRelatorio(await relatorioDaVirada(db, organizationId, operador));
        break;
      }
      case "mode": {
        if (!sub) uso("informe o modo de destino");
        if (sub === "managed" && !values.confirmacao) {
          imprimirRelatorio(await relatorioDaVirada(db, organizationId, operador));
        }
        const r = await setMode(db, organizationId, sub, operador, {
          issuer: values.issuer,
          confirmacao: values.confirmacao,
        });
        console.log(
          `modo: ${r.from} → ${r.to}` +
            (r.revokedKeys.length ? ` (chaves revogadas: ${r.revokedKeys.join(", ")})` : ""),
        );
        break;
      }
      case "keys": {
        if (sub === "list") {
          console.log(
            JSON.stringify((await getStatus(db, organizationId, operador)).keys, null, 2),
          );
        } else if (sub === "add") {
          if (!values.class) uso("informe --class");
          const bruto =
            values.jwk ?? (values["jwk-file"] ? readFileSync(values["jwk-file"], "utf8") : "");
          if (!bruto) uso("informe --jwk-file ou --jwk");
          let jwk: unknown;
          try {
            jwk = JSON.parse(bruto);
          } catch {
            uso("a JWK não é JSON válido");
          }
          const r = await addKey(
            db,
            organizationId,
            {
              keyClass: values.class,
              jwk,
              kid: values.kid,
              notBefore: data(values["not-before"], "not-before"),
              notAfter: data(values["not-after"], "not-after"),
              issuer: values.issuer,
            },
            operador,
          );
          console.log(
            `chave ${r.kid} (${r.keyClass}) cadastrada, vale até ${r.notAfter.toISOString()}`,
          );
        } else if (sub === "revoke") {
          if (!values.kid) uso("informe --kid");
          const r = await revokeKey(db, organizationId, values.kid, operador);
          console.log(
            r.alreadyRevoked ? `chave ${r.kid} já estava revogada` : `chave ${r.kid} revogada`,
          );
        } else {
          uso("keys: list | add | revoke");
        }
        break;
      }
      case "bootstrap-link": {
        const r = await bootstrapLink(
          db,
          organizationId,
          {
            accountLinkId: values["account-link-id"] ?? "",
            externalId: values["external-id"] ?? "",
            localUserId: values["local-user-id"] ?? "",
          },
          operador,
        );
        console.log(`vínculo ${r.outcome}`);
        break;
      }
      case "emergency-window": {
        if (sub === "open") {
          const minutos = values.minutes ? Number(values.minutes) : EMERGENCY_WINDOW_MAX_MINUTES;
          const r = await openEmergencyWindow(db, organizationId, minutos, operador);
          console.error(
            `ALERTA CRÍTICO: janela de emergência ABERTA até ${r.until.toISOString()} por ${operador}. ` +
              "O login local por senha da conta mestre vale até lá.",
          );
          console.log(`janela aberta até ${r.until.toISOString()}`);
        } else if (sub === "close") {
          const r = await closeEmergencyWindow(db, organizationId, operador);
          console.log(r.wasOpen ? "janela fechada" : "não havia janela aberta");
        } else if (sub === "status") {
          const s = await getStatus(db, organizationId, operador);
          console.log(
            s.emergencyWindowUntil && s.emergencyWindowUntil > new Date()
              ? `janela aberta até ${s.emergencyWindowUntil.toISOString()}`
              : "sem janela aberta",
          );
        } else {
          uso("emergency-window: open | close | status");
        }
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
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

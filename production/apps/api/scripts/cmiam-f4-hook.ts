import "dotenv/config";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { sql } from "kysely";
import { createDb, createPool, withScheduler, withTenant } from "db";
import {
  HANDOVER_ITEM_TYPES,
  countHandoverItems,
  type HandoverItemType,
} from "../src/modules/users-teams/handover-items.js";

/**
 * F4 do CMIaM — gancho do roteiro ponta a ponta do fecho (`scripts/f4-roteiro.mjs`, `hookCmd`).
 * Só DEV. Executado por `scripts/cmiam-f4-hook.sh <ação> --product cmcrm [...]` (stdin vazio).
 *
 *   seed-items          --local-user-id <conta> --types t1,t2   itens de repasse reais na conta
 *   make-master         --local-user-id <conta>                 `UsersTeamsService.setMasterEmail`
 *   local-erase         --local-user-id <conta>                 `UsersTeamsService.removeUser` (P07 local_erasure)
 *   seed-admin-account                                          convite + papel org_admin + ativo, sem vínculo
 *
 * Contrato: exit 0 = feito; última linha é JSON (`{}`/`{"ok":true}`; `seed-admin-account` devolve
 * `{"local_user_id":"..."}`). Nunca imprime credencial: a senha temporária do convite é descartada.
 * Não chama nada do CMIaM. A organização vem da conta (`--local-user-id`) ou, no
 * `seed-admin-account`, da única organização com vínculo (`iam_account_link`).
 */

const SEED_TYPES = ["crm_owner", "ai_schedule_owner", "proposal_responsible"] as const;

function falhar(mensagem: string): never {
  console.error(`erro: ${mensagem}`);
  console.log(JSON.stringify({ ok: false }));
  process.exit(2);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function main() {
  const acao = process.argv[2];
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: {
      product: { type: "string" },
      "local-user-id": { type: "string" },
      types: { type: "string" },
    },
    strict: true,
  });
  if (values.product !== "cmcrm") falhar("--product deve ser cmcrm");
  const contaId = values["local-user-id"];
  if (acao !== "seed-admin-account" && (!contaId || !UUID.test(contaId))) {
    falhar("--local-user-id (uuid) obrigatório nesta ação");
  }

  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 3));

  /** Enumera as organizações (única leitura via scheduler) e consulta cada uma sob o próprio tenant. */
  async function organizacoes(): Promise<string[]> {
    const rows = await withScheduler(db, (t) =>
      t.selectFrom("organizations").select("id").execute(),
    );
    return rows.map((r) => r.id);
  }

  async function organizacaoDaConta(id: string): Promise<string> {
    for (const organizationId of await organizacoes()) {
      const achou = await withTenant(db, { organizationId }, (trx) =>
        trx.selectFrom("users").select("id").where("id", "=", id).executeTakeFirst(),
      );
      if (achou) return organizationId;
    }
    return falhar("conta não encontrada");
  }

  async function organizacaoPareada(): Promise<string> {
    const pareadas: string[] = [];
    for (const organizationId of await organizacoes()) {
      const n = await withTenant(db, { organizationId }, (trx) =>
        trx.selectFrom("iam_account_link").select("local_user_id").limit(1).executeTakeFirst(),
      );
      if (n) pareadas.push(organizationId);
    }
    if (pareadas.length !== 1) falhar(`esperada 1 organização pareada, achei ${pareadas.length}`);
    return pareadas[0]!;
  }

  let resultado: Record<string, unknown> = {};

  if (acao === "seed-items") {
    const pedidos = (values.types ?? "").split(",").filter(Boolean);
    const invalidos = pedidos.filter(
      (t) => !(HANDOVER_ITEM_TYPES as readonly string[]).includes(t),
    );
    if (pedidos.length === 0 || invalidos.length > 0)
      falhar("--types com tipo desconhecido ou vazio");
    const naoSuportados = pedidos.filter((t) => !(SEED_TYPES as readonly string[]).includes(t));
    if (naoSuportados.length > 0)
      falhar(`tipo sem semente neste gancho: ${naoSuportados.join(",")}`);
    const organizationId = await organizacaoDaConta(contaId!);
    const criados: Record<string, number> = {};
    await withTenant(db, { organizationId }, async (trx) => {
      const ja = await countHandoverItems(trx, contaId!);
      const marca = randomUUID().slice(0, 8);
      for (const tipo of pedidos as HandoverItemType[]) {
        // Idempotência: a conta que já tem item do tipo não ganha outro.
        if ((ja.get(tipo) ?? 0) > 0) continue;
        if (tipo === "ai_schedule_owner") {
          await sql`insert into ai_analysis_schedules
            (organization_id, created_by_user_id, name, prompt, cadence, enabled, next_run_at)
            values (${organizationId}, ${contaId}, ${"f4-seed " + marca},
                    ${"Prova F4 (repasse): agendamento criado pelo gancho de teste."},
                    'mensal', false, now() + interval '30 days')`.execute(trx);
        } else {
          const opp = await sql<{ id: string }>`
            select id from opportunities where organization_id = ${organizationId}
            order by created_at limit 1`.execute(trx);
          const oppId = opp.rows[0]?.id;
          if (!oppId) throw new Error("a organização não tem oportunidade para ancorar o item");
          if (tipo === "proposal_responsible") {
            await sql`insert into proposals
              (organization_id, opportunity_id, version, status, responsible_user_id, created_by_user_id)
              select ${organizationId}, ${oppId}, coalesce(max(version), 0) + 1, 'rascunho', ${contaId}, ${contaId}
              from proposals where opportunity_id = ${oppId}`.execute(trx);
          } else {
            // crm_owner: owner_crm_user_id é texto sem FK; a demanda nasce como espelho (nada a entregar).
            const demanda = await sql<{ id: string }>`
              insert into presales_demands
                (organization_id, opportunity_id, demand_ref, sequence, idempotency_key, envelope, sheet,
                 delivery_status, source, sent_at)
              select ${organizationId}, ${oppId}, ${"F4-SEED-" + marca}, coalesce(max(sequence), 0) + 1,
                     ${"f4-seed-" + marca}, '{}'::jsonb, '{}'::jsonb, 'espelho', 'presales', now()
              from presales_demands where opportunity_id = ${oppId}
              returning id`.execute(trx);
            await sql`insert into presales_demand_project_state
              (organization_id, demand_id, presales_project_id, status, owner_crm_user_id)
              values (${organizationId}, ${demanda.rows[0]!.id}, ${"f4-seed-" + marca}, 'ativo', ${contaId})`.execute(
              trx,
            );
          }
        }
        criados[tipo] = 1;
      }
    });
    resultado = { ok: true, created: criados };
  } else {
    // As demais ações passam pelo serviço do produto (regras, trava de administradores, P07).
    const [{ NestFactory }, { AppModule }, { UsersTeamsService }] = await Promise.all([
      import("@nestjs/core"),
      import("../src/app.module.js"),
      import("../src/modules/users-teams/users-teams.service.js"),
    ]);
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
    const usuarios = app.get(UsersTeamsService);
    try {
      if (acao === "make-master") {
        const organizationId = await organizacaoDaConta(contaId!);
        await usuarios.setMasterEmail({ organizationId }, contaId!);
        resultado = {};
      } else if (acao === "local-erase") {
        const organizationId = await organizacaoDaConta(contaId!);
        // O produto exige um autor que não seja o alvo: um administrador ativo da organização
        // (o titular do e-mail mestre primeiro).
        const autor = await withTenant(db, { organizationId }, (trx) =>
          trx
            .selectFrom("users")
            .select("id")
            .where("role", "=", "org_admin")
            .where("status", "=", "ativo")
            .where("id", "!=", contaId!)
            .orderBy("is_master_email", "desc")
            .orderBy("created_at")
            .executeTakeFirst(),
        );
        if (!autor) falhar("sem outro administrador ativo para figurar como autor");
        try {
          await usuarios.removeUser({ organizationId, actorUserId: autor.id }, contaId!, {});
          resultado = {};
        } catch (erro) {
          // A purga da trilha roda DEPOIS do commit, pelo worker do Temporal (role de retenção). Se só
          // ela falhar, a eliminação e o evento P07 já valem (o produto manda repetir a chamada para
          // refazer o passo): o gancho confirma o estado e DIZ que a purga ficou pendente.
          if ((erro as { name?: string }).name !== "ServiceUnavailableException") throw erro;
          const estado = await withTenant(db, { organizationId }, (trx) =>
            trx.selectFrom("users").select("status").where("id", "=", contaId!).executeTakeFirst(),
          );
          if (estado?.status !== "removido") throw erro;
          console.error("aviso: conta eliminada; a purga da trilha de auditoria (worker) falhou");
          resultado = { ok: true, audit_purge: "failed" };
        }
      } else if (acao === "seed-admin-account") {
        const organizationId = await organizacaoPareada();
        const sufixo = randomUUID().slice(0, 8);
        const convite = await usuarios.inviteUser(
          { organizationId },
          {
            name: `F4 Administradora ${sufixo}`,
            email: `f4-admin-${sufixo}@cmcrm-dev.test`,
            permissionProfileSlug: "visualizador",
          },
        );
        await usuarios.setUserRole({ organizationId }, convite.id, { role: "org_admin" });
        // O convite nasce `convite-pendente` e o produto só ativa no primeiro acesso; o gancho é a
        // conta de teste "já entrou".
        await withTenant(db, { organizationId }, (trx) =>
          trx.updateTable("users").set({ status: "ativo" }).where("id", "=", convite.id).execute(),
        );
        resultado = { local_user_id: convite.id };
      } else {
        falhar("ação desconhecida (seed-items|make-master|local-erase|seed-admin-account)");
      }
    } finally {
      await app.close();
    }
  }

  await db.destroy();
  console.log(JSON.stringify(resultado));
  process.exit(0);
}

main().catch((erro) => {
  // Nunca a mensagem crua de banco (pode citar valores): só o tipo e o código.
  const e = erro as {
    name?: string;
    code?: string;
    message?: string;
    table?: string;
    column?: string;
  };
  const codigo = e.code ? " (" + e.code + ")" : "";
  console.error("falhou: " + (e.name ?? "Error") + codigo);
  if (e.table || e.column) console.error(`em ${e.table ?? "?"}.${e.column ?? "?"}`);
  if (
    e.name === "BadRequestException" ||
    e.name === "ConflictException" ||
    e.name === "ForbiddenException"
  ) {
    console.error(e.message);
  }
  console.log(JSON.stringify({ ok: false }));
  process.exit(1);
});

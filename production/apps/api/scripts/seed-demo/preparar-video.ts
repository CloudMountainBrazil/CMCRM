import type { INestApplicationContext } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, withScheduler, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../src/db/db.module.js";
import { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { USUARIOS } from "./dados.js";

/**
 * K-CRM-SEED2 — passo SEPARADO e opcional `--preparar-video`: deixa a organização limpa para a
 * gravação sem apagar nada.
 *
 * Só usa caminhos que o produto já oferece, sempre no contexto do Administrador da organização:
 *   - empresas, pessoas, leads, tarefas, atividades, documentos e propostas: ARQUIVAR (`archived`);
 *   - oportunidades abertas: exclusão LÓGICA (`deleted_at`, o único caminho do produto);
 *     ganha/perdida não se desfazem e ficam na lista de "não arquivadas";
 *   - usuários: DESATIVAR (`deactivateUser`, que encerra as sessões e deixa o histórico).
 * Nunca há DELETE, e `audit_log`, `approval_decisions`, eventos de demanda e histórico de etapas
 * não são tocados por esta rotina (a trilha só ganha as linhas que o próprio produto grava).
 * Registro de teste = nome/título/assunto que começa com `[T0612]` ou `[HML`; usuário de teste =
 * e-mail que começa com `t0612-` ou `hml`.
 */

export const PREFIXOS_DE_TESTE = ["[T0612]", "[HML"] as const;
export const PREFIXOS_DE_USUARIO_DE_TESTE = ["t0612-", "hml"] as const;

export interface RelatorioDePreparo {
  organizacaoId: string;
  /** Por entidade: rótulos do que foi arquivado (oportunidades: excluídas logicamente). */
  arquivados: Record<string, string[]>;
  desativados: string[];
  /** O que o produto recusou arquivar/desativar, com o motivo dele; nada é forçado. */
  recusados: string[];
}

const mensagem = (erro: unknown): string =>
  (erro instanceof Error ? erro.message : String(erro)).slice(0, 160);

export async function prepararVideo(
  app: INestApplicationContext,
  opcoes: { organizacaoId: string; log?: (linha: string) => void },
): Promise<RelatorioDePreparo> {
  const log = opcoes.log ?? (() => undefined);
  const db = app.get<Kysely<Database>>(KYSELY_DB, { strict: false });
  const get = <T>(token: new (...args: never[]) => T): T => app.get(token, { strict: false });
  const orgId = opcoes.organizacaoId;

  const orgExiste = await withScheduler(db, (trx) =>
    trx.selectFrom("organizations").select("id").where("id", "=", orgId).executeTakeFirst(),
  );
  if (!orgExiste) throw new Error(`organização ${orgId} não existe nesta instalação`);

  const adminDef = USUARIOS.find((u) => u.chave === "admin")!;
  const admin = await withTenant(db, { organizationId: orgId }, (trx) =>
    trx
      .selectFrom("users")
      .select(["id", "email", "role", "status"])
      .where("email", "=", adminDef.email)
      .executeTakeFirst(),
  );
  if (!admin || admin.status !== "ativo" || admin.role !== "org_admin")
    throw new Error(`${adminDef.email} não é administrador ativo da organização ${orgId}`);
  const ctx: TenantContext = { organizationId: orgId, userId: admin.id, actorUserId: admin.id };
  const email = admin.email;

  const relatorio: RelatorioDePreparo = {
    organizacaoId: orgId,
    arquivados: {},
    desativados: [],
    recusados: [],
  };
  const casa = (coluna: string) =>
    sql`(${sql.join(
      PREFIXOS_DE_TESTE.map((p) => sql`${sql.ref(coluna)} like ${p + "%"}`),
      sql` or `,
    )})`;
  const achar = (tabela: string, coluna: string, filtroExtra = sql`archived_at is null`) =>
    withTenant(
      db,
      ctx,
      async (trx) =>
        (
          await sql<{ id: string; rotulo: string }>`
          select id, ${sql.ref(coluna)} as rotulo from ${sql.table(tabela)}
          where ${filtroExtra} and ${casa(coluna)} order by created_at`.execute(trx)
        ).rows,
    );
  const registrar = (entidade: string, rotulo: string): void => {
    const lista = relatorio.arquivados[entidade] ?? [];
    lista.push(rotulo);
    relatorio.arquivados[entidade] = lista;
    log(`arquivado (${entidade}): ${rotulo}`);
  };
  const recusar = (entidade: string, rotulo: string, erro: unknown): void => {
    relatorio.recusados.push(`${entidade} "${rotulo}": ${mensagem(erro)}`);
    log(`recusado (${entidade}): ${rotulo}`);
  };
  const arquivar = async (
    entidade: string,
    linhas: Array<{ id: string; rotulo: string }>,
    acao: (id: string) => Promise<unknown>,
  ): Promise<void> => {
    for (const l of linhas) {
      try {
        await acao(l.id);
        registrar(entidade, l.rotulo);
      } catch (erro) {
        recusar(entidade, l.rotulo, erro);
      }
    }
  };

  const archived = { archived: true } as never;
  const oportunidades = get(OpportunitiesService);

  // Propostas das oportunidades de teste (a proposta não tem nome próprio).
  const propostas = await withTenant(
    db,
    ctx,
    async (trx) =>
      (
        await sql<{ id: string; rotulo: string }>`
        select p.id, o.name as rotulo from proposals p join opportunities o on o.id = p.opportunity_id
        where p.archived_at is null and ${casa("o.name")} order by p.created_at`.execute(trx)
      ).rows,
  );
  await arquivar("propostas", propostas, (id) =>
    get(ProposalsService).update(ctx, email, id, archived),
  );
  await arquivar("documentos", await achar("documents", "file_name"), (id) =>
    get(DocumentsService).update(ctx, email, id, archived),
  );
  await arquivar("atividades", await achar("activities", "subject"), (id) =>
    get(ActivitiesService).update(ctx, email, id, archived),
  );
  await arquivar("tarefas", await achar("tasks", "title"), (id) =>
    get(TasksService).update(ctx, email, id, archived),
  );

  // Oportunidades: só as abertas têm caminho no produto; as fechadas são listadas como recusadas.
  const abertas = await achar(
    "opportunities",
    "name",
    sql`deleted_at is null and status = 'aberta'`,
  );
  await arquivar("oportunidades", abertas, (id) => oportunidades.remove(ctx, id));
  for (const f of await achar(
    "opportunities",
    "name",
    sql`deleted_at is null and status <> 'aberta'`,
  ))
    recusar("oportunidades", f.rotulo, "ganha/perdida não se desfazem: o produto não as exclui");

  await arquivar("leads", await achar("leads", "contact_name"), (id) =>
    get(LeadsService).update(ctx, email, id, archived),
  );
  await arquivar("pessoas", await achar("people", "name"), (id) =>
    get(PeopleService).update(ctx, id, archived, email),
  );
  await arquivar("empresas", await achar("companies", "name"), (id) =>
    get(CompaniesService).update(ctx, id, archived, email),
  );

  // Usuários de teste: desativar (sessões encerradas, histórico preservado).
  const usuarios = await withTenant(
    db,
    ctx,
    async (trx) =>
      (
        await sql<{ id: string; email: string }>`
        select id, email from users where status = 'ativo' and id <> ${admin.id}
        and (${sql.join(
          PREFIXOS_DE_USUARIO_DE_TESTE.map((p) => sql`email like ${p + "%"}`),
          sql` or `,
        )}) order by email`.execute(trx)
      ).rows,
  );
  for (const u of usuarios) {
    try {
      await get(UsersTeamsService).deactivateUser(
        ctx,
        u.id,
        { reason: "preparo do vídeo: conta de teste" },
        email,
      );
      relatorio.desativados.push(u.email);
      log(`desativado: ${u.email}`);
    } catch (erro) {
      recusar("usuários", u.email, erro);
    }
  }
  return relatorio;
}

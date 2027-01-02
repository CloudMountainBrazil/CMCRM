import {
  enviosAbertos,
  perfilComercialPodeTrocarDono,
  perfilComercialUsaFilaDeDono,
  resolveOpportunityScopeCondition,
  withTenant,
  type Database,
  type EnvioAberto,
} from "db";
import { sql, type Kysely, type Transaction } from "kysely";

/**
 * CMCRM-LOTE23 (decisão do dono: "Avisar o responsável"). Com o CMPCP fora, o responsável pelo
 * negócio recebe UM aviso no sino depois da terceira tentativa sem sucesso, e outro quando o que
 * esperava for entregue. Sem e-mail. O total fica com o administrador, na aba do CMPCP.
 *
 * CMCRM-LOTE24: negócio SEM responsável não fica calado. O aviso vai ao gestor da equipe de quem
 * enviou a demanda (o negócio sem dono não tem equipe própria); sem gestor ativo, aos
 * administradores. Vale também para o envio parado de vez, e aponta para a fila "sem responsável",
 * que o gestor enxerga (a ficha, não).
 *
 * LOTE25: responsável DESATIVADO conta como sem responsável, e o aviso só cita o nome do negócio
 * para quem a tela deixaria vê-lo.
 *
 * Nada fica na memória do processo: a decisão sai da fila e dos avisos já gravados, sob uma trava
 * por organização. Reinício ou dois workers não repetem nem perdem o aviso.
 */
export const CMPCP_FORA_DO_AR = "O CMPCP está fora do ar ou sem rede.";
export const CMPCP_RESPONDEU_ERRO = "O CMPCP respondeu com erro";
const TENTATIVAS_PARA_AVISAR = 3;
const SEM_RESPOSTA = "cmpcp_fora";
const ENTREGUE = "cmpcp_entregue";

const DO_NEGOCIO = new Set<EnvioAberto["kind"]>([
  "demanda",
  "arquivo",
  "atualizacao",
  "cancelamento",
  "mensagem",
]);

function semResposta(e: EnvioAberto): boolean {
  return (
    e.tentativas >= TENTATIVAS_PARA_AVISAR &&
    (e.motivo === CMPCP_FORA_DO_AR || (e.motivo?.startsWith(CMPCP_RESPONDEU_ERRO) ?? false))
  );
}

async function gestorOuAdministradores(
  trx: Transaction<Database>,
  opportunityId: string,
): Promise<string[]> {
  const gestor = await trx
    .selectFrom("presales_demands as d")
    .innerJoin("users as remetente", "remetente.id", "d.sent_by_user_id")
    .innerJoin("teams", "teams.id", "remetente.team_id")
    .innerJoin("users as gestor", "gestor.id", "teams.manager_user_id")
    .select("gestor.id")
    .where("d.opportunity_id", "=", opportunityId)
    .where("teams.is_active", "=", true)
    .where("gestor.status", "=", "ativo")
    .orderBy("d.sent_at", "desc")
    .limit(1)
    .executeTakeFirst();
  if (gestor) return [gestor.id];
  const administradores = await trx
    .selectFrom("users")
    .select("id")
    .where("role", "=", "org_admin")
    .where("status", "=", "ativo")
    .execute();
  return administradores.map((a) => a.id);
}

/** A mesma regra das telas: a ficha (recorte do perfil) ou a fila "sem responsável". */
async function podeVer(
  trx: Transaction<Database>,
  userId: string,
  negocio: { id: string; dono: string | null; situacao: string },
): Promise<boolean> {
  const u = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles as p", "p.id", "users.permission_profile_id")
    .select(["users.role", "users.team_id", "p.slug", "p.data_scope"])
    .where("users.id", "=", userId)
    .executeTakeFirstOrThrow();
  const viewer = {
    userId,
    role: u.role,
    profileSlug: u.slug ?? null,
    dataScope: u.data_scope ?? ("own" as const),
    teamId: u.team_id,
  };
  // Fila: mostra o nome de todo negócio aberto sem dono; o de dono desativado, a quem troca dono
  // (o Gestor, só o da equipe, que o recorte abaixo já cobre).
  if (negocio.situacao === "aberta") {
    if (!negocio.dono && perfilComercialUsaFilaDeDono(viewer.role, viewer.profileSlug)) return true;
    if (
      negocio.dono &&
      viewer.profileSlug !== "gestor-comercial" &&
      perfilComercialPodeTrocarDono(viewer.role, viewer.profileSlug)
    ) {
      return true;
    }
  }
  const recorte = await resolveOpportunityScopeCondition(trx, viewer);
  if (!recorte) return true;
  const visto = await trx
    .selectFrom("opportunities")
    .select("id")
    .where("id", "=", negocio.id)
    .where(recorte)
    .executeTakeFirst();
  return Boolean(visto);
}

async function gravar(
  trx: Transaction<Database>,
  organizationId: string,
  opportunityId: string,
  origem: typeof SEM_RESPOSTA | typeof ENTREGUE,
  parouDeVez = false,
): Promise<void> {
  const negocio = await trx
    .selectFrom("opportunities")
    .leftJoin("users as dono", "dono.id", "opportunities.owner_user_id")
    .select([
      "opportunities.name",
      "opportunities.status as situacao",
      "opportunities.owner_user_id as dono",
      "dono.status as situacaoDoDono",
    ])
    .where("opportunities.id", "=", opportunityId)
    .where("opportunities.deleted_at", "is", null)
    .executeTakeFirst();
  if (!negocio) return;
  const semResponsavel = !negocio.dono || negocio.situacaoDoDono !== "ativo";
  const destinatarios = semResponsavel
    ? await gestorOuAdministradores(trx, opportunityId)
    : [negocio.dono!];
  const nota = negocio.dono ? "O responsável está desativado." : "O negócio está sem responsável.";
  const linhas = [];
  for (const user_id of destinatarios) {
    const ve =
      !semResponsavel ||
      (await podeVer(trx, user_id, {
        id: opportunityId,
        dono: negocio.dono,
        situacao: negocio.situacao,
      }));
    const qual = ve ? `do negócio "${negocio.name}"` : "de um negócio";
    const falha = parouDeVez
      ? `O envio ${qual} parou e precisa de alguém para enviar de novo.`
      : `O envio ${qual} já falhou 3 vezes. O sistema continua tentando e avisa quando entregar.`;
    const onde = ve ? `no negócio "${negocio.name}"` : "em um negócio";
    const entregue = `O que esperava ${onde} chegou ao CMPCP.`;
    const [title, body] =
      origem === SEM_RESPOSTA
        ? ["O CMPCP não está recebendo", semResponsavel ? `${falha} ${nota}` : falha]
        : ["Entregue ao CMPCP", entregue];
    linhas.push({
      organization_id: organizationId,
      user_id,
      kind: "presales_demand" as const,
      title,
      body,
      route: semResponsavel ? "/app/opportunities/sem-dono" : `/app/opportunities/${opportunityId}`,
      source_table: origem,
      source_id: opportunityId,
    });
  }
  if (linhas.length) await trx.insertInto("notifications").values(linhas).execute();
}

/** Envio parado de vez em negócio sem responsável ativo: só o aviso o tira do silêncio. */
async function paradosSemResponsavel(
  trx: Transaction<Database>,
  abertos: EnvioAberto[],
): Promise<Set<string>> {
  const parados = abertos.filter((e) => e.parado && e.opportunityId && DO_NEGOCIO.has(e.kind));
  if (!parados.length) return new Set();
  const semResponsavel = await trx
    .selectFrom("opportunities")
    .leftJoin("users as dono", "dono.id", "opportunities.owner_user_id")
    .select("opportunities.id")
    .where(
      "opportunities.id",
      "in",
      parados.map((e) => e.opportunityId!),
    )
    .where((eb) =>
      eb.or([eb("opportunities.owner_user_id", "is", null), eb("dono.status", "<>", "ativo")]),
    )
    .where("opportunities.deleted_at", "is", null)
    .execute();
  return new Set(semResponsavel.map((o) => o.id));
}

/** Na leitura que o entregador já faz: só há o que gravar se alguém chegou à 3ª falha ou espera. */
export async function haAvisoPendente(
  trx: Transaction<Database>,
  abertos: EnvioAberto[],
): Promise<boolean> {
  if (abertos.some((e) => e.opportunityId && DO_NEGOCIO.has(e.kind) && semResposta(e))) return true;
  if ((await paradosSemResponsavel(trx, abertos)).size) return true;
  const { rows } = await sql`
    select 1 from notifications n
     where n.source_table = ${SEM_RESPOSTA}
       and not exists (select 1 from notifications m
         where m.source_table = ${ENTREGUE} and m.source_id = n.source_id
           and m.created_at > n.created_at)
     limit 1`.execute(trx);
  return rows.length > 0;
}

export async function avisarResponsaveis(
  db: Kysely<Database>,
  organizationId: string,
): Promise<void> {
  await withTenant(db, { organizationId }, async (trx) => {
    const trava = `aviso-cmpcp:${organizationId}`;
    await sql`select pg_advisory_xact_lock(hashtext(${trava}))`.execute(trx);
    const abertos = (await enviosAbertos(trx)).filter(
      (e) => e.opportunityId && DO_NEGOCIO.has(e.kind),
    );
    // O último aviso de cada negócio diz se há uma espera anunciada.
    // Aviso que hoje só tem destinatário desativado não anunciou nada a ninguém.
    const { rows: ultimos } = await sql<{
      id: string;
      origem: string;
      em: Date;
      alguemAtivo: boolean;
    }>`
      select distinct on (n.source_id) n.source_id as id, n.source_table as origem,
             n.created_at as em,
             exists (select 1 from notifications x join users u on u.id = x.user_id
               where x.source_table = n.source_table and x.source_id = n.source_id
                 and x.created_at = n.created_at and u.status = 'ativo') as "alguemAtivo"
        from notifications n
       where n.source_table in (${SEM_RESPOSTA}, ${ENTREGUE})
       order by n.source_id, n.created_at desc`.execute(trx);
    const anunciados = new Map(
      ultimos.filter((u) => u.origem === SEM_RESPOSTA && u.alguemAtivo).map((u) => [u.id, u.em]),
    );

    // Ainda espera: o que já existia quando avisamos, e o que falha ou parou.
    const esperando = (id: string, desde: Date) =>
      abertos.some(
        (e) => e.opportunityId === id && (e.criadoEm <= desde || e.motivo !== null || e.parado),
      );

    for (const [id, desde] of anunciados) {
      if (esperando(id, desde)) continue;
      // Só diz "entregue" se algo saiu mesmo; cancelado ou descartado não conta.
      const { rows } = await sql`
        select 1 from presales_update_sends s
          left join presales_demands d on d.id = s.demand_id
         where coalesce(s.opportunity_id, d.opportunity_id) = ${id}
           and s.outcome = 'enviado' and s.sent_at >= ${desde}
         limit 1`.execute(trx);
      if (rows.length) await gravar(trx, organizationId, id, ENTREGUE);
    }

    const semDono = await paradosSemResponsavel(trx, abertos);
    const aAvisar = abertos.filter(
      (e) => semResposta(e) || (e.parado && semDono.has(e.opportunityId!)),
    );
    for (const id of new Set(aAvisar.map((e) => e.opportunityId!))) {
      const desde = anunciados.get(id);
      if (desde && abertos.some((e) => e.opportunityId === id && e.criadoEm <= desde)) continue;
      const doNegocio = aAvisar.filter((e) => e.opportunityId === id);
      await gravar(
        trx,
        organizationId,
        id,
        SEM_RESPOSTA,
        doNegocio.every((e) => e.parado),
      );
    }
  });
}

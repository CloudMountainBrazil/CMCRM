import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import type { Aviso } from "./fonte.js";

type Tx = Transaction<Database>;

export const DATAS_DO_EDITAL = {
  proposta: { campo: "encerramento", rotulo: "Prazo de proposta" },
  abertura: { campo: "abertura", rotulo: "Abertura das propostas" },
  sessao: { campo: "sessao", rotulo: "Sessão" },
} as const;
export type TipoDeData = keyof typeof DATAS_DO_EDITAL;

export const dataLegivel = (v: string | Date) =>
  new Date(v).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });

/** O que mudou nas datas entre duas versões, em frases prontas para o aviso e para a tela. */
export function mudancasDoEdital(antes: Aviso, agora: Aviso): string[] {
  const ditas: string[] = [];
  for (const { campo, rotulo } of Object.values(DATAS_DO_EDITAL)) {
    const a = antes[campo];
    const b = agora[campo];
    if (a === b) continue;
    ditas.push(
      `${rotulo}: ${a ? dataLegivel(a) : "a confirmar"} → ${b ? dataLegivel(b) : "a confirmar"}`,
    );
  }
  if (antes.situacao !== agora.situacao)
    ditas.push(`Situação: ${antes.situacao} → ${agora.situacao}`);
  if (antes.objeto !== agora.objeto) ditas.push("O objeto foi alterado");
  if (JSON.stringify(antes.orcamento) !== JSON.stringify(agora.orcamento))
    ditas.push("O orçamento foi alterado");
  if (JSON.stringify(antes.itens) !== JSON.stringify(agora.itens))
    ditas.push("Os itens foram alterados");
  if (JSON.stringify(antes.arquivos) !== JSON.stringify(agora.arquivos))
    ditas.push("Os arquivos foram alterados");
  return ditas;
}

type Datas = Partial<Record<"encerramento" | "abertura" | "sessao", string | null>>;
export type Estado = "ativo" | "suspenso" | "cancelado";

/**
 * Situação e datas do certame somando TODAS as origens (R3-9C-A05): revogação ou anulação em
 * qualquer uma cancela; suspensão em qualquer publicação cala, e uma fonte que nunca soube dela
 * não religa; só quem suspendeu reabre. Evento de portal aprovado por uma pessoa conta igual.
 * As datas vêm do PNCP e, no que ele não traz, da publicação mais recente. `datas` é null quando
 * o certame não tem publicação (só e-mail ou digitado).
 */
export async function situacaoDoCertame(trx: Tx, bidId: string) {
  const { rows } = await sql<{ notice: Aviso }>`select notice from radar_entries
     where bid_id = ${bidId}
     order by (coalesce(notice->>'fonte', 'pncp') <> 'pncp'), changed_at desc, control`.execute(
    trx,
  );
  const avisos = rows.map((r) => r.notice);
  const datas: Datas | null = avisos.length ? {} : null;
  for (const { campo } of Object.values(DATAS_DO_EDITAL))
    if (datas) datas[campo] = avisos.find((a) => a[campo])?.[campo] ?? null;

  let estado: Estado = "ativo";
  if (avisos.some((a) => a.situacao === "revogada" || a.situacao === "anulada"))
    estado = "cancelado";
  else if (avisos.some((a) => a.situacao === "suspensa")) estado = "suspenso";

  // Último evento de situação ou prazo que uma pessoa registrou a partir do portal.
  const evento = (
    await sql<{ kind: string; deadline: string; em: Date; suspensoEm: Date | null }>`
      with ev as (
        select proposal->>'kind' as kind, proposal->>'deadline' as deadline, created_at as em
          from supplier_events
         where state = 'approved' and proposal->>'kind' in ('suspensao', 'cancelamento', 'prazo', 'convite')
           and (bid_id = ${bidId} or lead_id in (select lead_id from bid_leads where bid_id = ${bidId})))
      select kind, deadline, em, (select max(em) from ev where kind = 'suspensao') as "suspensoEm"
        from ev order by em desc limit 1`.execute(trx)
  ).rows[0];
  if (evento?.kind === "cancelamento") estado = "cancelado";
  else if (evento?.kind === "suspensao" && estado === "ativo") {
    // Publicação posterior que reabre ou muda as datas levanta a suspensão do portal.
    const depois = await sql`select 1 from radar_versions v
        join radar_entries e on e.id = v.entry_id
        join radar_versions a on a.entry_id = v.entry_id and a.sequence = v.sequence - 1
       where e.bid_id = ${bidId} and v.created_at > ${evento.em} and v.notice->>'situacao' = 'divulgada'
         and (a.notice->>'situacao' = 'suspensa'
              or v.notice->>'encerramento' is distinct from a.notice->>'encerramento'
              or v.notice->>'abertura' is distinct from a.notice->>'abertura') limit 1`.execute(
      trx,
    );
    if (!depois.rows.length) estado = "suspenso";
  } else if (evento?.suspensoEm && estado === "ativo" && datas) {
    // Reaberto pelo portal: vale o prazo novo, e data anterior a ele não volta.
    const novo = evento.deadline;
    datas.encerramento = novo;
    for (const campo of ["abertura", "sessao"] as const)
      if (datas[campo] && Date.parse(datas[campo]!) < Date.parse(novo)) datas[campo] = null;
  }
  return { estado, datas };
}

/**
 * Refaz os lembretes do certame a partir do que as origens dizem agora. Data ajustada à mão fica;
 * suspensão interrompe, reabertura reativa, revogação cancela.
 */
export async function sincronizarLembretes(trx: Tx, org: string, bidId: string) {
  const salvos = await trx
    .selectFrom("bid_reminders")
    .selectAll()
    .where("bid_id", "=", bidId)
    .execute();
  const { estado, datas } = await situacaoDoCertame(trx, bidId);
  for (const [kind, { campo }] of Object.entries(DATAS_DO_EDITAL) as [
    TipoDeData,
    { campo: "encerramento" | "abertura" | "sessao" },
  ][]) {
    const data = datas?.[campo];
    const salvo = salvos.find((s) => s.kind === kind);
    if (!salvo) {
      if (data)
        await trx
          .insertInto("bid_reminders")
          .values({ organization_id: org, bid_id: bidId, kind, due_at: data, state: estado })
          .execute();
      continue;
    }
    const due = salvo.manual || !data ? salvo.due_at : new Date(data);
    const state = !salvo.manual && datas && !data ? "cancelado" : estado;
    const mudouData = due.getTime() !== salvo.due_at.getTime();
    if (!mudouData && state === salvo.state) continue;
    await trx
      .updateTable("bid_reminders")
      .set({
        due_at: due,
        state,
        updated_at: new Date().toISOString(),
        ...(mudouData ? { notified_days: null } : {}),
      })
      .where("id", "=", salvo.id)
      .execute();
  }
  // Suspenso ou revogado não apaga previsão: só o edital no ar pode deixá-la "a confirmar".
  if (datas && estado === "ativo") await sincronizarPrevisao(trx, org, bidId, true);
}

/**
 * Previsão comercial das oportunidades abertas do certame, derivada da sessão confirmada. Sem
 * sessão fica a confirmar. O que difere do que a fonte escreveu é do BDM e não volta a mudar.
 * `retirar`: a fonte no ar deixou de informar a sessão, e a previsão automática sai junto.
 */
export async function sincronizarPrevisao(trx: Tx, org: string, bidId: string, retirar = false) {
  const sessao = (
    await sql<{
      dia: string;
    }>`select to_char(due_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as dia
      from bid_reminders where bid_id = ${bidId} and kind = 'sessao' and state = 'ativo'`.execute(
      trx,
    )
  ).rows[0];
  if (!sessao && !retirar) return;
  const dia = sessao?.dia ?? null;
  const opps = (
    await sql<{
      id: string;
      atual: string | null;
      derivada: string | null;
      manual: boolean | null;
    }>`
      select o.id, to_char(o.expected_close_date, 'YYYY-MM-DD') as atual,
             to_char(f.derived, 'YYYY-MM-DD') as derivada, f.manual
        from bid_leads bl
        join leads l on l.id = bl.lead_id
        join opportunities o on o.id = l.converted_opportunity_id and o.status = 'aberta' and o.deleted_at is null
        left join bid_forecasts f on f.opportunity_id = o.id
       where bl.bid_id = ${bidId}
         for no key update of o`.execute(trx)
  ).rows;
  for (const o of opps) {
    const novo = o.manual === null;
    if (novo && !dia && !o.atual) continue;
    const manual = o.manual === true || o.atual !== (novo ? null : o.derivada);
    const derivada = manual ? o.derivada : dia;
    await sql`insert into bid_forecasts(opportunity_id, organization_id, bid_id, derived, manual)
        values (${o.id}, ${org}, ${bidId}, ${derivada}, ${manual})
      on conflict (opportunity_id) do update set bid_id = excluded.bid_id, derived = excluded.derived,
        manual = excluded.manual, updated_at = now()
      where (bid_forecasts.bid_id, bid_forecasts.derived, bid_forecasts.manual)
        is distinct from (excluded.bid_id, excluded.derived, excluded.manual)`.execute(trx);
    if (!manual && o.atual !== dia)
      await sql`update opportunities set expected_close_date = ${dia} where id = ${o.id}`.execute(
        trx,
      );
  }
}

/**
 * Lembretes vencendo: três dias antes e um dia antes, só de certame com lead, para quem cuida
 * dele hoje. Sem destinatário, vai para os administradores.
 */
export async function enviarLembretes(trx: Tx, org: string, agora = new Date()): Promise<number> {
  const devidos = (
    await sql<{
      id: string;
      kind: TipoDeData;
      due: Date;
      lead: string;
      opportunity: string | null;
      owner: string | null;
      titulo: string | null;
      dias: number;
    }>`select m.id, m.kind, m.due_at as due, l.id as lead, o.id as opportunity,
              coalesce(o.owner_user_id, l.owner_user_id) as owner, b.title as titulo,
              case when m.due_at <= ${agora}::timestamptz + interval '1 day' then 1 else 3 end as dias
         from bid_reminders m
         join bids b on b.id = m.bid_id and b.merged_into is null
         join bid_leads bl on bl.bid_id = b.id and bl.lot_id is null
         join leads l on l.id = bl.lead_id and l.archived_at is null and l.anonymized_at is null
         left join opportunities o on o.id = l.converted_opportunity_id and o.status = 'aberta' and o.deleted_at is null
        where m.state = 'ativo' and m.due_at > ${agora} and m.due_at <= ${agora}::timestamptz + interval '3 days'
          and (m.notified_days is null
               or (m.notified_days > 1 and m.due_at <= ${agora}::timestamptz + interval '1 day'))
          and (l.converted_opportunity_id is null or o.id is not null)
        for update of m skip locked`.execute(trx)
  ).rows;
  for (const d of devidos) {
    await avisarResponsavel(trx, org, d.owner, {
      title: `${DATAS_DO_EDITAL[d.kind].rotulo} em ${dataLegivel(d.due)}`,
      body: d.titulo ?? "Confira a licitação.",
      route: d.opportunity ? `/app/opportunities/${d.opportunity}` : `/app/leads/${d.lead}`,
      sourceTable: "bid_reminders",
      sourceId: d.id,
    });
    await trx
      .updateTable("bid_reminders")
      .set({ notified_days: d.dias })
      .where("id", "=", d.id)
      .execute();
  }
  return devidos.length;
}

export interface AvisoInterno {
  title: string;
  body: string;
  route: string;
  sourceTable: string;
  sourceId: string;
}

async function podeReceber(trx: Tx, id: string | null) {
  if (!id) return null;
  const r = await sql<{ id: string }>`select u.id from users u
    left join permission_profiles p on u.permission_profile_id = p.id
   where u.id = ${id} and u.status = 'ativo'
     and (u.role = 'org_admin' or p.capabilities ? 'business.write') for share of u`.execute(trx);
  return r.rows[0]?.id ?? null;
}

/** O destinatário é revalidado na hora. Sem ninguém apto, a pendência vai aos administradores. */
export async function destinatariosDoAviso(trx: Tx, user: string | null): Promise<string[]> {
  const apto = await podeReceber(trx, user);
  if (apto) return [apto];
  const admins = await trx
    .selectFrom("users")
    .select("id")
    .where("role", "=", "org_admin")
    .where("status", "=", "ativo")
    .execute();
  return admins.map((u) => u.id);
}

export async function inserirAviso(trx: Tx, org: string, destino: string, n: AvisoInterno) {
  await trx
    .insertInto("notifications")
    .values({
      organization_id: org,
      user_id: destino,
      kind: "licitacao",
      title: n.title,
      body: n.body,
      route: n.route,
      source_table: n.sourceTable,
      source_id: n.sourceId,
    })
    .execute();
}

export async function avisarResponsavel(
  trx: Tx,
  org: string,
  user: string | null,
  n: AvisoInterno,
) {
  for (const destino of await destinatariosDoAviso(trx, user))
    await inserirAviso(trx, org, destino, n);
}

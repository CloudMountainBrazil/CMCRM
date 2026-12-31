import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { sincronizarLembretes } from "./lembretes.js";
import { naCarteira, quemE, type Quem } from "./radar-scope.js";

type Tx = Transaction<Database>;

interface Lado {
  bidId: string;
  orgao: string;
  cnpj: string | null;
  processo: string | null;
  numero: string | null;
  ano: number;
  titulo: string | null;
  uf: string | null;
  valor: number | null;
  prazo: string | null;
  fontes: string[];
  leadId: string | null;
  leadArquivado: boolean;
  oportunidadeId: string | null;
  responsavelId: string | null;
  responsavel: string | null;
  criadoEm: Date;
}

interface Movido {
  origens: string[];
  entradas: string[];
  redirecionados: string[];
  documentos: string[];
  fornecedores?: string[];
  lembretes?: LembreteHerdado[];
  /** A junção arquivou o lead absorvido; o que já estava arquivado não volta no desfazer. */
  arquivado?: boolean;
  /** O lead de quem ficou estava arquivado e foi reaberto, porque o absorvido estava ativo. */
  reativado?: { em: string; motivo: string | null };
}

interface LembreteHerdado {
  kind: "proposta" | "abertura" | "sessao";
  data: string;
  antes: string | null;
}

const chave = (v: string | null) =>
  (v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]/g, "")
    .replace(/^0+/, "");

const CAMPOS: [keyof Lado, string][] = [
  ["orgao", "Órgão"],
  ["cnpj", "CNPJ"],
  ["processo", "Processo"],
  ["numero", "Número"],
  ["ano", "Ano"],
  ["titulo", "Objeto"],
  ["uf", "Estado"],
  ["valor", "Valor estimado"],
  ["prazo", "Prazo de proposta"],
];

/** Campo vazio de um lado não coincide nem difere: não se sabe. */
export function comparar(a: Lado, b: Lado) {
  return CAMPOS.map(([campo, rotulo]) => {
    const x = a[campo] as string | number | null;
    const y = b[campo] as string | number | null;
    const vazio = x === null || x === "" || y === null || y === "";
    return {
      campo,
      rotulo,
      a: x,
      b: y,
      resultado: vazio ? "sem-dado" : chave(String(x)) === chave(String(y)) ? "igual" : "diferente",
    };
  });
}

/**
 * "Pode ser a mesma licitação": a pessoa vê os dois lados, junta, mantém separados ou desfaz.
 * Juntar não apaga nada: o certame e o lead absorvidos ficam, arquivados, e o que foi movido é
 * anotado em `bid_merges` para voltar.
 */
@Injectable()
export class ParesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async lado(trx: Tx, quem: Quem, bidId: string): Promise<Lado & { alcanca: boolean }> {
    const row = (
      await sql<Lado & { alcanca: boolean }>`
        select b.id as "bidId", b.agency_name as orgao, b.agency_tax_id as cnpj, b.process as processo, b.number as numero,
               b.year as ano, coalesce(e.notice->>'objeto', b.informed->>'objeto', b.title) as titulo, e.notice->>'uf' as uf,
               coalesce(e.notice->'orcamento'->>'valor', b.informed->>'valor')::float8 as valor,
               coalesce(e.notice->>'encerramento', b.informed->>'prazo') as prazo,
               array(select distinct g.source from bid_origins g where g.bid_id = b.id) as fontes,
               l.id as "leadId", coalesce(l.archived_at is not null or l.status = 'descartado', false) as "leadArquivado", o.id as "oportunidadeId",
               u.id as "responsavelId", u.name as responsavel, b.created_at as "criadoEm",
               (l.id is null or ${naCarteira(quem, sql`coalesce(o.owner_user_id, l.owner_user_id)`)}) as alcanca
          from bids b
          left join lateral (select notice, owner_id from radar_entries where bid_id = b.id order by changed_at desc limit 1) e on true
          left join bid_leads bl on bl.bid_id = b.id and bl.lot_id is null
          left join leads l on l.id = bl.lead_id and l.anonymized_at is null
          left join opportunities o on o.id = l.converted_opportunity_id and o.deleted_at is null and o.status <> 'perdida'
          left join users u on u.id = coalesce(o.owner_user_id, l.owner_user_id, e.owner_id)
         where b.id = ${bidId}`.execute(trx)
    ).rows[0];
    if (!row) throw new NotFoundException("par não encontrado");
    // Sem lead, vale o responsável do edital.
    if (!row.leadId) {
      const dono = sql`${row.responsavelId}::uuid`;
      const r = await sql<{
        ok: boolean;
      }>`select ${naCarteira(quem, dono)} or ${row.responsavelId}::uuid is null as ok`.execute(trx);
      row.alcanca = Boolean(r.rows[0]?.ok);
    }
    return row;
  }

  async list(c: TenantContext) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const pendentes = await sql<{ id: string; a: string; b: string }>`
        select d.id, d.bid_id as a, d.other_bid_id as b from bid_doubts d
          join bids x on x.id = d.bid_id and x.merged_into is null
          join bids y on y.id = d.other_bid_id and y.merged_into is null
         where d.state = 'pendente' order by d.created_at desc limit 50`.execute(trx);
      const pares = [];
      for (const p of pendentes.rows) {
        const [a, b] = [await this.lado(trx, quem, p.a), await this.lado(trx, quem, p.b)];
        if (a.alcanca && b.alcanca) pares.push({ id: p.id, a, b, campos: comparar(a, b) });
      }
      const feitas = await sql<{
        id: string;
        tipo: string;
        a: string;
        b: string;
        quem: string | null;
        em: Date;
      }>`
        select * from (
          select m.id, 'juntadas' as tipo, m.into_bid_id as a, m.from_bid_id as b, u.name as quem, m.merged_at as em
            from bid_merges m left join users u on u.id = m.merged_by where m.undone_at is null and m.from_bid_id is not null
          union all
          select d.id, 'separadas', d.bid_id, d.other_bid_id, u.name, d.decided_at
            from bid_doubts d left join users u on u.id = d.decided_by where d.state = 'diferente') f
         order by em desc limit 20`.execute(trx);
      const decididos = [];
      for (const f of feitas.rows) {
        const [a, b] = [await this.lado(trx, quem, f.a), await this.lado(trx, quem, f.b)];
        if (a.alcanca && b.alcanca)
          decididos.push({ id: f.id, tipo: f.tipo, a, b, quem: f.quem, em: f.em });
      }
      return { pares, decididos };
    });
  }

  async decide(c: TenantContext, doubtId: string, mesma: boolean) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const doubt = await trx
        .selectFrom("bid_doubts")
        .selectAll()
        .where("id", "=", doubtId)
        .forUpdate()
        .executeTakeFirst();
      if (!doubt) throw new NotFoundException("par não encontrado");
      if (doubt.state !== "pendente")
        throw new ConflictException({
          code: "BID_PAIR_DECIDED",
          message: "Este par já foi decidido.",
          candidates: [],
        });
      const absorvido = await this.travar(trx, c, [doubt.bid_id, doubt.other_bid_id]);
      let x = await this.lado(trx, quem, doubt.bid_id);
      let y = await this.lado(trx, quem, doubt.other_bid_id);
      if (!x.alcanca || !y.alcanca) throw new NotFoundException("par não encontrado");
      const marca = { decided_by: quem.userId, decided_at: new Date().toISOString() };
      if (!mesma) {
        await trx
          .updateTable("bid_doubts")
          .set({ state: "diferente", ...marca })
          .where("id", "=", doubtId)
          .execute();
        return { ok: true };
      }
      if (absorvido)
        throw new ConflictException({
          code: "BID_PAIR_DECIDED",
          message: "Uma destas licitações já foi juntada a outra. Atualize a lista.",
          candidates: [],
        });
      // Fica o certame com oportunidade; senão o de lead ativo, o de lead arquivado, o mais antigo.
      const peso = (l: Lado) => (l.oportunidadeId ? 3 : l.leadId ? (l.leadArquivado ? 1 : 2) : 0);
      if (peso(y) > peso(x) || (peso(y) === peso(x) && y.criadoEm < x.criadoEm)) [x, y] = [y, x];
      await this.juntar(trx, c, quem, doubtId, x, y);
      await trx
        .updateTable("bid_doubts")
        .set({ state: "mesma", ...marca })
        .where("id", "=", doubtId)
        .execute();
      return { ok: true };
    });
  }

  /**
   * Trava os anos dos dois certames (e os vizinhos, como quem cria lead) e os leads deles, sempre em
   * ordem, antes de qualquer leitura que decida. Devolve se algum deles já foi absorvido.
   */
  private async travar(trx: Tx, c: TenantContext, ids: string[]): Promise<boolean> {
    const certames = await trx.selectFrom("bids").select("year").where("id", "in", ids).execute();
    const anos = new Set(certames.flatMap((b) => [b.year - 1, b.year, b.year + 1]));
    for (const ano of [...anos].sort((a, b) => a - b))
      await sql`select bid_lock(${c.organizationId}, ${ano})`.execute(trx);
    await sql`select 1 from leads where id in (select lead_id from bid_leads where bid_id in (${sql.join(ids)}))
       order by id for update`.execute(trx);
    const agora = await trx
      .selectFrom("bids")
      .select("merged_into")
      .where("id", "in", ids)
      .execute();
    return agora.some((b) => b.merged_into !== null);
  }

  private async juntar(
    trx: Tx,
    c: TenantContext,
    quem: Quem,
    doubtId: string,
    fica: Lado,
    sai: Lado,
  ) {
    if (fica.oportunidadeId && sai.oportunidadeId)
      throw new ConflictException({
        code: "BID_TWO_DEALS",
        message:
          "Os dois já viraram oportunidade. Encerre uma delas antes de juntar, para a previsão não somar duas vezes.",
        candidates: [],
      });
    const lotes = await trx
      .selectFrom("bid_leads")
      .select("id")
      .where("bid_id", "=", sai.bidId)
      .where("lot_id", "is not", null)
      .executeTakeFirst();
    if (lotes)
      throw new ConflictException({
        code: "BID_LOT_SEPARATED",
        message:
          "O registro que seria absorvido tem lotes separados. Trate os lotes antes de juntar.",
        candidates: [],
      });

    const ids = (r: { rows: { id: string }[] }) => r.rows.map((i) => i.id);
    const movido: Movido = {
      origens: ids(
        await sql<{
          id: string;
        }>`update bid_origins set bid_id = ${fica.bidId} where bid_id = ${sai.bidId} returning id`.execute(
          trx,
        ),
      ),
      entradas: ids(
        await sql<{
          id: string;
        }>`update radar_entries set bid_id = ${fica.bidId} where bid_id = ${sai.bidId} returning id`.execute(
          trx,
        ),
      ),
      redirecionados: ids(
        await sql<{
          id: string;
        }>`update bids set merged_into = ${fica.bidId} where merged_into = ${sai.bidId} returning id`.execute(
          trx,
        ),
      ),
      documentos: [],
      // O que o portal disse do certame (convite, suspensão, cancelamento) acompanha quem fica.
      fornecedores: ids(
        await sql<{
          id: string;
        }>`update supplier_events set bid_id = ${fica.bidId} where bid_id = ${sai.bidId} returning id`.execute(
          trx,
        ),
      ),
    };
    await trx
      .updateTable("bids")
      .set({ merged_into: fica.bidId })
      .where("id", "=", sai.bidId)
      .execute();

    if (sai.leadId) {
      if (fica.leadId) {
        movido.documentos = ids(
          await sql<{
            id: string;
          }>`update documents set lead_id = ${fica.leadId} where lead_id = ${sai.leadId} and opportunity_id is null returning id`.execute(
            trx,
          ),
        );
        const arquivou = await trx
          .updateTable("leads")
          .set({
            archived_at: new Date().toISOString(),
            status_reason: "Juntado ao lead da mesma licitação",
          })
          .where("id", "=", sai.leadId)
          .where("archived_at", "is", null)
          .executeTakeFirst();
        movido.arquivado = arquivou.numUpdatedRows > 0n;
        // Fica quem tem oportunidade; se o lead dele estava arquivado, a licitação não fica sem lead.
        if (!sai.leadArquivado) {
          const antes = await trx
            .selectFrom("leads")
            .select(["archived_at", "status_reason"])
            .where("id", "=", fica.leadId)
            .executeTakeFirst();
          if (antes?.archived_at) {
            movido.reativado = {
              em: antes.archived_at.toISOString(),
              motivo: antes.status_reason,
            };
            await trx
              .updateTable("leads")
              .set({ archived_at: null, status_reason: null })
              .where("id", "=", fica.leadId)
              .execute();
          }
        }
      }
    }
    // Dúvidas do absorvido com terceiros passam a valer para quem fica.
    await sql`insert into bid_doubts (organization_id, bid_id, other_bid_id)
      select ${c.organizationId}::uuid, ${fica.bidId}::uuid, t.outro from (
        select case when bid_id = ${sai.bidId} then other_bid_id else bid_id end as outro from bid_doubts
         where state = 'pendente' and ${sai.bidId}::uuid in (bid_id, other_bid_id)) t
       where t.outro <> ${fica.bidId} and not exists (select 1 from bid_doubts d
          where ${fica.bidId}::uuid in (d.bid_id, d.other_bid_id) and t.outro in (d.bid_id, d.other_bid_id))
      on conflict do nothing`.execute(trx);
    movido.lembretes = await this.herdarLembretes(trx, c, fica.bidId, sai.bidId);
    await trx
      .updateTable("bid_reminders")
      .set({ state: "cancelado" })
      .where("bid_id", "=", sai.bidId)
      .execute();
    await sincronizarLembretes(trx, c.organizationId, fica.bidId);
    await trx
      .insertInto("bid_merges")
      .values({
        organization_id: c.organizationId,
        doubt_id: doubtId,
        from_bid_id: sai.bidId,
        into_bid_id: fica.bidId,
        from_lead_id: sai.leadId,
        into_lead_id: fica.leadId,
        moved: JSON.stringify(movido),
        merged_by: quem.userId,
      })
      .execute();
  }

  /** Data ajustada à mão no absorvido passa para quem fica, sem passar por cima de outra à mão. */
  private async herdarLembretes(
    trx: Tx,
    c: TenantContext,
    fica: string,
    sai: string,
  ): Promise<LembreteHerdado[]> {
    const meus = await trx
      .selectFrom("bid_reminders")
      .selectAll()
      .where("bid_id", "in", [fica, sai])
      .execute();
    const herdados: LembreteHerdado[] = [];
    for (const m of meus.filter((l) => l.bid_id === sai && l.manual)) {
      const atual = meus.find((l) => l.bid_id === fica && l.kind === m.kind);
      if (atual?.manual) continue;
      const valores = {
        due_at: m.due_at,
        manual: true,
        notified_days: m.notified_days,
        updated_by: m.updated_by,
        updated_at: new Date().toISOString(),
      };
      if (atual)
        await trx.updateTable("bid_reminders").set(valores).where("id", "=", atual.id).execute();
      else
        await trx
          .insertInto("bid_reminders")
          .values({
            organization_id: c.organizationId,
            bid_id: fica,
            kind: m.kind,
            state: "ativo",
            ...valores,
          })
          .execute();
      herdados.push({
        kind: m.kind as LembreteHerdado["kind"],
        data: m.due_at.toISOString(),
        antes: atual ? atual.due_at.toISOString() : null,
      });
    }
    return herdados;
  }

  /** Desfaz pela junção (`bid_merges`) ou pela decisão "são diferentes" (a própria dúvida). */
  async undo(c: TenantContext, id: string) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const merge = await trx
        .selectFrom("bid_merges")
        .selectAll()
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!merge) {
        const d = await trx
          .selectFrom("bid_doubts")
          .selectAll()
          .where("id", "=", id)
          .where("state", "=", "diferente")
          .forUpdate()
          .executeTakeFirst();
        if (!d) throw new NotFoundException("decisão não encontrada");
        for (const bid of [d.bid_id, d.other_bid_id])
          if (!(await this.lado(trx, quem, bid)).alcanca)
            throw new NotFoundException("decisão não encontrada");
        await trx
          .updateTable("bid_doubts")
          .set({ state: "pendente", decided_by: null, decided_at: null })
          .where("id", "=", id)
          .execute();
        return { ok: true };
      }
      if (merge.undone_at || !merge.from_bid_id)
        throw new BadRequestException("esta junção já foi desfeita");
      await this.travar(trx, c, [merge.into_bid_id, merge.from_bid_id]);
      const fica = await this.lado(trx, quem, merge.into_bid_id);
      const sai = await this.lado(trx, quem, merge.from_bid_id);
      if (!fica.alcanca || !sai.alcanca) throw new NotFoundException("decisão não encontrada");
      const absorvido = await trx
        .selectFrom("bids")
        .select("merged_into")
        .where("id", "=", merge.into_bid_id)
        .executeTakeFirst();
      if (absorvido?.merged_into)
        throw new ConflictException({
          code: "BID_LATER_MERGE",
          message: "Desfaça antes a junção mais recente.",
          candidates: [],
        });
      const m = merge.moved as Movido;
      const de = merge.from_bid_id;
      await trx.updateTable("bids").set({ merged_into: null }).where("id", "=", de).execute();
      if (m.redirecionados.length)
        await trx
          .updateTable("bids")
          .set({ merged_into: de })
          .where("id", "in", m.redirecionados)
          .execute();
      if (m.origens.length)
        await trx
          .updateTable("bid_origins")
          .set({ bid_id: de })
          .where("id", "in", m.origens)
          .execute();
      if (m.entradas.length)
        await trx
          .updateTable("radar_entries")
          .set({ bid_id: de })
          .where("id", "in", m.entradas)
          .execute();
      if (m.documentos.length)
        await trx
          .updateTable("documents")
          .set({ lead_id: merge.from_lead_id })
          .where("id", "in", m.documentos)
          .where("lead_id", "=", merge.into_lead_id)
          .execute();
      // Junção antiga não anotava `arquivado`: vale o comportamento anterior.
      if (merge.from_lead_id && merge.into_lead_id && m.arquivado !== false)
        await trx
          .updateTable("leads")
          .set({ archived_at: null, status_reason: null })
          .where("id", "=", merge.from_lead_id)
          .execute();
      if (m.reativado && merge.into_lead_id)
        await trx
          .updateTable("leads")
          .set({ archived_at: m.reativado.em, status_reason: m.reativado.motivo })
          .where("id", "=", merge.into_lead_id)
          .execute();
      if (m.fornecedores?.length)
        await trx
          .updateTable("supplier_events")
          .set({ bid_id: de })
          .where("id", "in", m.fornecedores)
          .execute();
      for (const h of m.lembretes ?? [])
        await trx
          .updateTable("bid_reminders")
          .set({
            manual: false,
            notified_days: null,
            ...(h.antes ? { due_at: h.antes } : {}),
          })
          .where("bid_id", "=", merge.into_bid_id)
          .where("kind", "=", h.kind)
          // Se alguém ajustou de novo depois da junção, o ajuste novo fica.
          .where("due_at", "=", new Date(h.data))
          .execute();
      await sincronizarLembretes(trx, c.organizationId, de);
      await sincronizarLembretes(trx, c.organizationId, merge.into_bid_id);
      if (merge.doubt_id)
        await trx
          .updateTable("bid_doubts")
          .set({ state: "pendente", decided_by: null, decided_at: null })
          .where("id", "=", merge.doubt_id)
          .execute();
      await trx
        .updateTable("bid_merges")
        .set({ undone_by: quem.userId, undone_at: new Date().toISOString() })
        .where("id", "=", id)
        .execute();
      return { ok: true };
    });
  }
}

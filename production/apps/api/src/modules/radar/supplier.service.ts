import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  abrirCampo,
  fecharCampo,
  oportunidadeDireta,
  oportunidadesDiretas,
  registrarCertame,
  scanWithClamav,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { decryptSecret, encryptSecret } from "integrations-security";
import { KYSELY_DB } from "../../db/db.module.js";
import { LeadsService } from "../leads/leads.service.js";
import { avisarResponsavel, sincronizarLembretes } from "./lembretes.js";
import { ehGestor, naCarteira, quemE, type Quem } from "./radar-scope.js";
import { eligible } from "./radar.service.js";
import {
  camposValidos,
  textoLimpo,
  type CamposDoPortal,
  type Envelope,
  type InboxDto,
} from "./supplier-inlet.js";
import { guardarEComparar, travarAnos } from "./semelhantes.js";

type Tx = Transaction<Database>;

export type MotivoDoIsolamento =
  | "destinatario"
  | "origem-nao-autenticada"
  | "dominio-desconhecido"
  | "anexo-infectado"
  | "formato"
  | "versao-divergente";

export type Recebido =
  | { received: true; isolated: MotivoDoIsolamento }
  | { received: true; duplicate: boolean; obsolete?: boolean };

interface Proposta {
  reference: string;
  domain: string;
  cnpj: string;
  agency: string;
  process: string;
  lot: string;
  kind: CamposDoPortal["kind"];
  revision: number;
  title: string;
  deadline: string;
  /** Ausente nos eventos recebidos antes de o corpo ser guardado. Cifrado no banco. */
  body?: string;
  bodyKey?: string;
}

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const MUDOU = "A situação mudou. Atualize a fila antes de decidir.";

/**
 * Para onde vai HOJE cada evento: o dono da oportunidade do certame, na falta o do lead, a escolha
 * da triagem e só então o dono da conta. Parecido ainda sem decisão ou mais de uma conta: ninguém.
 * Nunca autoriza pela fotografia da entrada.
 */
const destinos = sql`
  select e.id, e.proposal, e.state, e.bid_id as "bidId", e.created_at as "createdAt",
         d.lead_id as "leadId",
         coalesce(case when o.status = 'aberta' then o.id end, v.opp) as "opportunityId",
         u.id as "ownerId", u.name as "ownerName",
         case when u.id is not null then null
              when d.lead_id is null and duvida.tem then 'parecida'
              when d.lead_id is null and coalesce(conta.total, 0) > 1 then 'contas'
              else 'sem-responsavel' end as triagem
    from supplier_events e
    left join lateral (
      select l.id as lead_id, l.owner_user_id as lead_owner, l.converted_opportunity_id as opp
        from bid_leads bl join leads l on l.id = bl.lead_id and l.archived_at is null and l.anonymized_at is null
        left join bid_lots t on t.id = bl.lot_id
       where bl.bid_id = e.bid_id and (bl.lot_id is null or t.lot = e.proposal->>'lot')
       order by (bl.lot_id is null) limit 1) d on true
    -- Registrado direto numa oportunidade (sem lead): as mensagens seguintes vão para ela.
    left join lateral (
      select z.opportunity_id as opp
        from (${oportunidadesDiretas(sql`e.bid_id`, sql`e.proposal->>'lot'`)}) z
       where d.lead_id is null limit 1) v on true
    -- Fechada também: o dono dela segue sendo quem atende o certame.
    left join opportunities o on o.id = coalesce(d.opp, v.opp) and o.deleted_at is null
    left join lateral (
      select count(*) as total, (array_agg(owner_user_id))[1] as owner from companies
       where archived_at is null and regexp_replace(tax_id, '[^0-9]', '', 'g') = e.proposal->>'cnpj') conta on true
    left join lateral (
      select exists(select 1 from bid_doubts x where x.state = 'pendente'
                      and e.bid_id in (x.bid_id, x.other_bid_id)) as tem) duvida on true
    left join lateral (
      select p.id, p.name from (values
          (1, o.owner_user_id), (2, d.lead_owner),
          (3, case when e.assigned_by is not null then e.owner_id end),
          (4, case when d.lead_id is null and not duvida.tem and conta.total = 1 then conta.owner end)
        ) c(ordem, id)
        join users p on p.id = c.id and p.status = 'ativo'
        left join permission_profiles pp on pp.id = p.permission_profile_id
       where p.role = 'org_admin' or pp.capabilities ? 'business.write'
       order by c.ordem limit 1) u on true`;

interface Destino {
  id: string;
  proposal: Proposta;
  state: string;
  bidId: string | null;
  leadId: string | null;
  opportunityId: string | null;
  ownerId: string | null;
  ownerName: string | null;
  triagem: "parecida" | "contas" | "sem-responsavel" | null;
}

const destinoDe = async (trx: Tx, id: string) =>
  (await sql<Destino>`select * from (${destinos}) x where x.id = ${id}`.execute(trx)).rows[0];

const dono = sql`x."ownerId"`;
const alcanca = (q: Quem) =>
  ehGestor(q)
    ? sql<boolean>`(x."ownerId" is null or ${naCarteira(q, dono)})`
    : sql<boolean>`coalesce(x."ownerId" = ${q.userId}::uuid, false)`;

async function avisar(trx: Tx, org: string, d: Destino) {
  await avisarResponsavel(trx, org, d.ownerId, {
    title: d.ownerId ? "Novo evento de fornecedor" : "Evento de fornecedor para triagem",
    body: d.proposal.title,
    route: "/app/leads/fornecedores",
    sourceTable: "supplier_events",
    sourceId: d.id,
  });
}

@Injectable()
export class SupplierService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  /** A chave da organização do caminho; sem caixa ou sem chave, nada é aceito. */
  async connectorKey(org: string): Promise<Buffer | null> {
    const row = await withTenant(this.db, { organizationId: org }, (trx) =>
      trx.selectFrom("supplier_inbox").select("connector_key_encrypted as k").executeTakeFirst(),
    );
    return row?.k ? Buffer.from(decryptSecret(row.k), "hex") : null;
  }

  private async somenteAdmin(trx: Tx, c: TenantContext) {
    const u = await quemE(trx, c);
    if (u.role !== "org_admin") throw new ForbiddenException();
    return u;
  }

  private async estado(trx: Tx) {
    const inbox = await trx
      .selectFrom("supplier_inbox")
      .select(["address", "domains", "enabled", "connector_key_at as keyAt"])
      .executeTakeFirst();
    const isolated = await trx
      .selectFrom("supplier_isolated")
      .select(["id", "reason", "domain", "created_at as at"])
      .orderBy("created_at", "desc")
      .limit(20)
      .execute();
    return { inbox: inbox ?? null, isolated };
  }

  inbox(c: TenantContext) {
    return withTenant(this.db, c, async (trx) => {
      await this.somenteAdmin(trx, c);
      return this.estado(trx);
    });
  }

  save(c: TenantContext, dto: InboxDto) {
    return withTenant(this.db, c, async (trx) => {
      const u = await this.somenteAdmin(trx, c);
      const address = dto.address.toLowerCase();
      // A caixa é técnica: endereço de pessoa do time seria ler caixa pessoal.
      const pessoa = await trx
        .selectFrom("users")
        .select("id")
        .where(sql<boolean>`lower(email) = ${address}`)
        .executeTakeFirst();
      if (pessoa)
        throw new BadRequestException("Use um endereço exclusivo, diferente dos logins da equipe.");
      const domains = dto.domains.map((d) => d.toLowerCase());
      await sql`insert into supplier_inbox(organization_id, address, domains, enabled, updated_by)
        values (${c.organizationId}, ${address}, ${domains}::text[], ${dto.enabled}, ${u.userId})
        on conflict (organization_id) do update set address = excluded.address, domains = excluded.domains,
          enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`.execute(
        trx,
      );
      return this.estado(trx);
    });
  }

  /** Gera ou troca a chave. O valor aparece só nesta resposta; a anterior deixa de valer. */
  newKey(c: TenantContext) {
    return withTenant(this.db, c, async (trx) => {
      const u = await this.somenteAdmin(trx, c);
      const key = randomBytes(32).toString("hex");
      const r = await trx
        .updateTable("supplier_inbox")
        .set({
          connector_key_encrypted: encryptSecret(key),
          connector_key_at: new Date().toISOString(),
          updated_by: u.userId,
        })
        .executeTakeFirst();
      if (!Number(r.numUpdatedRows))
        throw new BadRequestException("Salve o endereço e os domínios antes de gerar a chave.");
      return { key, organizationId: c.organizationId };
    });
  }

  private isolar(org: string, e: Envelope, reason: MotivoDoIsolamento) {
    return withTenant(this.db, { organizationId: org }, async (trx): Promise<Recebido> => {
      // O domínio registrado é o autenticado; o declarado pelo remetente não é guardado.
      await trx
        .insertInto("supplier_isolated")
        .values({
          organization_id: org,
          message_hash: e.messageHash,
          reason,
          domain: e.domain.toLowerCase().slice(0, 253),
        })
        .onConflict((oc) => oc.columns(["organization_id", "message_hash", "reason"]).doNothing())
        .execute();
      return { received: true, isolated: reason };
    });
  }

  private async antivirus(anexos: string[]): Promise<boolean> {
    for (const anexo of anexos) {
      const r = await scanWithClamav(
        process.env.CLAMAV_HOST || "clamav",
        Number(process.env.CLAMAV_PORT) || 3310,
        Buffer.from(anexo, "base64"),
      ).catch(() => null);
      // Sem veredito não entra: o servidor de e-mail guarda a mensagem e tenta de novo.
      if (!r || r.verdict === "error")
        throw new ServiceUnavailableException("Antivírus indisponível.");
      if (r.verdict === "infected") return false;
    }
    return true;
  }

  /**
   * Um evento autenticado. Tudo que grava acontece numa transação só: se cair no meio, nada fica e
   * o servidor de e-mail, que ainda tem a mensagem, entrega de novo sem duplicar.
   */
  async receive(org: string, e: Envelope): Promise<Recebido> {
    const inbox = await withTenant(this.db, { organizationId: org }, (trx) =>
      trx.selectFrom("supplier_inbox").select(["address", "domains", "enabled"]).executeTakeFirst(),
    );
    if (!inbox?.enabled) throw new ForbiddenException("Caixa de fornecedores pausada.");
    const domain = e.domain.toLowerCase();
    if (e.recipient.toLowerCase() !== inbox.address) return this.isolar(org, e, "destinatario");
    if (!domain || domain !== e.senderDomain.toLowerCase())
      return this.isolar(org, e, "origem-nao-autenticada");
    if (!inbox.domains.includes(domain)) return this.isolar(org, e, "dominio-desconhecido");
    if (!(await this.antivirus(e.attachments))) return this.isolar(org, e, "anexo-infectado");
    const campos = camposValidos(e.fields);
    if (!campos) return this.isolar(org, e, "formato");
    const r = await this.registrar(org, domain, e.messageHash, campos, textoLimpo(e.body));
    return r === "versao-divergente" ? this.isolar(org, e, r) : r;
  }

  private registrar(
    org: string,
    domain: string,
    messageHash: string,
    f: CamposDoPortal,
    body: string | undefined,
  ) {
    return withTenant(this.db, { organizationId: org }, async (trx) => {
      const reference = hash([org, domain, f.cnpj, f.process.toUpperCase(), f.lot.toUpperCase()]);
      await sql`select pg_advisory_xact_lock(hashtextextended(${reference}, 1))`.execute(trx);
      // A mesma mensagem reentregue: já está aqui, qualquer que seja o estado.
      const repetida = await trx
        .selectFrom("supplier_events")
        .select("id")
        .where("message_hash", "=", messageHash)
        .executeTakeFirst();
      if (repetida) return { received: true, duplicate: true } as const;
      const conta = await sql<{ name: string }>`select name from companies
        where archived_at is null and regexp_replace(tax_id, '[^0-9]', '', 'g') = ${f.cnpj} limit 1`.execute(
        trx,
      );
      const p: Proposta = {
        reference,
        domain,
        cnpj: f.cnpj,
        agency: f.agency?.trim() || conta.rows[0]?.name || `CNPJ ${f.cnpj}`,
        process: f.process,
        lot: f.lot,
        kind: f.kind,
        revision: f.revision,
        title: f.title.trim(),
        deadline: new Date(f.deadline).toISOString(),
        body,
      };
      const dedupe = hash([reference, p.kind, p.revision]);
      const fingerprint = hash([p.cnpj, p.process, p.lot, p.title, p.deadline]);
      const anterior = await trx
        .selectFrom("supplier_events")
        .select("fingerprint")
        .where("dedupe", "=", dedupe)
        .executeTakeFirst();
      if (anterior)
        return anterior.fingerprint === fingerprint
          ? ({ received: true, duplicate: true } as const)
          : ("versao-divergente" as const);
      const daMesma = sql<boolean>`proposal->>'reference' = ${reference}`;
      const posterior = await trx
        .selectFrom("supplier_events")
        .select("id")
        .where(daMesma)
        .where(sql<boolean>`(proposal->>'revision')::int > ${p.revision}`)
        .limit(1)
        .executeTakeFirst();
      if (posterior) return { received: true, duplicate: false, obsolete: true } as const;
      await trx
        .updateTable("supplier_events")
        .set({ state: "superseded" })
        .where("state", "=", "pending")
        .where(daMesma)
        .where(sql<boolean>`(proposal->>'revision')::int < ${p.revision}`)
        .execute();
      // A mesma porta do Radar e do lead à mão: é ela que impede o lead duplicado.
      const ano = Number(/(?<!\d)20\d\d(?!\d)/.exec(p.process)?.[0] ?? p.deadline.slice(0, 4));
      await travarAnos(trx, org, ano);
      const certame = await registrarCertame(trx, org, {
        orgao: p.agency,
        cnpjDoOrgao: p.cnpj,
        processo: p.process,
        numero: f.number ?? null,
        ano,
        titulo: p.title,
        fonte: "fornecedores",
        referencia: reference,
      });
      // Número diferente não basta para ser outra compra: órgão, objeto e datas também perguntam.
      if (certame.novo)
        await guardarEComparar(trx, org, certame.bidId, {
          orgao: p.agency,
          cnpj: p.cnpj,
          processo: p.process,
          numero: f.number ?? null,
          ano,
          objeto: p.title,
          prazo: p.deadline,
        });
      // O id vem antes: o corpo cifrado é preso à linha.
      const id = randomUUID();
      await trx
        .insertInto("supplier_events")
        .values({
          id,
          organization_id: org,
          dedupe,
          fingerprint,
          proposal: JSON.stringify(fecharCampo(org, "supplier_events", id, p)),
          bid_id: certame.bidId,
          message_hash: messageHash,
        })
        .execute();
      const destino = (await destinoDe(trx, id))!;
      await trx
        .updateTable("supplier_events")
        .set({ owner_id: destino.ownerId })
        .where("id", "=", id)
        .execute();
      await avisar(trx, org, destino);
      return { received: true, duplicate: false } as const;
    });
  }

  /** Dado comercial e o texto da mensagem: nem caixa, nem cabeçalho ou anexo existem aqui. */
  list(c: TenantContext) {
    return withTenant(this.db, c, async (trx) => {
      const q = await quemE(trx, c);
      const rows = (
        await sql<Destino>`select * from (${destinos}) x
          where x.state = 'pending' and ${alcanca(q)}
          order by x.proposal->>'deadline', x.id limit 100`.execute(trx)
      ).rows;
      return {
        canTriage: ehGestor(q),
        items: rows.map((r) => {
          const p = abrirCampo(c.organizationId, "supplier_events", r.id, r.proposal).json;
          return {
            id: r.id,
            domain: p.domain,
            cnpj: p.cnpj,
            agency: p.agency,
            process: p.process,
            lot: p.lot,
            kind: p.kind,
            revision: p.revision,
            title: p.title,
            deadline: p.deadline,
            body: p.body ?? null,
            ownerName: r.ownerName,
            triage: r.triagem,
            mine: r.ownerId === q.userId,
            leadId: r.leadId,
            opportunityId: r.opportunityId,
          };
        }),
      };
    });
  }

  private async travar(trx: Tx, q: Quem, id: string) {
    await sql`select 1 from supplier_events where id = ${id} for update`.execute(trx);
    const d = (
      await sql<Destino>`select * from (${destinos}) x where x.id = ${id} and ${alcanca(q)}`.execute(
        trx,
      )
    ).rows[0];
    if (!d) throw new NotFoundException();
    return d;
  }

  assign(c: TenantContext, id: string, ownerId: string) {
    return withTenant(this.db, c, async (trx) => {
      const q = await quemE(trx, c);
      if (!ehGestor(q)) throw new ForbiddenException("A triagem é do gestor ou do administrador.");
      const d = await this.travar(trx, q, id);
      if (d.state !== "pending" || d.ownerId) throw new ConflictException(MUDOU);
      if (!(await eligible(trx, ownerId)))
        throw new BadRequestException("responsável sem permissão de venda");
      await trx
        .updateTable("supplier_events")
        .set({ owner_id: ownerId, assigned_by: q.userId })
        .where("id", "=", id)
        .execute();
      await avisar(trx, c.organizationId, { ...d, ownerId });
      return { ok: true };
    });
  }

  decide(c: TenantContext, id: string, approve: boolean, opportunityId?: string) {
    return withTenant(this.db, c, async (trx) => {
      const q = await quemE(trx, c);
      // Mesma trava de quem cria lead pelo Radar ou à mão, ANTES da linha (a entrada trava nesta ordem).
      await sql`select bid_lock(${c.organizationId}, b.year) from supplier_events e
          join bids b on b.id = e.bid_id where e.id = ${id}`.execute(trx);
      const d = await this.travar(trx, q, id);
      const state = approve ? "approved" : "rejected";
      if (d.state === state) {
        const feito = await trx
          .selectFrom("supplier_events")
          .select("task_id as taskId")
          .where("id", "=", id)
          .executeTakeFirst();
        return { state, leadId: d.leadId, taskId: feito?.taskId ?? null };
      }
      if (d.state !== "pending") throw new ConflictException(MUDOU);
      let lead = d.leadId;
      let oportunidade = d.opportunityId;
      let task: string | null = null;
      if (approve && opportunityId) {
        if (oportunidade || lead)
          throw new ConflictException("Este evento já tem lead ou oportunidade. Atualize a fila.");
        const donoDoAlvo = sql`o.owner_user_id`;
        const alvo = await sql`select 1 from opportunities o
           where o.id = ${opportunityId} and o.status = 'aberta' and o.deleted_at is null
             and ${naCarteira(q, donoDoAlvo)} for share`.execute(trx);
        if (!alvo.rows.length)
          throw new BadRequestException("Escolha uma oportunidade em aberto da sua carteira.");
        oportunidade = opportunityId;
      }
      if (approve) {
        if (d.ownerId !== q.userId)
          throw new ConflictException("Só o responsável atual registra o evento.");
        const p = d.proposal;
        if (p.kind === "convite" && !lead && !oportunidade)
          lead = await this.criarLead(trx, c, d, q.userId);
        task = (
          await trx
            .insertInto("tasks")
            .values({
              organization_id: c.organizationId,
              assignee_user_id: q.userId,
              opportunity_id: oportunidade,
              created_by_user_id: q.userId,
              origin: "automacao",
              client_request_id: id,
              title: `Fornecedor (${p.kind}): ${p.title}`.slice(0, 190),
              description: `Processo ${p.process} · Lote ${p.lot}`,
              due_at: p.deadline,
              priority: "media",
            })
            .returning("id")
            .executeTakeFirstOrThrow()
        ).id;
      }
      await trx
        .updateTable("supplier_events")
        .set({
          state,
          owner_id: d.ownerId,
          lead_id: approve ? lead : null,
          opportunity_id: approve ? oportunidade : null,
          task_id: task,
          decided_by: q.userId,
          decided_at: new Date().toISOString(),
        })
        .where("id", "=", id)
        .execute();
      // Suspensão, cancelamento ou prazo registrado muda os lembretes do certame e do lead.
      if (approve) {
        const certames = await sql<{
          id: string;
        }>`select ${d.bidId}::uuid as id where ${d.bidId}::uuid is not null
          union select bid_id from bid_leads where lead_id = ${lead}`.execute(trx);
        for (const { id: certame } of certames.rows)
          await sincronizarLembretes(trx, c.organizationId, certame);
      }
      return { state, leadId: approve ? lead : null, taskId: task };
    });
  }

  private async criarLead(trx: Tx, c: TenantContext, d: Destino, owner: string) {
    const p = d.proposal;
    if (Date.parse(p.deadline) <= Date.now()) throw new ConflictException("Convite expirado.");
    // Outro certame, ainda não declarado diferente deste, já está numa oportunidade.
    if (await oportunidadeDireta(trx, d.bidId!))
      throw new ConflictException({
        code: "BID_SIMILAR",
        message: "Pode ser a mesma compra de uma oportunidade em andamento. Resolva o par antes.",
        candidates: [],
      });
    const lead = await this.leads.createInTransaction(trx, c, {
      origin: "licitacao",
      ownerUserId: owner,
      contactName: p.agency,
      channelHandle: `${p.process} · lote ${p.lot}`,
      message: p.title,
    });
    try {
      await trx
        .insertInto("bid_leads")
        .values({ organization_id: c.organizationId, bid_id: d.bidId!, lead_id: lead.id })
        .execute();
    } catch (err) {
      if ((err as { code?: string }).code !== "23505") throw err;
      throw new ConflictException({
        code: "BID_SIMILAR",
        message: "Pode ser a mesma licitação de um lead que já existe. Resolva o par antes.",
        candidates: [],
      });
    }
    // A empresa que a caixa já conhece (uma só com o CNPJ) vai junto, se o responsável a alcança.
    const dono = await quemE(trx, { ...c, actorUserId: owner });
    const donoDaConta = sql`c.owner_user_id`;
    await sql`update leads set converted_company_id = c.id
        from (select (array_agg(id))[1] as id, (array_agg(owner_user_id))[1] as owner_user_id
                from companies
               where archived_at is null and regexp_replace(tax_id, '[^0-9]', '', 'g') = ${p.cnpj}
              having count(*) = 1) c
       where leads.id = ${lead.id} and ${naCarteira(dono, donoDaConta)}`.execute(trx);
    return lead.id;
  }
}

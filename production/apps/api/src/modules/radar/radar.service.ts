import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  registrarCertame,
  withTenant,
  type Database,
  type TenantContext,
  oportunidadeDireta,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { LeadsService } from "../leads/leads.service.js";
import type { Aviso, FonteId, Situacao } from "./fonte.js";
import {
  destinatariosDoAviso,
  inserirAviso,
  mudancasDoEdital,
  sincronizarLembretes,
} from "./lembretes.js";
import { FONTES_ESTADUAIS, NOMES } from "./estaduais/catalogo.js";
import { certamesDiferentes, pareceRepetida } from "./mesmo-certame.js";
import { origensDoCertame } from "./origens.js";
import { comoAviso, duvidar, type DadosDaLicitacao } from "./semelhantes.js";
import { assess, hash, type Aderencia, type Perfil } from "./qualification.js";

type Tx = Transaction<Database>;

export interface Config {
  profile: Perfil;
  revision: number;
}

/** O que a entrada fez: serve ao registro do trabalho e à contagem de duplicados evitados. */
export interface Resultado {
  certameNovo: boolean;
  lead: "criado" | "ja-existia" | "retido-por-duvida" | "nao";
}

/** A fonte pode reenviar fora de ordem: publicação mais antiga não volta atrás. */
function outdated(saved: Aviso, incoming: Aviso) {
  // Nas estaduais a data é a do arquivo: a mesma data com outro conteúdo entra.
  if (incoming.versao) return saved.atualizadoEm > incoming.atualizadoEm;
  if (saved.atualizadoEm !== incoming.atualizadoEm)
    return saved.atualizadoEm > incoming.atualizadoEm;
  return saved.situacao !== "divulgada" && incoming.situacao === "divulgada";
}

export async function eligible(trx: Tx, id: string | null) {
  if (!id) return null;
  const r = await sql<{ id: string }>`select u.id from users u
    left join permission_profiles p on u.permission_profile_id = p.id
   where u.id = ${id} and u.status = 'ativo'
     and (u.role = 'org_admin' or p.capabilities ? 'business.write') for share of u`.execute(trx);
  return r.rows[0]?.id ?? null;
}

async function ownerByCnpj(trx: Tx, cnpj: string | null) {
  if (!cnpj) return { ambiguous: false, id: null };
  const matches = await sql<{ owner: string | null }>`select owner_user_id as owner from companies
    where regexp_replace(tax_id, '[^0-9A-Za-z]', '', 'g') = ${cnpj} and archived_at is null
    limit 2 for share`.execute(trx);
  if (matches.rows.length > 1) return { ambiguous: true, id: null };
  return { ambiguous: false, id: matches.rows[0]?.owner ?? null };
}

export async function notify(
  trx: Tx,
  org: string,
  user: string | null,
  n: { title: string; body: string; route: string; sourceTable: string; sourceId: string },
) {
  const recipient = await eligible(trx, user);
  if (!recipient) return;
  await trx
    .insertInto("notifications")
    .values({
      organization_id: org,
      user_id: recipient,
      kind: "licitacao",
      title: n.title,
      body: n.body,
      route: n.route,
      source_table: n.sourceTable,
      source_id: n.sourceId,
    })
    .execute();
}

function headline(antes: Situacao | null, agora: Situacao): string {
  if (agora === "suspensa" && antes !== "suspensa") return "Licitação suspensa";
  if (agora === "divulgada" && antes === "suspensa") return "Licitação reaberta";
  if (agora === "revogada" && antes !== "revogada") return "Licitação revogada";
  if (agora === "anulada" && antes !== "anulada") return "Licitação anulada";
  return "Atualização de licitação";
}

function avisoDaFonte(erro: string | null) {
  const ano = /_SEM_ARQUIVO_(\d{4})$/.exec(erro ?? "")?.[1];
  return ano
    ? `O portal ainda não publicou o arquivo de ${ano}. Os dados já carregados continuam valendo.`
    : null;
}

/** Leads novos avisados um a um por dia; a primeira carga traz centenas. */
const AVISOS_DE_LEAD_POR_DIA = 10;
const NOVO_LEAD = "Novo lead de licitação";
const MAIS_LEADS = "Há mais leads novos de licitação";

/** Origem, data e atribuição do dado estadual, no texto que a pessoa lê no lead. */
function origemDoDado(source: Exclude<FonteId, "pncp">, n: Aviso) {
  const dia = new Date(n.atualizadoEm).toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  const { nome, atribuicao } = NOMES[source];
  const semItens = n.itens.length ? "" : " Itens não informados pela fonte.";
  return `Origem: ${nome}; dados de ${dia}. ${atribuicao} Ainda não visto no PNCP.${semItens}`;
}

@Injectable()
export class RadarService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  async save(c: TenantContext, profile: Perfil, enabled: boolean, revision: number) {
    return withTenant(this.db, c, async (trx) => {
      if (enabled && !(await eligible(trx, profile.ownerId)))
        throw new BadRequestException("Responsável sem permissão de venda.");
      const actor = c.actorUserId!;
      const fontes = profile.fontes ?? [];
      const fora = fontes.find((f) => !profile.ufs.includes(f.toUpperCase()));
      if (fora)
        throw new BadRequestException(
          `Para ligar o portal ${fora.toUpperCase()}, inclua o estado nos estados atendidos.`,
        );
      const r = await sql<{ revision: number }>`
        insert into radar_profiles (organization_id, profile, enabled, updated_by)
        select ${c.organizationId}::uuid, ${JSON.stringify(profile)}::jsonb, ${enabled}::boolean, ${actor}::uuid
         where ${revision} = 0 or exists (select 1 from radar_profiles where revision = ${revision})
        on conflict (organization_id) do update set enabled = excluded.enabled, profile = excluded.profile,
          updated_by = excluded.updated_by, revision = radar_profiles.revision + 1, updated_at = now()
          where radar_profiles.revision = ${revision}
        returning revision`.execute(trx);
      if (!r.rows[0]) throw new ConflictException("Perfil alterado. Reabra o Radar.");
      // Buscas fora da nova cobertura saem; as que ficam voltam um dia e retomam dali.
      await sql`delete from radar_tracks where source = 'pncp'
        and not (uf = any(${profile.ufs}::text[]) and modality = any(${profile.modalities}::int[]))`.execute(
        trx,
      );
      await sql`insert into radar_tracks (organization_id, source, uf, modality)
        select ${c.organizationId}::uuid, 'pncp', uf, m
          from unnest(${profile.ufs}::text[]) uf cross join unnest(${profile.modalities}::int[]) m
        on conflict (organization_id, source, uf, modality) do update set page = 1,
          checkpoint = least(radar_tracks.checkpoint, (now() at time zone 'America/Sao_Paulo')::date - 1),
          scan_end = null, token = null, lease_until = null, next_run = now(), last_error = null,
          failures = 0`.execute(trx);
      // Portal estadual desligado: sai da agenda e da fila. O que já foi guardado fica.
      await sql`delete from radar_tracks where source <> 'pncp' and not (source = any(${fontes}::text[]))`.execute(
        trx,
      );
      await sql`delete from radar_pending where source <> 'pncp' and not (source = any(${fontes}::text[]))`.execute(
        trx,
      );
      await sql`insert into radar_tracks (organization_id, source, uf, modality)
        select ${c.organizationId}::uuid, f, upper(f), 0 from unnest(${fontes}::text[]) f
        on conflict (organization_id, source, uf, modality) do update set page = 1, token = null,
          lease_until = null, next_run = now(), last_error = null, failures = 0`.execute(trx);
      return r.rows[0];
    });
  }

  async origens(c: TenantContext, certameId: string) {
    return withTenant(this.db, c, async (trx) => {
      const achado = await origensDoCertame(trx, certameId);
      if (!achado.origens.length) throw new NotFoundException("certame não encontrado");
      return achado;
    });
  }

  /** Perfil e saúde da coleta: "dados de <data>", o que está atrasado e o que ficou pendente. */
  async status(c: TenantContext) {
    return withTenant(this.db, c, async (trx) => {
      const config = await trx
        .selectFrom("radar_profiles")
        .select(["profile", "revision", "enabled"])
        .executeTakeFirst();
      const tracks = (
        await sql<{
          source: string;
          uf: string;
          modality: number;
          dadosDe: Date | null;
          proximaTentativa: Date;
          erro: string | null;
          falhas: number;
        }>`select source, uf, modality, last_success as "dadosDe", next_run as "proximaTentativa",
             last_error as erro, failures as falhas from radar_tracks order by source, uf, modality`.execute(
          trx,
        )
      ).rows;
      const pending = (
        await sql<{
          source: string;
          reference: string;
          tentativas: number;
          erro: string | null;
          desde: Date;
        }>`select source, reference, attempts as tentativas, last_error as erro, created_at as desde
             from radar_pending where last_error is not null order by created_at limit 50`.execute(
          trx,
        )
      ).rows;
      const waiting = (
        await sql<{ n: string }>`select count(*) as n from radar_pending`.execute(trx)
      ).rows[0]!.n;
      const doubts = (
        await sql<{
          n: string;
        }>`select count(*) as n from bid_doubts where state = 'pendente'`.execute(trx)
      ).rows[0]!.n;
      const dates = tracks.map((t) => t.dadosDe);
      const lidos = (
        await sql<{ source: string; dados: string | null }>`select
             coalesce(notice->>'fonte', 'pncp') as source, max(notice->>'atualizadoEm') as dados
             from radar_entries group by 1`.execute(trx)
      ).rows;
      const ligadas = (config?.profile as Perfil | undefined)?.fontes ?? [];
      return {
        // Origem, atribuição e data dos dados de cada portal estadual.
        portais: FONTES_ESTADUAIS.map((id) => {
          const busca = tracks.find((t) => t.source === id);
          return {
            id,
            ...NOMES[id],
            ligado: ligadas.includes(id),
            dadosDe: lidos.find((l) => l.source === id)?.dados ?? null,
            ultimaLeitura: busca?.dadosDe ?? null,
            erro: busca?.erro ?? null,
            aviso: avisoDaFonte(busca?.erro ?? null),
          };
        }),
        config: config ?? null,
        // A data mais antiga entre as buscas; nula enquanto alguma nunca terminou.
        dadosDe:
          dates.length && dates.every(Boolean)
            ? new Date(Math.min(...dates.map((d) => d!.getTime())))
            : null,
        buscas: tracks,
        pendencias: pending,
        naFila: Number(waiting),
        duvidas: Number(doubts),
      };
    });
  }

  /** Calibração sobre o que já foi coletado. Só lê: não cria lead, aviso nem certame. */
  async preview(c: TenantContext, profile: Perfil) {
    return withTenant(this.db, c, async (trx) => {
      const rows = await trx
        .selectFrom("radar_entries")
        .select(["control", "notice"])
        .orderBy("changed_at", "desc")
        .limit(500)
        .execute();
      const totals = { lead: 0, revisao: 0, radar: 0, arquivo: 0 };
      const amostra = rows.map((r) => {
        const aviso = r.notice as Aviso;
        const a = assess(aviso, profile);
        totals[a.group]++;
        return {
          referencia: r.control,
          objeto: aviso.objeto,
          grupo: a.group,
          score: a.score,
          motivos: a.reasons,
        };
      });
      return { avaliados: rows.length, totais: totals, amostra: amostra.slice(0, 50) };
    });
  }

  /** Porta única de um edital completo, de qualquer fonte, na transação de quem chama. */
  async ingest(
    trx: Tx,
    org: string,
    source: FonteId,
    cfg: Config,
    n: Aviso,
  ): Promise<Resultado | null> {
    const c = { organizationId: org };
    // A trava cobre também a primeira versão, antes da linha existir.
    await sql`select pg_advisory_xact_lock(hashtextextended(${org + ":radar:" + n.referencia}, 0))`.execute(
      trx,
    );
    const old = await trx
      .selectFrom("radar_entries")
      .selectAll()
      .where("control", "=", n.referencia)
      .forUpdate()
      .executeTakeFirst();
    const saved = old?.notice as Aviso | undefined;
    if (saved && outdated(saved, n)) return null;

    // A entrada única do certame (L1): serializa por organização e ano até o fim da transação.
    // A trava vem antes da procura, para duas fontes ao mesmo tempo verem uma a outra.
    // O ano vizinho também: a mesma compra sai como 2026 num sistema e 2027 noutro. Em ordem, para
    // duas transações não se travarem uma à outra.
    for (const ano of [n.ano - 1, n.ano, n.ano + 1])
      await sql`select bid_lock(${org}, ${ano})`.execute(trx);
    const vistos = await this.emOutraFonte(trx, source, n);
    const certame = await registrarCertame(trx, org, {
      // Só a chave exata com resultado único une sozinha.
      mesmoQue: vistos.exatos.length === 1 ? vistos.exatos[0] : undefined,
      orgao: n.orgao,
      cnpjDoOrgao: n.cnpj,
      processo: n.processo,
      numero: n.numero,
      ano: n.ano,
      titulo: n.objeto.slice(0, 500),
      fonte: source,
      referencia: n.referencia,
    });
    const bidId = old?.bid_id ?? certame.bidId;
    const parecidas: string[] = [];
    for (const outro of new Set([
      ...vistos.exatos,
      ...vistos.parciais,
      ...(await this.emOutroSistema(trx, source, n)),
      ...(await this.pelaSemelhanca(trx, source, n)),
    ]))
      if (outro !== bidId && (await duvidar(trx, org, bidId, outro))) parecidas.push(outro);
    if (source === "pncp") await this.liberarDiferentes(trx, bidId, n);
    const temDuvida = await this.temDuvida(trx, bidId);
    const existing = await trx
      .selectFrom("bid_leads")
      .select("lead_id")
      .where("bid_id", "=", bidId)
      .orderBy("created_at")
      .executeTakeFirst();
    // Qualquer dúvida não resolvida como "diferente" com um certame que já tem lead segura o novo.
    const held = !existing && (await this.doubtWithLead(trx, bidId));
    const emOportunidade = existing ? null : await oportunidadeDireta(trx, bidId);

    const fingerprint = hash({ ...n, atualizadoEm: null, fonte: undefined });
    const changed = old?.fingerprint !== fingerprint;
    const evidence: Aderencia = assess(n, cfg.profile);
    const found = await ownerByCnpj(trx, n.cnpj);
    const owner =
      (old?.owner_id && existing ? old.owner_id : null) ??
      (await eligible(trx, found.id ?? cfg.profile.ownerId));
    if (evidence.eligible && (!owner || found.ambiguous)) {
      evidence.group = "revisao";
      evidence.reasons.push("Conferir titularidade da conta");
    }
    if (held || (temDuvida && !existing)) {
      if (evidence.eligible) evidence.group = "revisao";
      evidence.reasons.push("Pode ser a mesma licitação de outra já cadastrada: confira");
    }
    if (emOportunidade) {
      if (evidence.eligible) evidence.group = "revisao";
      evidence.reasons.push(
        emOportunidade === "mesmo"
          ? "Já registrada numa oportunidade: não abre lead"
          : "Pode ser a mesma compra de uma oportunidade em andamento: confira",
      );
    }
    if (old?.decision === "recusar") evidence.group = "arquivo";
    if (existing) evidence.group = "lead";
    const version = old ? old.sequence + Number(changed) : 1;
    // Origem, data do dado (`atualizadoEm`), atribuição e licença ficam gravadas com a publicação.
    const { atribuicao, licenca } = NOMES[source];
    const notice = JSON.stringify({ ...n, fonte: source, atribuicao, licenca });
    const entry = (
      await sql<{ id: string }>`insert into radar_entries (organization_id, bid_id, control, notice,
          fingerprint, evidence, classification, owner_id, profile_revision)
        values (${org}, ${bidId}, ${n.referencia}, ${notice}::jsonb, ${fingerprint},
          ${JSON.stringify(evidence)}::jsonb, ${evidence.group}, ${owner}, ${cfg.revision})
        on conflict (organization_id, control) do update set notice = excluded.notice,
          fingerprint = excluded.fingerprint, evidence = excluded.evidence,
          classification = excluded.classification, owner_id = excluded.owner_id,
          profile_revision = excluded.profile_revision, sequence = ${version}, checked_at = now(),
          changed_at = case when ${changed}::boolean then now() else radar_entries.changed_at end
        returning id`.execute(trx)
    ).rows[0]!;
    if (changed)
      await sql`insert into radar_versions (organization_id, entry_id, sequence, notice, evidence)
        values (${org}, ${entry.id}, ${version}, ${notice}::jsonb, ${JSON.stringify(evidence)}::jsonb)`.execute(
        trx,
      );

    await sincronizarLembretes(trx, org, bidId);
    await this.avisarRepetida(trx, org, entry.id, bidId, parecidas);

    const transition = saved && saved.situacao !== n.situacao;
    // Segunda publicação do mesmo certame não avisa de novo, salvo se trouxer outra situação.
    if (changed && (saved || (existing && n.situacao !== "divulgada"))) {
      const title = headline(saved?.situacao ?? null, n.situacao);
      const mudou = saved ? mudancasDoEdital(saved, n).join(". ") : "";
      if (existing) await this.notifyLead(trx, org, existing.lead_id, entry.id, title, mudou);
      else if (transition)
        await notify(trx, org, owner, {
          title,
          body: "Confira a situação e os prazos no Radar.",
          route: "/app/leads",
          sourceTable: "radar_entries",
          sourceId: entry.id,
        });
    }

    if (existing || emOportunidade === "mesmo")
      return { certameNovo: certame.novo, lead: "ja-existia" };
    if (held || emOportunidade) return { certameNovo: certame.novo, lead: "retido-por-duvida" };
    if (!owner || evidence.group !== "lead" || old?.decision)
      return { certameNovo: certame.novo, lead: "nao" };
    const lead = await this.leads.createInTransaction(trx, c, {
      origin: "licitacao",
      ownerUserId: owner,
      contactName: n.orgao,
      channelHandle: n.referencia,
      message: [
        n.objeto,
        ...(source === "pncp" ? [] : [origemDoDado(source, n)]),
        n.orcamento.situacao === "informado"
          ? `Estimativa global: ${n.orcamento.valor!.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`
          : `Orçamento ${n.orcamento.situacao === "zero" ? "informado como zero" : n.orcamento.situacao}`,
        n.link,
      ].join("\n"),
    });
    await trx
      .insertInto("bid_leads")
      .values({ organization_id: org, bid_id: bidId, lead_id: lead.id })
      .execute();
    await this.notifyLead(trx, org, lead.id, entry.id, NOVO_LEAD);
    return { certameNovo: certame.novo, lead: "criado" };
  }

  /**
   * Certames em que outra publicação tem a mesma chave. Publicação do PNCP procura só nas
   * estaduais (entre si, o PNCP segue a identidade e as dúvidas do banco).
   */
  private async emOutraFonte(trx: Tx, source: FonteId, n: Aviso) {
    const procurar = async (campo: "chaves" | "indicios", valores: string[], outra: boolean) => {
      if (!valores.length) return [];
      const r = await sql<{ bid_id: string }>`select distinct e.bid_id from radar_entries e
          join bids b on b.id = e.bid_id and b.merged_into is null
         where e.control <> ${n.referencia} and e.notice->${campo}::text ?| ${valores}::text[]
           and (not ${outra}::boolean or coalesce(e.notice->>'fonte', 'pncp') <> ${source})
           and (${source} <> 'pncp' or coalesce(e.notice->>'fonte', 'pncp') <> 'pncp')
         order by 1`.execute(trx);
      return r.rows.map((x) => x.bid_id);
    };
    return {
      exatos: await procurar("chaves", n.chaves ?? [], false),
      parciais: await procurar("indicios", n.indicios ?? [], true),
    };
  }

  /**
   * Outro sistema republica a mesma compra com outro CNPJ (SAEB e Licitações-e na Bahia) e o banco
   * não vê relação: mesmo processo longo no mesmo estado vira pergunta.
   */
  private async emOutroSistema(trx: Tx, source: FonteId, n: Aviso) {
    const longos = (n.indicios ?? []).filter((i) => /^[A-Z]{2}~\d{10,}$/.test(i));
    if (source !== "pncp" || !n.sistema || !longos.length) return [];
    const r = await sql<{ bid_id: string }>`select distinct e.bid_id from radar_entries e
        join bids b on b.id = e.bid_id and b.merged_into is null
       where e.control <> ${n.referencia} and e.notice->'indicios' ?| ${longos}::text[]
         and e.notice->>'fonte' = 'pncp' and e.notice->>'sistema' <> ${n.sistema}
       order by 1`.execute(trx);
    return r.rows.map((x) => x.bid_id);
  }

  /**
   * Publicações de outro sistema, no mesmo estado e em ano vizinho, que parecem a mesma compra mesmo com
   * outro número de processo (`pareceRepetida`). O SQL só reduz os candidatos.
   */
  private async pelaSemelhanca(trx: Tx, source: FonteId, n: Aviso) {
    const dias = [n.encerramento, n.abertura, n.sessao]
      .filter((d): d is string => !!d)
      .flatMap((d) =>
        [-1, 0, 1].map((k) =>
          new Date(Date.parse(d.slice(0, 10)) + k * 86_400_000).toISOString().slice(0, 10),
        ),
      );
    const r = await sql<{ bid_id: string; notice: Aviso }>`select e.bid_id, e.notice
        from radar_entries e join bids b on b.id = e.bid_id and b.merged_into is null
       where e.control <> ${n.referencia} and b.year between ${n.ano - 1} and ${n.ano + 1} and e.notice->>'uf' = ${n.uf}
         and (coalesce(e.notice->>'fonte', 'pncp') <> ${source}
              or (${source} = 'pncp' and e.notice->>'sistema' <> ${n.sistema ?? null}))
         and (abs((e.notice->'orcamento'->>'valor')::numeric - ${n.orcamento.valor}::numeric) <= 1
              or left(e.notice->>'encerramento', 10) = any(${dias}::text[])
              or left(e.notice->>'abertura', 10) = any(${dias}::text[])
              or left(e.notice->>'sessao', 10) = any(${dias}::text[])
              or (left(e.notice->>'cnpj', 8) = ${n.cnpj?.slice(0, 8) ?? null}
                  and jsonb_array_length(e.notice->'itens') = ${n.itens.length || -1}))
       order by e.bid_id`.execute(trx);
    // Certames só informados (lead digitado, portal de fornecedores): sem publicação para o SQL reduzir.
    const informados = await sql<{ id: string; informed: DadosDaLicitacao }>`
      select b.id, b.informed from bids b
       where b.merged_into is null and b.informed is not null
         and b.year between ${n.ano - 1} and ${n.ano + 1}
         and not exists (select 1 from radar_entries e where e.bid_id = b.id)`.execute(trx);
    return [
      ...r.rows.filter((x) => pareceRepetida(n, x.notice)).map((x) => x.bid_id),
      ...informados.rows.filter((x) => pareceRepetida(n, comoAviso(x.informed))).map((x) => x.id),
    ];
  }

  /** O lead nasceu antes de a segunda publicação chegar: quem cuida dele é avisado. */
  private async avisarRepetida(
    trx: Tx,
    org: string,
    entry: string,
    bidId: string,
    parecidas: string[],
  ) {
    if (!parecidas.length) return;
    const r = await sql<{ lead_id: string }>`select lead_id from bid_leads
       where lot_id is null and bid_id = any(${[bidId, ...parecidas]}::uuid[])`.execute(trx);
    for (const { lead_id } of r.rows)
      await this.notifyLead(
        trx,
        org,
        lead_id,
        entry,
        "Pode ser repetida",
        "Chegou outra publicação que parece a mesma compra. Compare e junte, se for.",
      );
  }

  /**
   * Resolve como "diferente", sem autor (decisão do sistema, na trilha), a dúvida entre certames
   * que só têm publicações do PNCP e em que TODOS os pares são comprovadamente distintos.
   */
  private async liberarDiferentes(trx: Tx, bidId: string, n: Aviso) {
    const duvidas = await sql<{ id: string; outro: string }>`select id,
        case when bid_id = ${bidId} then other_bid_id else bid_id end as outro from bid_doubts
       where state = 'pendente' and ${bidId}::uuid in (bid_id, other_bid_id)`.execute(trx);
    if (!duvidas.rows.length) return;
    const publicacoes = async (certame: string) => {
      const r = await sql<{ source: string; ref: string; notice: Aviso | null }>`
        select o.source, o.external_ref as ref, e.notice from bid_origins o
          left join radar_entries e on e.organization_id = o.organization_id
           and e.control = o.external_ref
         where o.bid_id = ${certame}`.execute(trx);
      const lidas = r.rows.map((p) => (p.ref === n.referencia ? n : p.notice));
      return r.rows.every((p) => p.source === "pncp") && lidas.every(Boolean)
        ? (lidas as Aviso[])
        : null;
    };
    const meus = await publicacoes(bidId);
    if (!meus) return;
    for (const d of duvidas.rows) {
      const dele = await publicacoes(d.outro);
      if (!dele?.every((b) => meus.every((a) => certamesDiferentes(a, b)))) continue;
      await sql`update bid_doubts set state = 'diferente', decided_at = now()
        where id = ${d.id}`.execute(trx);
    }
  }

  private async temDuvida(trx: Tx, bidId: string) {
    const r = await sql`select 1 from bid_doubts where state = 'pendente'
      and ${bidId}::uuid in (bid_id, other_bid_id) limit 1`.execute(trx);
    return r.rows.length > 0;
  }

  private async doubtWithLead(trx: Tx, bidId: string) {
    const r = await sql`select 1 from bid_doubts d
        join bids o on o.id = case when d.bid_id = ${bidId} then d.other_bid_id else d.bid_id end
        join bid_leads l on l.bid_id = o.id
       where d.state <> 'diferente' and ${bidId}::uuid in (d.bid_id, d.other_bid_id)
         and o.merged_into is null limit 1`.execute(trx);
    return r.rows.length > 0;
  }

  /** O destinatário é quem cuida hoje do lead ou da oportunidade aberta. */
  private async notifyLead(
    trx: Tx,
    org: string,
    lead: string,
    entry: string,
    title: string,
    mudou = "",
  ) {
    const target = (
      await sql<{ owner: string | null; opportunity: string | null }>`
        select case when l.converted_opportunity_id is null then l.owner_user_id else o.owner_user_id end as owner,
               o.id as opportunity
          from leads l left join opportunities o on o.id = l.converted_opportunity_id
           and o.organization_id = l.organization_id and o.status = 'aberta' and o.deleted_at is null
         where l.id = ${lead} and l.archived_at is null and l.anonymized_at is null`.execute(trx)
    ).rows[0];
    if (!target) return;
    const body = mudou || "Confira o objeto, os itens, a situação e os prazos.";
    // Destinatário revalidado na hora; o teto diário vale para cada um que receber.
    for (const destino of await destinatariosDoAviso(trx, target.owner)) {
      const aviso = {
        title,
        body,
        route: target.opportunity
          ? "/app/opportunities/" + target.opportunity
          : "/app/leads/" + lead,
        sourceTable: "radar_entries",
        sourceId: entry,
      };
      if (title === NOVO_LEAD) {
        const hoje = await sql<{ novos: string; resumo: boolean }>`select
            count(*) filter (where title = ${NOVO_LEAD}) as novos,
            coalesce(bool_or(title = ${MAIS_LEADS}), false) as resumo
            from notifications where user_id = ${destino} and kind = 'licitacao'
             and created_at > now() - interval '24 hours'`.execute(trx);
        if (Number(hoje.rows[0]!.novos) >= AVISOS_DE_LEAD_POR_DIA) {
          if (hoje.rows[0]!.resumo) continue;
          aviso.title = MAIS_LEADS;
          aviso.body = "Os demais leads de hoje não geram aviso um a um: abra a lista de leads.";
          aviso.route = "/app/leads";
        }
      }
      await inserirAviso(trx, org, destino, aviso);
    }
  }
}

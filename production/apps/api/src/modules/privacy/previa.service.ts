import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  nomesDoTitular,
  RETENTION_DATA_TYPES,
  separarContatos,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { alcanceNoTexto, type AlcanceNoTexto } from "./erasure-avisos.js";
import { idsDaTroca, recusaPorVolume } from "./erasure-texto.js";

export interface ItemDaPrevia {
  item: string;
  /** `null` = não se conta antes (texto livre espalhado, trilha). */
  quantidade: number | null;
  motivo?: string;
}

export interface PreviaDoEsquecimento {
  titular: string;
  contato: string;
  elimina: ItemDaPrevia[];
  anonimiza: ItemDaPrevia[];
  guarda: ItemDaPrevia[];
  /** Onde o nome ou o contato pode continuar aparecendo depois. */
  podeFicar: string[];
  /** Volume acima do teto: a execução vai recusar. `null` = pode executar. */
  recusa: string | null;
}

export interface PreviaDoExpurgo {
  tipos: Array<{ tipo: string; rotulo: string; prazoDias: number; quantidade: number }>;
  total: number;
}

/** A prévia só responde a quem pergunta: é o único lugar onde os trechos com o nome aparecem. */
const avisosDaPrevia = (a: AlcanceNoTexto) =>
  a.formas.length > 0
    ? [...a.podeFicar, `Nessas dúvidas o nome aparece como: ${a.formas.join("; ")}.`]
    : a.podeFicar;

/** O que cada ação sem volta vai fazer, contado ANTES de a pessoa confirmar. Só leitura. */
@Injectable()
export class PreviaService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Mesmo corte da varredura (`infra/temporal/src/privacy/retention-sweep.ts`): `created_at`. */
  async expurgo(tenantContext: TenantContext, agora = Date.now()): Promise<PreviaDoExpurgo> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const politicas = await trx
        .selectFrom("data_retention_policies")
        .select(["data_type", "retention_days"])
        .where("enabled", "=", true)
        .execute();
      const tipos: PreviaDoExpurgo["tipos"] = [];
      for (const definicao of RETENTION_DATA_TYPES) {
        const politica = politicas.find((p) => p.data_type === definicao.key);
        if (!politica) continue;
        const corte = new Date(agora - politica.retention_days * 86_400_000).toISOString();
        const r = await sql<{ n: string }>`
          select count(*)::text as n from ${sql.table(definicao.key)}
           where created_at < ${corte}::timestamptz`.execute(trx);
        tipos.push({
          tipo: definicao.key,
          rotulo: definicao.label,
          prazoDias: politica.retention_days,
          quantidade: Number(r.rows[0]?.n ?? 0),
        });
      }
      return { tipos, total: tipos.reduce((soma, t) => soma + t.quantidade, 0) };
    });
  }

  /** Quantos registros passariam a sair se o prazo deste tipo fosse `dias`. Só leitura. */
  async prazo(tenantContext: TenantContext, tipo: string, dias: number, agora = Date.now()) {
    const definicao = RETENTION_DATA_TYPES.find((d) => d.key === tipo);
    if (!definicao) throw new NotFoundException("tipo de dado desconhecido");
    if (!Number.isInteger(dias) || dias < 1 || dias > 36_500) {
      throw new BadRequestException("o prazo precisa ser um número inteiro de dias");
    }
    const antesDe = new Date(agora - dias * 86_400_000).toISOString();
    return withTenant(this.db, tenantContext, async (trx) => {
      const r = await sql<{ n: string }>`
        select count(*)::text as n from ${sql.table(definicao.key)}
         where created_at < ${antesDe}::timestamptz`.execute(trx);
      return { quantidade: Number(r.rows[0]?.n ?? 0), antesDe };
    });
  }

  async esquecimento(
    tenantContext: TenantContext,
    pedidoId: string,
  ): Promise<PreviaDoEsquecimento> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const pedido = await trx
        .selectFrom("data_subject_requests")
        .select(["subject_type", "subject_id", "kind", "status"])
        .where("id", "=", pedidoId)
        .executeTakeFirst();
      if (!pedido?.subject_id) throw new NotFoundException("pedido não encontrado");
      if (pedido.kind !== "esquecimento" || pedido.status !== "pendente") {
        throw new BadRequestException("este pedido não tem esquecimento a executar");
      }
      return pedido.subject_type === "pessoa"
        ? this.pessoa(trx, tenantContext.organizationId, pedido.subject_id)
        : this.lead(trx, tenantContext.organizationId, pedido.subject_id);
    });
  }

  private async contar(
    trx: Transaction<Database>,
    tabela: "company_people" | "opportunity_stakeholders" | "activities",
    pessoaId: string,
  ): Promise<number> {
    const r = await sql<{ n: string }>`
      select count(*)::text as n from ${sql.table(tabela)} where person_id = ${pessoaId}`.execute(
      trx,
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  private async camposDeTexto(
    trx: Transaction<Database>,
    entidade: "person" | "lead",
    id: string,
  ): Promise<number> {
    const linhas = await trx
      .selectFrom("custom_field_values")
      .select("id")
      .where("entity_type", "=", entidade)
      .where("entity_id", "=", id)
      .where("value_text", "is not", null)
      .execute();
    return linhas.length;
  }

  private citacoes({ trocas }: AlcanceNoTexto): ItemDaPrevia[] {
    if (trocas.length === 0)
      return [{ item: "Citações do nome, e-mail ou telefone em textos", quantidade: 0 }];
    return trocas.map((t) => ({ item: `Citações em ${t.lugar}`, quantidade: t.vezes }));
  }

  private guardaComum(): ItemDaPrevia[] {
    return [
      {
        item: "Trilha de auditoria",
        quantidade: null,
        motivo:
          "Não se apaga. O cadastro do titular fica oculto nela; o texto citado em outros registros pode ficar até o prazo de retenção.",
      },
      {
        item: "Este pedido, sem o nome da pessoa",
        quantidade: 1,
        motivo: "Prova de que o direito do titular foi atendido (LGPD).",
      },
      {
        item: "Gravações e documentos de reuniões e negócios",
        quantidade: null,
        motivo: "São registros da empresa e saem pelo prazo de retenção de cada tipo.",
      },
    ];
  }

  private async pessoa(
    trx: Transaction<Database>,
    organizationId: string,
    id: string,
  ): Promise<PreviaDoEsquecimento> {
    const p = await trx
      .selectFrom("people")
      .select(["name", "emails", "phones", "anonymized_at"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!p) throw new NotFoundException("pessoa não encontrada");
    const emails = p.emails ?? [];
    const telefones = p.phones ?? [];
    // A mesma regra da execução: contato compartilhado não leva conversa junto.
    const so = await separarContatos(trx, organizationId, {
      id,
      nome: p.name,
      emails,
      telefones,
    });
    const conversas = await trx
      .selectFrom("communications")
      .select("id")
      .where((eb) => {
        const ou = [eb("person_id", "=", id)];
        if (so.emails.length > 0) ou.push(eb("contact_email", "in", so.emails));
        if (so.telefones.length > 0) ou.push(eb("contact_phone", "in", so.telefones));
        return eb.or(ou);
      })
      .execute();
    const alcance = await alcanceNoTexto(trx, organizationId, {
      id,
      nome: p.name,
      emails,
      telefones,
      conversas: conversas.map((c) => c.id),
    });
    const nomes = await nomesDoTitular(trx, organizationId, {
      id,
      nome: p.name,
      emails,
      telefones,
    });
    return {
      // Já anonimizada = repetição para concluir a ocultação: não há troca nem teto.
      recusa: p.anonymized_at
        ? null
        : await recusaPorVolume(trx, organizationId, idsDaTroca(nomes)),
      podeFicar: avisosDaPrevia(alcance),
      titular: p.name,
      contato: [...emails, ...telefones].join(" · "),
      elimina: [{ item: "Conversas e mensagens com a pessoa", quantidade: conversas.length }],
      anonimiza: [
        { item: "Nome no cadastro", quantidade: 1 },
        { item: "E-mails", quantidade: emails.length },
        { item: "Telefones", quantidade: telefones.length },
        {
          item: "Nascimento, foto, rede profissional, observações e dados do assistente",
          quantidade: null,
        },
        {
          item: "Cargo e departamento (cadastro e vínculos com empresas)",
          quantidade: 1 + (await this.contar(trx, "company_people", id)),
        },
        {
          item: "Campos personalizados de texto",
          quantidade: await this.camposDeTexto(trx, "person", id),
        },
        ...this.citacoes(alcance),
      ],
      guarda: [
        {
          item: "Negócios em que a pessoa participou",
          quantidade: await this.contar(trx, "opportunity_stakeholders", id),
          motivo:
            "Histórico comercial da empresa: valores e etapas ficam, sem identificar ninguém.",
        },
        {
          item: "Atividades registradas",
          quantidade: await this.contar(trx, "activities", id),
          motivo: "Histórico do atendimento, sem o nome.",
        },
        ...this.guardaComum(),
      ],
    };
  }

  private async lead(
    trx: Transaction<Database>,
    organizationId: string,
    id: string,
  ): Promise<PreviaDoEsquecimento> {
    const l = await trx
      .selectFrom("leads")
      .select(["contact_name", "channel_handle", "anonymized_at"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!l) throw new NotFoundException("lead não encontrado");
    const so = await separarContatos(trx, organizationId, {
      id,
      nome: l.contact_name,
      emails: l.channel_handle.includes("@") ? [l.channel_handle] : [],
      telefones: l.channel_handle.includes("@") ? [] : [l.channel_handle],
    });
    const exclusivo = so.emails[0] ?? so.telefones[0] ?? "";
    // Vazio não é contato (a mesma regra da execução).
    const conversas = exclusivo
      ? await trx
          .selectFrom("communications")
          .select("id")
          .where((eb) =>
            eb.or([eb("contact_email", "=", exclusivo), eb("contact_phone", "=", exclusivo)]),
          )
          .execute()
      : [];
    const email = l.channel_handle.includes("@");
    const alcance = await alcanceNoTexto(trx, organizationId, {
      id,
      nome: l.contact_name,
      emails: email ? [l.channel_handle] : [],
      telefones: email ? [] : [l.channel_handle],
      conversas: conversas.map((c) => c.id),
    });
    const nomes = await nomesDoTitular(trx, organizationId, {
      id,
      nome: l.contact_name,
      emails: email ? [l.channel_handle] : [],
      telefones: email ? [] : [l.channel_handle],
    });
    return {
      recusa: l.anonymized_at
        ? null
        : await recusaPorVolume(trx, organizationId, idsDaTroca(nomes)),
      podeFicar: avisosDaPrevia(alcance),
      titular: l.contact_name ?? l.channel_handle,
      contato: l.channel_handle,
      elimina: [{ item: "Conversas e mensagens com o contato", quantidade: conversas.length }],
      anonimiza: [
        { item: "Nome e contato do lead", quantidade: 1 },
        { item: "Mensagem de origem", quantidade: null },
        {
          item: "Campos personalizados de texto",
          quantidade: await this.camposDeTexto(trx, "lead", id),
        },
        ...this.citacoes(alcance),
      ],
      guarda: [
        {
          item: "O lead, com origem, situação e datas",
          quantidade: 1,
          motivo: "Histórico comercial da empresa, sem identificar ninguém.",
        },
        ...this.guardaComum(),
      ],
    };
  }
}

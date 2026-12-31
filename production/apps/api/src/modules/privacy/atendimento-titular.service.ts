import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  avisosDasConversas,
  buildSubjectPatterns,
  contarMensagensDeNegocioQueCitam,
  countNamesakes,
  lerTexto,
  pedeConfirmacaoDePerda,
  ressalvaAoTitular,
  versoesSemChave,
  conversasDoTitular,
  findSubjectMentions,
  separarContatos,
  withTenant,
  type Database,
  type MotivoDeEncerramento,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { inserirEvento, type DetalheDoEvento } from "../audit/audit-event.service.js";
import { chaveAusente } from "./chave-ausente.js";
import { secoesLegiveis } from "./legivel.js";
import type { EntregarPedidoDto } from "./dto/confirmacao.dto.js";

export interface SecaoDoTitular {
  titulo: string;
  registros: Array<Array<{ campo: string; valor: string }>>;
}

export interface ArquivoDoTitular {
  nome: string;
  tipo: string;
  conteudo: string;
  sha256: string;
  secoes: SecaoDoTitular[];
  /** Para quem atende, fora do arquivo: o que ficou de fora e por quê. */
  avisos: string[];
}

type Linha = Record<string, unknown>;

const evento = (action: string, entityId: string, detalhes?: DetalheDoEvento) => ({
  action,
  entityTable: "data_subject_requests",
  entityId,
  ...(detalhes ? { detalhes } : {}),
});

/** Como o esquecimento chama os lugares das tabelas do parecer (Cobertura comum). */
const LUGARES_COM_REVISAO = new Set([
  "Revisões de documento",
  "Caixa de fornecedores",
  "Mensagens da equipe",
  "Radar (aviso publicado)",
  "Radar (edital na fila)",
  "Reuniões (título, participantes, transcrição e resumo)",
]);

/** Só o dado comercial do evento do portal: nunca a caixa, o remetente ou a mensagem. */
const EVENTO = {
  created_at: "Recebido em",
  processo: "Processo",
  titulo: "Objeto",
  state: "Situação",
  decided_at: "Decidido em",
};

function texto(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  if (valor instanceof Date) return valor.toISOString();
  if (Array.isArray(valor)) return valor.map(texto).join(", ");
  if (typeof valor === "boolean") return valor ? "Sim" : "Não";
  return String(valor);
}

/** Uma linha do banco vira pares "rótulo: valor", na ordem dos rótulos e sem os vazios. */
function registro(linha: Linha, rotulos: Record<string, string>) {
  return Object.entries(rotulos)
    .map(([chave, campo]) => ({ campo, valor: texto(linha[chave]) }))
    .filter((par) => par.valor !== "");
}

function secao(titulo: string, linhas: Linha[], rotulos: Record<string, string>): SecaoDoTitular {
  return { titulo, registros: linhas.map((l) => registro(l, rotulos)).filter((r) => r.length > 0) };
}

interface ResultadoDoAtendimento {
  preparado?: { ilegiveis?: number; semAbrir?: Record<string, number> };
  entrega?: { em: string; forma: string; resposta?: string };
}

const lerResultado = (valor: unknown) =>
  (typeof valor === "string" ? JSON.parse(valor) : valor) as ResultadoDoAtendimento | null;

const mesmasContagens = (a: Record<string, number>, b: Record<string, number>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([lugar, n]) => b[lugar] === n);

function secaoDoQueNaoAbriu(semAbrir: Record<string, number>): SecaoDoTitular {
  return {
    titulo: "O que não foi possível abrir",
    registros: Object.entries(semAbrir).map(([lugar, quantidade]) => [
      { campo: "Onde", valor: lugar },
      { campo: "Quantos registros", valor: String(quantidade) },
      {
        campo: "O que significa",
        valor: "Estão guardados, mas não puderam ser abertos, e o conteúdo não consta aqui.",
      },
    ]),
  };
}

function escapar(valor: string): string {
  return valor
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A foto sai como imagem; todo o resto, como texto. */
function valorNaPagina(valor: string): string {
  return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(valor)
    ? `<img alt="Foto" style="max-width:320px" src="${valor}">`
    : escapar(valor);
}

function ficha(registro: SecaoDoTitular["registros"][number]): string {
  const linhas = registro.map(
    (p) => "<dt>" + escapar(p.campo) + "</dt><dd>" + valorNaPagina(p.valor) + "</dd>",
  );
  return "<dl>" + linhas.join("") + "</dl>";
}

export function paginaDoTitular(titulo: string, secoes: SecaoDoTitular[]): string {
  const corpo = secoes
    .map((s) => {
      const registros = s.registros.length
        ? s.registros.map(ficha).join("")
        : "<p>Nada registrado.</p>";
      return `<h2>${escapar(s.titulo)}</h2>${registros}`;
    })
    .join("");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapar(titulo)}</title><style>body{font-family:sans-serif;max-width:56rem;margin:2rem auto;padding:0 1rem}dt{font-weight:bold}dd{margin:0 0 .4rem;white-space:pre-wrap}dl{border-bottom:1px solid #ccc}</style></head><body><h1>${escapar(titulo)}</h1>${corpo}</body></html>`;
}

/**
 * Pedido de acesso ou portabilidade (LGPD, art. 18, II e V) até o fim: preparar o arquivo,
 * conferir, entregar e registrar a resposta. Acesso sai em página legível; portabilidade, em JSON.
 */
@Injectable()
export class AtendimentoTitularService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Registros ilegíveis do arquivo em preparo, id -> lugar (chave: os avisos daquele preparo). */
  private readonly ilegiveisPorAviso = new WeakMap<string[], Map<string, string>>();

  /** Por id: a mesma mensagem vista por dois caminhos conta uma vez (vale o último lugar). */
  private marcarIlegiveis(avisos: string[], ids: string[], lugar: string): void {
    const mapa = this.ilegiveisPorAviso.get(avisos) ?? new Map<string, string>();
    for (const id of ids) mapa.set(id, lugar);
    this.ilegiveisPorAviso.set(avisos, mapa);
  }

  private semAbrirPorLugar(avisos: string[]): Record<string, number> {
    const total: Record<string, number> = {};
    for (const lugar of this.ilegiveisPorAviso.get(avisos)?.values() ?? []) {
      total[lugar] = (total[lugar] ?? 0) + 1;
    }
    return total;
  }

  /** O que o arquivo do titular vai reunir, e o que dele não abriu. */
  private async reunir(
    trx: Transaction<Database>,
    organizationId: string,
    pedido: { subject_type: string; subject_id: string },
  ) {
    const avisos: string[] = [];
    const montar = {
      pessoa: () => this.pessoa(trx, organizationId, pedido.subject_id, avisos),
      lead: () => this.lead(trx, organizationId, pedido.subject_id, avisos),
      usuario: () => this.usuario(trx, organizationId, pedido.subject_id, avisos),
    }[pedido.subject_type as "pessoa" | "lead" | "usuario"];
    const gravadas = await montar();
    return { gravadas, avisos, semAbrir: this.semAbrirPorLugar(avisos) };
  }

  private async pedidoAberto(trx: Transaction<Database>, id: string) {
    const pedido = await trx
      .selectFrom("data_subject_requests")
      .select(["id", "kind", "subject_type", "subject_id", "status", "result"])
      .where("id", "=", id)
      // Preparar, entregar e encerrar o mesmo pedido um de cada vez.
      .forUpdate()
      .executeTakeFirst();
    if (!pedido?.subject_id) throw new NotFoundException("pedido não encontrado");
    if (pedido.kind === "esquecimento") {
      throw new BadRequestException("pedido de esquecimento não gera arquivo");
    }
    if (pedido.status !== "pendente") {
      throw new BadRequestException("pedido já foi concluído ou rejeitado");
    }
    return { ...pedido, subject_id: pedido.subject_id };
  }

  async preparar(
    tenantContext: TenantContext,
    pedidoId: string,
    agora = new Date(),
  ): Promise<ArquivoDoTitular> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const pedido = await this.pedidoAberto(trx, pedidoId);
      const { gravadas, avisos, semAbrir } = await this.reunir(
        trx,
        tenantContext.organizationId,
        pedido,
      );
      const ilegiveis = Object.values(semAbrir).reduce((a, b) => a + b, 0);
      // O titular lê no próprio arquivo o que não foi possível abrir.
      if (ilegiveis > 0) gravadas.push(secaoDoQueNaoAbriu(semAbrir));
      const portabilidade = pedido.kind === "portabilidade";
      const secoes = portabilidade ? gravadas : secoesLegiveis(gravadas);
      const titulo = portabilidade ? "Portabilidade dos seus dados" : "Seus dados pessoais";
      const conteudo = portabilidade
        ? JSON.stringify({ formato: "cmcrm-titular", versao: 1, geradoEm: agora, secoes }, null, 2)
        : paginaDoTitular(titulo, secoes);
      const sha256 = createHash("sha256").update(conteudo).digest("hex");
      const nome = `${portabilidade ? "portabilidade" : "acesso"}-${agora.toISOString().slice(0, 10)}-${pedidoId.slice(0, 8)}.${portabilidade ? "json" : "html"}`;
      await trx
        .updateTable("data_subject_requests")
        .set({
          result: JSON.stringify({
            preparado: {
              em: agora.toISOString(),
              arquivo: nome,
              sha256,
              ilegiveis,
              semAbrir,
            },
          }),
        })
        .where("id", "=", pedidoId)
        .execute();
      await inserirEvento(trx, tenantContext, evento("privacy.subject_export", pedidoId));
      return {
        nome,
        tipo: portabilidade ? "application/json" : "text/html",
        conteudo,
        sha256,
        secoes,
        avisos,
      };
    });
  }

  async entregar(tenantContext: TenantContext, pedidoId: string, dto: EntregarPedidoDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const pedido = await this.pedidoAberto(trx, pedidoId);
      const anterior = (
        typeof pedido.result === "string" ? JSON.parse(pedido.result) : pedido.result
      ) as { preparado?: { ilegiveis?: number } } | null;
      if (!anterior?.preparado) {
        throw new BadRequestException("prepare e confira o arquivo antes de registrar a entrega");
      }
      const agora = new Date().toISOString();
      const entregue = await trx
        .updateTable("data_subject_requests")
        .set({
          // Com registro ilegível a entrega fica registrada, mas o pedido segue aberto.
          ...(anterior.preparado.ilegiveis
            ? {}
            : {
                status: "concluido" as const,
                executed_at: agora,
                executed_by_user_id: tenantContext.actorUserId ?? null,
              }),
          result: JSON.stringify({
            preparado: anterior.preparado,
            entrega: { em: agora, forma: dto.forma, resposta: dto.resposta.trim() },
          }),
        })
        .where("id", "=", pedidoId)
        .returning(["id", "status", "executed_at as executedAt"])
        .executeTakeFirstOrThrow();
      await inserirEvento(
        trx,
        tenantContext,
        evento("privacy.subject_delivered", pedidoId, { forma: dto.forma }),
      );
      return entregue;
    });
  }

  /**
   * Fecha o pedido que só não conclui porque há registro que não abre (chave perdida). Pede a
   * entrega já registrada do arquivo que diz ao titular o que ficou sem abrir, e confere na hora
   * se continua sem abrir a mesma quantidade. Sem volta.
   */
  async encerrarSemAbrir(
    tenantContext: TenantContext,
    pedidoId: string,
    input: { motivo: MotivoDeEncerramento; confirmaPerdaDaChave?: boolean },
  ) {
    const { motivo, confirmaPerdaDaChave } = input;
    return withTenant(this.db, tenantContext, async (trx) => {
      const pedido = await this.pedidoAberto(trx, pedidoId);
      const anterior = lerResultado(pedido.result);
      const avisado = anterior?.preparado?.semAbrir;
      if (!anterior?.entrega || !avisado || !anterior.preparado?.ilegiveis) {
        throw new ConflictException(
          "Só se encerra depois de entregar o arquivo que diz ao titular o que não abriu. Prepare o arquivo e registre a entrega.",
        );
      }
      const { semAbrir } = await this.reunir(trx, tenantContext.organizationId, pedido);
      if (!mesmasContagens(avisado, semAbrir)) {
        throw new ConflictException(
          "O que não abre mudou desde a entrega. Prepare o arquivo e entregue de novo.",
        );
      }
      const semChave = await versoesSemChave(trx, tenantContext.organizationId);
      const perda = pedeConfirmacaoDePerda(semChave, motivo);
      if (perda && !confirmaPerdaDaChave) throw chaveAusente();
      const agora = new Date().toISOString();
      const fechado = await trx
        .updateTable("data_subject_requests")
        .set({
          status: "concluido",
          executed_at: agora,
          executed_by_user_id: tenantContext.actorUserId ?? null,
          result: JSON.stringify({
            preparado: anterior.preparado,
            entrega: anterior.entrega,
            encerramento: { em: agora, motivo, semAbrir },
          }),
        })
        .where("id", "=", pedidoId)
        .returning(["id", "status", "executed_at as executedAt"])
        .executeTakeFirstOrThrow();
      await inserirEvento(
        trx,
        tenantContext,
        evento("privacy.access_closed_unopened", pedidoId, {
          motivo,
          registros: Object.values(semAbrir).reduce((a, b) => a + b, 0),
          perdaConfirmada: perda,
        }),
      );
      return {
        ...fechado,
        ressalva: ressalvaAoTitular({
          pedido: pedido.kind as "acesso" | "portabilidade",
          em: agora,
          motivo,
          lugares: semAbrir,
        }),
      };
    });
  }

  /** A mesma regra do esquecimento: nunca entrega conversa achada por contato que não é só dele. */
  private async conversas(
    trx: Transaction<Database>,
    organizationId: string,
    titular: { id: string; nome: string | null; emails: string[]; telefones: string[] },
    avisos: string[],
  ): Promise<SecaoDoTitular> {
    const so = await separarContatos(trx, organizationId, titular);
    const ids = await conversasDoTitular(trx, organizationId, titular.id, so);
    avisos.push(
      ...(await avisosDasConversas(
        trx,
        organizationId,
        { id: titular.id, conversas: ids },
        so,
        "exportar",
      )),
    );
    if (ids.length === 0) return { titulo: "Mensagens trocadas", registros: [] };
    const linhas = await trx
      .selectFrom("communications")
      .innerJoin(
        "communication_messages",
        "communication_messages.communication_id",
        "communications.id",
      )
      .select([
        "communications.subject as assunto",
        "communication_messages.direction",
        "communication_messages.created_at",
        "communication_messages.from_address",
        "communication_messages.body",
      ])
      .where("communications.id", "in", ids)
      .orderBy("communication_messages.created_at")
      .execute();
    return secao("Mensagens trocadas", linhas, {
      created_at: "Quando",
      assunto: "Assunto",
      direction: "Sentido",
      from_address: "De",
      body: "Texto",
    });
  }

  /** Menção em conversa de negócio não entra no arquivo: só o aviso para revisão restrita. */
  private async avisarMencoes(
    trx: Transaction<Database>,
    organizationId: string,
    ids: { nomes: Array<string | null>; emails: string[]; telefones: string[] },
    avisos: string[],
  ): Promise<void> {
    await this.avisarNasTabelas(
      trx,
      organizationId,
      { names: ids.nomes, emails: ids.emails, phones: ids.telefones },
      avisos,
    );
    const n = await contarMensagensDeNegocioQueCitam(trx, organizationId, {
      names: ids.nomes.filter((v): v is string => Boolean(v)),
      emails: ids.emails,
      phones: ids.telefones,
    });
    if (n.citam > 0) {
      avisos.push(
        `${n.citam} mensagem(ns) de conversas de negócio citam o titular e não entraram no arquivo: revise antes de entregar.`,
      );
    }
    if (n.semAbrir.length > 0) {
      this.marcarIlegiveis(avisos, n.semAbrir, "Mensagens de negócios que podem citar você");
      avisos.push(
        `${n.semAbrir.length} mensagem(ns) de conversas de negócio não puderam ser abertas e não foram conferidas. O pedido não se conclui enquanto houver registro ilegível.`,
      );
    }
  }

  /**
   * Reuniões em que o nome completo do titular consta entre os participantes: só data, título e
   * situação (ata e transcrição são de várias pessoas). Com homônimo cadastrado, não entra: avisa.
   */
  private async reunioesComONome(
    trx: Transaction<Database>,
    organizationId: string,
    titular: { id: string; nome: string | null; contatos: string[] },
    avisos: string[],
  ): Promise<SecaoDoTitular> {
    const nome = titular.nome;
    const titulo = "Reuniões em que você consta como participante";
    const alvo = nome?.trim().toLowerCase();
    if (!alvo) return { titulo, registros: [] };
    const linhas = await trx
      .selectFrom("meetings")
      .select(["scheduled_at", "title", "situation"])
      .where(
        sql<boolean>`exists (select 1 from unnest(attendee_names) a where lower(btrim(a)) = ${alvo})`,
      )
      .orderBy("scheduled_at")
      .execute();
    if (linhas.length === 0) return { titulo, registros: [] };
    const outros = await countNamesakes(trx, organizationId, {
      id: titular.id,
      name: nome,
      contacts: titular.contatos,
    });
    if (outros > 0) {
      avisos.push(
        `${linhas.length} reunião(ões) citam um participante com o mesmo nome de mais de um cadastro e não entraram: revise antes de entregar.`,
      );
      return { titulo, registros: [] };
    }
    return secao(titulo, linhas, {
      scheduled_at: "Quando",
      title: "Título",
      situation: "Situação",
    });
  }

  /**
   * Tarefas e compromissos em que o titular consta: pelo vínculo, pelo e-mail ou pelo nome completo
   * no título e na descrição. Só título, data e situação. Com homônimo, o nome não basta: avisa.
   */
  private async tarefasEAgenda(
    trx: Transaction<Database>,
    organizationId: string,
    t: {
      id: string;
      nome: string | null;
      emails: string[];
      contatos: string[];
      personId?: string;
      avisos: string[];
    },
  ): Promise<SecaoDoTitular[]> {
    const homonimo =
      (await countNamesakes(trx, organizationId, {
        id: t.id,
        name: t.nome,
        contacts: t.contatos,
      })) > 0;
    // E-mail inteiro e nome por palavras inteiras; nome de uma palavra só não entra.
    const padroes = buildSubjectPatterns({
      emails: t.emails,
      names: homonimo ? [] : [t.nome],
    });
    if (homonimo)
      t.avisos.push(
        "Há mais de um cadastro com o mesmo nome: tarefas e compromissos que só citam o nome não entraram. Revise antes de entregar.",
      );
    const cita = (coluna: string) =>
      padroes.length
        ? sql<boolean>`(${sql.join(
            padroes.map((p) => sql`coalesce(${sql.ref(coluna)}, '') ~* ${p}`),
            sql` or `,
          )})`
        : sql<boolean>`false`;
    const tarefas = await sql<Linha>`
      select title, due_at, status from tasks
       where ${t.personId ? sql`person_id = ${t.personId}` : sql`false`}
          or ${cita("title")} or ${cita("description")}
       order by created_at`.execute(trx);
    const agenda = await sql<Linha>`
      select title, starts_at, status from calendar_events
       where ${cita("title")} or ${cita("description")}
       order by starts_at`.execute(trx);
    return [
      secao("Tarefas em que você consta", tarefas.rows, {
        title: "Título",
        due_at: "Prazo",
        status: "Situação",
      }),
      secao("Compromissos da agenda em que você consta", agenda.rows, {
        title: "Título",
        starts_at: "Quando",
        status: "Situação",
      }),
    ];
  }

  private async tarefasEAgendaDoUsuario(
    trx: Transaction<Database>,
    id: string,
  ): Promise<SecaoDoTitular[]> {
    const tarefas = await sql<Linha>`
      select title, due_at, status, (assignee_user_id = ${id}) as responsavel from tasks
       where assignee_user_id = ${id} or created_by_user_id = ${id} order by created_at`.execute(
      trx,
    );
    const agenda = await sql<Linha>`
      select title, starts_at, ends_at, status, (owner_user_id = ${id}) as organizador
        from calendar_events
       where owner_user_id = ${id} or ${id}::uuid = any(attendee_user_ids)
       order by starts_at`.execute(trx);
    return [
      secao("Tarefas suas ou que você criou", tarefas.rows, {
        title: "Título",
        due_at: "Prazo",
        status: "Situação",
        responsavel: "Sob sua responsabilidade",
      }),
      secao("Sua agenda", agenda.rows, {
        title: "Título",
        starts_at: "Início",
        ends_at: "Fim",
        status: "Situação",
        organizador: "Organizado por você",
      }),
    ];
  }

  /** O funcionário: o cadastro e o que ele mesmo escreveu, sem as mensagens dos outros. */
  private async usuario(
    trx: Transaction<Database>,
    organizationId: string,
    id: string,
    avisos: string[],
  ): Promise<SecaoDoTitular[]> {
    const u = await trx
      .selectFrom("users")
      .select(["name", "email", "phone", "job_title", "status", "created_at"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!u) throw new NotFoundException("usuário não encontrado");
    const mensagens = await trx
      .selectFrom("opportunity_messages as m")
      .innerJoin("opportunities as o", "o.id", "m.opportunity_id")
      .select(["m.id", "m.created_at", "o.name as negocio", "m.body", "m.cifra_chave"])
      .where("m.sender_user_id", "=", id)
      .orderBy("m.created_at")
      .execute();
    const perguntas = await trx
      .selectFrom("copilot_messages as m")
      .innerJoin("copilot_conversations as c", "c.id", "m.conversation_id")
      .select(["m.created_at", "m.content"])
      .where("c.user_id", "=", id)
      .where("m.role", "=", "user")
      .orderBy("m.created_at")
      .execute();
    const atividades = await trx
      .selectFrom("activities")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("created_by_user_id", "=", id)
      .executeTakeFirstOrThrow();
    if (Number(atividades.n) > 0) {
      avisos.push(
        `${atividades.n} atividade(s) registradas por este usuário tratam de clientes e não entraram: revise antes de entregar.`,
      );
    }
    await this.avisarMencoes(
      trx,
      organizationId,
      { nomes: [u.name], emails: [u.email], telefones: u.phone ? [u.phone] : [] },
      avisos,
    );
    // R11-06: só o que o próprio usuário escreveu; a fala dos colegas não entra no arquivo dele.
    await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
    const daEquipe = await trx
      .selectFrom("team_letters")
      .select(["id", "sent_at", "envelope", "cifra_chave"])
      .where("sender", "=", id)
      .orderBy("seq")
      .execute();
    await sql`select set_config('app.privacy_operation', '', true)`.execute(trx);
    // Só o que o próprio usuário registrou; transcrição e resumo trazem a fala de terceiros.
    const reunioes = await trx
      .selectFrom("meetings")
      .select(["scheduled_at", "title", "situation", "outcome", "notes_text"])
      .where("created_by_user_id", "=", id)
      .orderBy("scheduled_at")
      .execute();
    const doRadar = await this.registrosDoUsuario(trx, id);
    const semAbrir: string[] = [];
    const lugares = new Map<string, string>();
    const abrir = (...args: Parameters<typeof lerTexto>) => {
      const lido = lerTexto(...args);
      if (lido.ilegivel) {
        semAbrir.push(args[2]);
        lugares.set(
          args[2],
          args[1] === "team_letters.envelope"
            ? "Mensagens que você escreveu para a equipe"
            : "Mensagens que você escreveu nos negócios",
        );
      }
      return lido.texto;
    };
    const doNegocio = mensagens.map((m) => ({
      ...m,
      body: abrir(organizationId, "opportunity_messages.body", m.id, m.body, m.cifra_chave),
    }));
    const paraEquipe = daEquipe.map((m) => ({
      sent_at: m.sent_at,
      body: abrir(organizationId, "team_letters.envelope", m.id, m.envelope, m.cifra_chave),
    }));
    if (semAbrir.length > 0) {
      avisos.push(
        `${semAbrir.length} mensagem(ns) suas não puderam ser abertas e estão marcadas no arquivo. O pedido não se conclui enquanto houver registro ilegível.`,
      );
      for (const [linha, lugar] of lugares) this.marcarIlegiveis(avisos, [linha], lugar);
    }
    const acessos = await sql<Linha>`
      select created_at, last_used_at, ip, user_agent from user_sessions
       where user_id = ${id} order by created_at`.execute(trx);
    const analises = await sql<Linha>`
      select n.created_at, n.content from ai_analysis_turns n
        join ai_analysis_threads t on t.id = n.thread_id
       where t.created_by_user_id = ${id} and n.role = 'user' order by n.created_at`.execute(trx);
    const agendadas = await sql<Linha>`
      select created_at, name, prompt from ai_analysis_schedules
       where created_by_user_id = ${id} order by created_at`.execute(trx);
    return [
      secao("Cadastro", [u as unknown as Linha], {
        name: "Nome",
        email: "E-mail",
        phone: "Telefone",
        job_title: "Cargo",
        status: "Situação",
        created_at: "Cadastrado em",
      }),
      secao("Mensagens que você escreveu nos negócios", doNegocio, {
        created_at: "Quando",
        negocio: "Negócio",
        body: "Texto",
      }),
      secao("Mensagens que você escreveu para a equipe", paraEquipe, {
        sent_at: "Quando",
        body: "Texto",
      }),
      secao("Perguntas que você fez ao copiloto", perguntas, {
        created_at: "Quando",
        content: "Texto",
      }),
      secao("Acessos à sua conta", acessos.rows, {
        created_at: "Início",
        last_used_at: "Último uso",
        ip: "Endereço IP",
        user_agent: "Navegador",
      }),
      secao("Análises de IA que você pediu", analises.rows, {
        created_at: "Quando",
        content: "Texto",
      }),
      secao("Análises de IA que você agendou", agendadas.rows, {
        created_at: "Quando",
        name: "Nome",
        prompt: "Pedido",
      }),
      secao("Reuniões que você registrou", reunioes, {
        scheduled_at: "Quando",
        title: "Título",
        situation: "Situação",
        outcome: "Resultado",
        notes_text: "Ata",
      }),
      ...(await this.tarefasEAgendaDoUsuario(trx, id)),
      ...doRadar,
    ];
  }

  /**
   * R5-03: o que as tabelas de documentos, Radar e fornecedores guardam em nome do usuário. Marcas
   * técnicas, chaves, domínios e endereço da caixa não saem.
   */
  private async registrosDoUsuario(
    trx: Transaction<Database>,
    id: string,
  ): Promise<SecaoDoTitular[]> {
    await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
    const revisoes = await sql<Linha>`
      select d.file_name, r.saved_at, r.edits::text as edits from document_reviews r
        join documents d on d.id = r.document_id where r.author_id = ${id} order by r.saved_at`.execute(
      trx,
    );
    await sql`select set_config('app.privacy_operation', '', true)`.execute(trx);
    const importados = await sql<Linha>`
      select d.file_name, p.created_at from radar_pdf_imports p
        join documents d on d.id = p.document_id where p.actor_id = ${id} order by p.created_at`.execute(
      trx,
    );
    const editais = await sql<Linha>`
      select b.title, e.changed_at, e.decision, e.decided_at,
             (e.owner_id = ${id}) as responsavel from radar_entries e
        join bids b on b.id = e.bid_id
       where e.owner_id = ${id} or e.decided_by = ${id} order by e.changed_at`.execute(trx);
    const configurou = await sql<Linha>`
      select 'Perfil do Radar' as o_que, updated_at from radar_profiles where updated_by = ${id}
      union all
      select 'Caixa de fornecedores', updated_at from supplier_inbox where updated_by = ${id}`.execute(
      trx,
    );
    const eventos = await sql<Linha>`
      select created_at, proposal->>'process' as processo, proposal->>'title' as titulo,
             state, decided_at from supplier_events
       where ${id} in (owner_id, assigned_by, decided_by) order by created_at`.execute(trx);
    return [
      secao("Revisões de documento que você salvou", revisoes.rows, {
        file_name: "Arquivo",
        saved_at: "Quando",
        edits: "O que você revisou",
      }),
      secao("Editais que você importou em PDF", importados.rows, {
        file_name: "Arquivo",
        created_at: "Quando",
      }),
      secao("Editais do Radar sob sua responsabilidade ou decisão", editais.rows, {
        title: "Objeto",
        responsavel: "Sob sua responsabilidade",
        changed_at: "Atualizado em",
        decision: "Decisão",
        decided_at: "Decidido em",
      }),
      secao("Configurações que você alterou", configurou.rows, {
        o_que: "O quê",
        updated_at: "Quando",
      }),
      secao("Eventos de portal de fornecedores com você", eventos.rows, EVENTO),
    ];
  }

  /** Menção nas tabelas do parecer: não entra no arquivo, pede revisão restrita. */
  private async avisarNasTabelas(
    trx: Transaction<Database>,
    organizationId: string,
    ids: { names: Array<string | null>; emails: string[]; phones: string[] },
    avisos: string[],
  ): Promise<void> {
    await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
    const m = await findSubjectMentions(trx, organizationId, ids);
    await sql`select set_config('app.privacy_operation', '', true)`.execute(trx);
    const citado = new Map<string, number>();
    for (const x of [...m.trocas, ...m.soAviso, ...m.duvidas, ...m.contatos])
      if (LUGARES_COM_REVISAO.has(x.lugar))
        citado.set(x.lugar, (citado.get(x.lugar) ?? 0) + x.vezes);
    for (const [lugar, vezes] of citado)
      avisos.push(`${lugar}: ${vezes} citação(ões) do titular. Revise antes de entregar.`);
  }

  private async campos(
    trx: Transaction<Database>,
    entidade: "person" | "lead",
    id: string,
  ): Promise<SecaoDoTitular> {
    const linhas = await trx
      .selectFrom("custom_field_values as v")
      .innerJoin("custom_field_definitions as d", "d.id", "v.field_definition_id")
      .select(["d.label", "v.value_text", "v.value_number", "v.value_date", "v.value_boolean"])
      .where("v.entity_type", "=", entidade)
      .where("v.entity_id", "=", id)
      .execute();
    return {
      titulo: "Outras informações do cadastro",
      registros: linhas
        .map((l) => ({
          campo: l.label,
          valor: texto(l.value_text ?? l.value_number ?? l.value_date ?? l.value_boolean),
        }))
        .filter((p) => p.valor !== "")
        .map((p) => [p]),
    };
  }

  private async pessoa(
    trx: Transaction<Database>,
    organizationId: string,
    id: string,
    avisos: string[],
  ): Promise<SecaoDoTitular[]> {
    const p = await trx.selectFrom("people").selectAll().where("id", "=", id).executeTakeFirst();
    if (!p) throw new NotFoundException("pessoa não encontrada");
    if (p.anonymized_at) throw new BadRequestException("os dados desta pessoa já foram eliminados");
    const empresas = await trx
      .selectFrom("company_people as cp")
      .innerJoin("companies as c", "c.id", "cp.company_id")
      .select(["c.name", "cp.title", "cp.department", "cp.is_current"])
      .where("cp.person_id", "=", id)
      .execute();
    const negocios = await trx
      .selectFrom("opportunity_stakeholders as s")
      .innerJoin("opportunities as o", "o.id", "s.opportunity_id")
      .select(["o.name", "s.role"])
      .where("s.person_id", "=", id)
      .execute();
    const atividades = await trx
      .selectFrom("activities")
      .select(["occurred_at", "kind", "subject", "notes"])
      .where("person_id", "=", id)
      .orderBy("occurred_at")
      .execute();
    await this.avisarMencoes(
      trx,
      organizationId,
      { nomes: [p.name], emails: p.emails ?? [], telefones: p.phones ?? [] },
      avisos,
    );
    return [
      secao("Cadastro", [p as unknown as Linha], {
        name: "Nome",
        emails: "E-mails",
        phones: "Telefones",
        title: "Cargo",
        department: "Departamento",
        birth_date: "Nascimento",
        linkedin_url: "Perfil profissional",
        photo_url: "Foto (endereço externo)",
        birth_day: "Dia do aniversário",
        birth_month: "Mês do aniversário",
        birthday_reminder: "Lembrete de aniversário",
        social_links: "Outras redes",
        language: "Idioma",
        timezone: "Fuso horário",
        preferred_channel: "Canal preferido",
        joined_company_at: "Entrada na empresa",
        influence: "Influência",
        decision_role: "Papel na decisão",
        decision_level: "Nível de decisão",
        stance: "Posição",
        relationship_strength: "Força do relacionamento",
        enrichment_source: "Origem de dados complementares",
        notes: "Observações",
      }),
      secao("Foto", await this.foto(trx, id), { imagem: "Imagem (JPEG)" }),
      secao("Empresas", empresas, {
        name: "Empresa",
        title: "Cargo",
        department: "Departamento",
        is_current: "Vínculo atual",
      }),
      secao("Negócios", negocios, { name: "Negócio", role: "Papel" }),
      await this.conversas(
        trx,
        organizationId,
        { id, nome: p.name, emails: p.emails ?? [], telefones: p.phones ?? [] },
        avisos,
      ),
      secao("Atividades", atividades, {
        occurred_at: "Quando",
        kind: "Tipo",
        subject: "Assunto",
        notes: "Anotações",
      }),
      await this.reunioesComONome(
        trx,
        organizationId,
        { id, nome: p.name, contatos: [...(p.emails ?? []), ...(p.phones ?? [])] },
        avisos,
      ),
      ...(await this.tarefasEAgenda(trx, organizationId, {
        id,
        nome: p.name,
        emails: p.emails ?? [],
        contatos: [...(p.emails ?? []), ...(p.phones ?? [])],
        personId: id,
        avisos,
      })),
      await this.campos(trx, "person", id),
    ];
  }

  /** A foto guardada vai junto, como endereço `data:` que o navegador abre. */
  private async foto(trx: Transaction<Database>, personId: string) {
    const foto = await trx
      .selectFrom("record_photos")
      .select("image")
      .where("person_id", "=", personId)
      .executeTakeFirst();
    return foto ? [{ imagem: `data:image/jpeg;base64,${foto.image}` }] : [];
  }

  private async lead(
    trx: Transaction<Database>,
    organizationId: string,
    id: string,
    avisos: string[],
  ): Promise<SecaoDoTitular[]> {
    const l = await trx.selectFrom("leads").selectAll().where("id", "=", id).executeTakeFirst();
    if (!l) throw new NotFoundException("lead não encontrado");
    if (l.anonymized_at)
      throw new BadRequestException("os dados deste contato já foram eliminados");
    const porEmail = l.channel_handle.includes("@");
    await this.avisarMencoes(
      trx,
      organizationId,
      {
        nomes: [l.contact_name],
        emails: porEmail ? [l.channel_handle] : [],
        telefones: porEmail ? [] : [l.channel_handle],
      },
      avisos,
    );
    return [
      secao("Cadastro", [l as unknown as Linha], {
        contact_name: "Nome",
        channel_handle: "Contato",
        origin: "Origem",
        message: "Mensagem enviada",
        created_at: "Recebido em",
      }),
      await this.conversas(
        trx,
        organizationId,
        {
          id,
          nome: l.contact_name,
          emails: l.channel_handle.includes("@") ? [l.channel_handle] : [],
          telefones: l.channel_handle.includes("@") ? [] : [l.channel_handle],
        },
        avisos,
      ),
      await this.reunioesComONome(
        trx,
        organizationId,
        { id, nome: l.contact_name, contatos: [l.channel_handle] },
        avisos,
      ),
      ...(await this.tarefasEAgenda(trx, organizationId, {
        id,
        nome: l.contact_name,
        emails: porEmail ? [l.channel_handle] : [],
        contatos: [l.channel_handle],
        avisos,
      })),
      await this.campos(trx, "lead", id),
      secao(
        "Eventos de portal de fornecedores deste contato",
        (
          await sql<Linha>`select created_at, proposal->>'process' as processo,
                   proposal->>'title' as titulo, state, decided_at
              from supplier_events where lead_id = ${id} order by created_at`.execute(trx)
        ).rows,
        EVENTO,
      ),
    ];
  }
}

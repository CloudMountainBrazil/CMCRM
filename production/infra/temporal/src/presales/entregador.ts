import { randomUUID } from "node:crypto";
import { enviosAbertos, withTenant, type Database, type EnvioAberto } from "db";
import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import { notificarApiDaMensagem } from "../opportunity-messaging/notify-api-of-message-event.js";
import {
  avisarResponsaveis,
  CMPCP_FORA_DO_AR,
  CMPCP_RESPONDEU_ERRO,
  haAvisoPendente,
} from "./aviso-cmpcp-fora.js";
import {
  ArquivoIlegivel,
  atualizarDemandaNoPresales,
  cancelarDemandaNoPresales,
  entregarDemanda,
  expurgarNoPresales,
  reconciliarDemanda,
  subirDocumento,
} from "./delivery.js";
import { entregarAvisoDeEsquecimento } from "./erasures.js";
import { entregarMensagem } from "./messages.js";
import { notificarApiDaMudancaDeEntrega } from "./notify-api-of-delivery-change.js";
import { Aguardar, PortaIndisponivelError, RecusaDefinitiva } from "./port-client.js";
import { sincronizarCatalogoDeVerticais } from "./vertical-catalog.js";

/**
 * LOTE18 — o ÚNICO entregador ao CMPCP. Lê a fila do banco e não depende do Temporal, do CMSaaS
 * nem do sinal de vida.
 *
 * - Por grupo, um de cada vez e em ordem; grupos e organizações não esperam uns pelos outros.
 * - A posse (`locked_until`) impede dois entregadores de levar o mesmo grupo.
 * - O resultado de uma tentativa é decidido no banco, num comando só (`decidir`): quem mandou de
 *   novo durante a tentativa não é desfeito por ela.
 * - Sem resposta ou erro temporário: espera crescente, com a mesma chave. Não há teto de
 *   tentativas, fora o arquivo ilegível (`TETO_DE_LEITURAS`).
 * - Recusa definitiva: para, guarda o motivo em português e aparece na tela.
 */
const POSSE = sql`interval '3 minutes'`;
const ESPERA_MAXIMA_S = 15 * 60;
const INTERVALO_MS = 3_000;
const CONFERENCIA_MS = 30 * 60_000;
const REPETIR_ROTINA_MS = 60_000;
const EM_PARALELO = 8;

/** Rotina que falhou numa organização: repete só ela, cada vez mais espaçado. */
export function esperaDaRotina(falhas: number): number {
  return Math.min(REPETIR_ROTINA_MS * 2 ** Math.max(0, falhas - 1), CONFERENCIA_MS);
}

/** A causa técnica de uma falha temporária, dita para quem vende. */
function causaEmPortugues(erro: unknown): string {
  if (erro instanceof Aguardar) return erro.message;
  if (!(erro instanceof PortaIndisponivelError)) {
    return "Não foi possível preparar o envio. Avise quem administra o sistema.";
  }
  if (erro.status) return `${CMPCP_RESPONDEU_ERRO} ${erro.status}.`;
  return CMPCP_FORA_DO_AR;
}

type Fim = "enviado" | "sem_efeito";
type Item = EnvioAberto & { organizationId: string };
type ItemEmPosse = Item & { posse: string };

/** Uma tentativa. Devolve o fim; lança `RecusaDefinitiva` (para) ou qualquer outro erro (espera). */
async function enviar(db: Kysely<Database>, item: ItemEmPosse): Promise<Fim> {
  const { organizationId } = item;
  const ref = item.refId!;
  switch (item.kind) {
    case "demanda": {
      const r = await entregarDemanda(db, { organizationId, demandId: ref });
      if (r.desfecho === "sem_efeito") return "sem_efeito";
      if (!r.ok) throw new RecusaDefinitiva(r.detalhe ?? "O CMPCP recusou a demanda.");
      // O retrato do outro lado é leitura: se falhar, o evento ou o "Atualizar" o trazem.
      await reconciliarDemanda(db, { organizationId, demandId: ref }).catch(() => undefined);
      return "enviado";
    }
    case "arquivo": {
      const r = await subirDocumento(db, {
        organizationId,
        demandDocumentId: ref,
        falhasDeLeitura: item.falhasDeLeitura,
        // Só falhas seguidas contam: leu, zera, mesmo que o envio falhe depois.
        aoLer: () =>
          withTenant(db, { organizationId }, async (trx) => {
            await trx
              .updateTable("presales_update_sends")
              .set({ falhas_de_leitura: 0 })
              .where("id", "=", item.id)
              .where("posse", "=", item.posse)
              .execute();
          }),
      });
      if (!r.ok) throw new RecusaDefinitiva(r.detalhe ?? "O CMPCP recusou o arquivo.");
      return "enviado";
    }
    case "atualizacao":
      return atualizarDemandaNoPresales(db, {
        organizationId,
        demandId: item.demandId!,
        idempotencyKey: item.chave,
        corpo: item.corpo,
      });
    case "cancelamento":
      return cancelarDemandaNoPresales(db, { organizationId, cancellationId: ref });
    case "mensagem":
    case "leitura": {
      const r = await entregarMensagem(db, { organizationId, messageId: ref });
      if (r === "falhou") {
        const linha = await withTenant(db, { organizationId }, (trx) =>
          trx
            .selectFrom("opportunity_messages")
            .select("delivery_error")
            .where("id", "=", ref)
            .executeTakeFirst(),
        );
        throw new RecusaDefinitiva(linha?.delivery_error ?? "O CMPCP recusou a mensagem.");
      }
      return r === "nada" ? "sem_efeito" : "enviado";
    }
    case "esquecimento": {
      const r = await entregarAvisoDeEsquecimento(db, { organizationId, userId: ref });
      return r === "nada" ? "sem_efeito" : "enviado";
    }
    case "expurgo":
      return expurgarNoPresales(db, organizationId, item.corpo);
    case "verticais": {
      const r = await sincronizarCatalogoDeVerticais(db, organizationId);
      if (r === "recusado") throw new RecusaDefinitiva("O CMPCP recusou a lista de verticais.");
      return r === "sincronizado" ? "enviado" : "sem_efeito";
    }
  }
}

function avisarTela(item: Item) {
  if (!item.opportunityId) return;
  if (item.kind === "mensagem") {
    notificarApiDaMensagem({
      organizationId: item.organizationId,
      opportunityId: item.opportunityId,
    });
  } else if (item.demandId) {
    notificarApiDaMudancaDeEntrega({
      organizationId: item.organizationId,
      opportunityId: item.opportunityId,
      demandId: item.demandId,
      reason: "failed",
    });
  }
}

/**
 * Posse do item: um por grupo, só o que está na hora. Devolve o item como está AGORA: o retrato
 * pode ter sido trocado entre a leitura da fila e a posse.
 */
async function tomar(db: Kysely<Database>, item: Item): Promise<ItemEmPosse | null> {
  return withTenant(db, { organizationId: item.organizationId }, async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext(${item.grupo}))`.execute(trx);
    const { rows } = await sql<Pick<ItemEmPosse, "chave" | "corpo" | "falhasDeLeitura" | "posse">>`
      update presales_update_sends s
         set locked_until = now() + ${POSSE}, posse = gen_random_uuid(), pedido_novo = false
       where s.id = ${item.id} and s.done_at is null and s.stopped_at is null
         and s.next_attempt_at <= now() and (s.locked_until is null or s.locked_until <= now())
         and not exists (select 1 from presales_update_sends o
           where o.organization_id = s.organization_id and o.id <> s.id and o.done_at is null
             and coalesce(o.grupo, 'demanda:' || o.demand_id) = ${item.grupo}
             and o.locked_until > now())
      returning s.idempotency_key as chave, s.body as corpo,
        s.falhas_de_leitura as "falhasDeLeitura", s.posse`.execute(trx);
    return rows[0] ? { ...item, ...rows[0] } : null;
  });
}

type Resultado =
  | { fim: Fim | "superado" }
  | { fim: "recusa"; motivo: string }
  | { fim: "falha"; motivo: string; leitura: boolean };

/** O registro que a tentativa pode ter marcado como falho, e que volta a esperar no pedido novo. */
const REGISTRO: Partial<Record<EnvioAberto["kind"], string>> = {
  mensagem: "opportunity_messages",
  demanda: "presales_demands",
  arquivo: "presales_demand_documents",
};

/**
 * Grava o resultado num comando só, olhando a posse e o pedido novo DO BANCO:
 * - entregue: conclui, mesmo com pedido novo ou posse vencida (não há segundo envio);
 * - pedido novo e não entregue: volta à fila zerado, para já, nunca parado;
 * - sem pedido novo: conclui, para (recusa) ou espera mais (falha).
 * Sem a posse, o resultado que não é entrega não vale: outro está com o item.
 */
async function decidir(db: Kysely<Database>, item: ItemEmPosse, r: Resultado): Promise<void> {
  const solto = sql`posse = null, locked_until = null, pedido_novo = false`;
  const novo = sql`pedido_novo`;
  const contarTentativa = sql`attempts = case when ${novo} then 0 else attempts + 1 end`;
  let mudanca;
  if (r.fim === "recusa") {
    mudanca = sql`${solto}, ${contarTentativa},
      next_attempt_at = case when ${novo} then now() else next_attempt_at end,
      stopped_at = case when ${novo} then null else now() end,
      send_error = case when ${novo} then null else ${r.motivo}::text end,
      refused = case when ${novo} then kind <> 'atualizacao' else true end,
      falhas_de_leitura = 0`;
  } else if (r.fim === "falha") {
    // Espera de 5 s, dobrando, até 15 min.
    mudanca = sql`${solto}, ${contarTentativa},
      next_attempt_at = case when ${novo} then now() else now() + make_interval(
        secs => least(5 * power(2, least(attempts, 20)), ${ESPERA_MAXIMA_S})) end,
      send_error = case when ${novo} then null else ${r.motivo}::text end,
      falhas_de_leitura = case when ${novo} then 0
        else falhas_de_leitura + ${r.leitura ? 1 : 0}::integer end`;
  } else {
    // "Nada a fazer" foi visto ANTES do pedido novo: ele ainda precisa ser olhado.
    const reabre = r.fim === "sem_efeito" ? novo : sql`false`;
    mudanca = sql`${solto},
      attempts = case when ${reabre} then 0 else attempts end,
      falhas_de_leitura = case when ${reabre} then 0 else falhas_de_leitura end,
      next_attempt_at = case when ${reabre} then now() else next_attempt_at end,
      done_at = case when ${reabre} then null else now() end,
      outcome = case when ${reabre} then null else ${r.fim}::text end,
      sent_at = case when ${reabre} then sent_at else now() end,
      send_error = null
      ${
        item.kind === "atualizacao"
          ? sql`, body = case when ${reabre} then body end,
              refused = case when ${reabre} then refused else false end`
          : sql``
      }`;
  }
  const tabela = REGISTRO[item.kind];
  await withTenant(db, { organizationId: item.organizationId }, async (trx) => {
    // Mesma ordem de trava de quem clica (registro, depois fila): sem impasse.
    if (tabela) {
      await sql`select 1 from ${sql.table(tabela)} where id = ${item.refId} for update`.execute(
        trx,
      );
    }
    await sql`with d as (
        update presales_update_sends set ${mudanca}
         where id = ${item.id} and done_at is null
           ${r.fim === "enviado" ? sql`` : sql`and posse = ${item.posse}`}
        returning (done_at is null and attempts = 0) as reaberto
      )
      ${reporRegistro(item)}`.execute(trx);
  });
}

/** Na mesma gravação: o item que reabriu leva o registro dele de volta a "esperando". */
function reporRegistro(item: Item): RawBuilder<unknown> {
  const tabela = REGISTRO[item.kind];
  if (!tabela) return sql`select 1 from d`;
  const [reposto, marcado] =
    item.kind === "arquivo"
      ? [sql`upload_status = 'pendente', upload_error = null`, sql`t.upload_status = 'falhou'`]
      : [
          sql`delivery_status = 'pendente', delivery_error = null`,
          sql`t.delivery_status in ('falhou', 'entregando')`,
        ];
  return sql`update ${sql.table(tabela)} t set ${reposto} from d
    where d.reaberto and t.id = ${item.refId} and ${marcado}`;
}

/** Saiu um retrato mais novo: o antigo que parou não pode mais ser reenviado por cima dele. */
async function aposentarAnteriores(db: Kysely<Database>, item: Item) {
  if (item.kind !== "atualizacao" && item.kind !== "verticais") return;
  await withTenant(db, { organizationId: item.organizationId }, (trx) =>
    sql`update presales_update_sends set done_at = now(), outcome = 'superado', locked_until = null,
               body = case when kind = 'atualizacao' then null else body end
         where done_at is null and kind = ${item.kind} and stopped_at is not null
           and coalesce(grupo, 'demanda:' || demand_id) = ${item.grupo}
           and ordem < (select ordem from presales_update_sends where id = ${item.id})`.execute(
      trx,
    ),
  );
}

/** Há retrato mais novo do mesmo tipo esperando: este é velho e não sai. */
async function superado(db: Kysely<Database>, item: Item): Promise<boolean> {
  if (item.kind !== "atualizacao" && item.kind !== "verticais") return false;
  const abertos = await withTenant(db, { organizationId: item.organizationId }, enviosAbertos);
  const meus = abertos.filter((e) => e.grupo === item.grupo && e.kind === item.kind);
  return meus.findIndex((e) => e.id === item.id) < meus.length - 1;
}

async function tentativa(db: Kysely<Database>, item: ItemEmPosse): Promise<Resultado> {
  try {
    if (await superado(db, item)) return { fim: "superado" };
    return { fim: await enviar(db, item) };
  } catch (erro) {
    if (erro instanceof RecusaDefinitiva) return { fim: "recusa", motivo: erro.message };
    if (!(erro instanceof PortaIndisponivelError)) {
      console.error(
        `envio ${item.id} (${item.kind}) falhou: ${erro instanceof Error ? erro.name : "erro"}`,
      );
    }
    return {
      fim: "falha",
      motivo: causaEmPortugues(erro),
      leitura: erro instanceof ArquivoIlegivel,
    };
  }
}

/** Tomou o item e não conseguiu gravar o resultado: só se desfaz quando o item sair. */
class SemGravar extends Error {}

/** `false`: outro tinha o item, e esta volta não fez nada. */
async function processar(
  db: Kysely<Database>,
  visto: Item,
  posseFuncionou: () => void,
): Promise<boolean> {
  const item = await tomar(db, visto);
  posseFuncionou();
  if (!item) return false;
  const r = await tentativa(db, item);
  await decidir(db, item, r).catch((erro) => {
    throw new SemGravar(nomeDoErro(erro));
  });
  if (r.fim === "enviado" || r.fim === "sem_efeito") await aposentarAnteriores(db, item);
  if (r.fim === "recusa" || r.fim === "falha") avisarTela(item);
  return true;
}

type Rotina = "envios" | "verticais" | "retencao";

const ROTINAS: Record<Rotina, string> = {
  envios: "envios ao CMPCP",
  verticais: "lista de verticais",
  retencao: "retenção da fila",
};

/** Este processo, no testemunho do aviso. */
const WORKER = randomUUID();
/** Quem falha nos envios renova a cada volta (3 s); parou de renovar, o testemunho vence. */
const VALIDADE_DOS_ENVIOS_S = 120;

/** O que este processo já registrou no log. A situação de verdade é a do banco. */
const avisados = new Set<string>();

/** Grupos cuja posse ou gravação falhou neste processo, por organização. */
const presos = new Map<string, Map<string, unknown>>();

/**
 * Diz ao banco o que ESTE worker viu. O aviso nasce e sai pela regra do banco
 * (`cmcrm_falha_de_envio`): um worker sem problema não apaga o que outro ainda está vendo.
 */
async function anotar(
  db: Kysely<Database>,
  organizationId: string,
  rotina: Rotina,
  erro: unknown,
  avisar: (erro: string) => void,
  validadeS = VALIDADE_DOS_ENVIOS_S,
): Promise<void> {
  const chave = `${organizationId}:${rotina}`;
  const falhou = erro !== undefined;
  if (!falhou) avisados.delete(chave);
  else if (!avisados.has(chave)) {
    avisados.add(chave);
    avisar(`${ROTINAS[rotina]}, organização ${organizationId}: ${nomeDoErro(erro)}`);
  }
  try {
    await withTenant(db, { organizationId }, (trx) =>
      sql`select cmcrm_falha_de_envio(${organizationId}, ${rotina}, ${WORKER},
        ${falhou ? validadeS : null}::integer)`.execute(trx),
    );
  } catch {
    // A próxima volta grava.
  }
}

/** Uma tentativa que não deixa a falha de uma organização subir para as outras. */
async function tentar(
  db: Kysely<Database>,
  item: Item,
  avisar: (erro: string) => void,
): Promise<boolean> {
  const grupos = presos.get(item.organizationId) ?? new Map<string, unknown>();
  presos.set(item.organizationId, grupos);
  try {
    // A posse voltou a funcionar (com este worker ou com o item em outro): a falha dela acabou,
    // antes mesmo de o envio terminar. Já o que não foi gravado só se prova gravando.
    const feito = await processar(db, item, () => {
      if (!(grupos.get(item.grupo) instanceof SemGravar)) grupos.delete(item.grupo);
    });
    if (feito) grupos.delete(item.grupo);
    return feito;
  } catch (erro) {
    grupos.set(item.grupo, erro);
    await anotar(db, item.organizationId, "envios", erro, avisar);
    return false;
  }
}

/** O que está na vez e na hora, de todas as organizações. */
async function naVez(db: Kysely<Database>, avisar: (erro: string) => void): Promise<Item[]> {
  const itens: Item[] = [];
  for (const { id: organizationId } of await organizacoesAgendadas(db)) {
    try {
      const { abertos, avisoPendente } = await withTenant(db, { organizationId }, async (trx) => {
        const lidos = await enviosAbertos(trx);
        return { abertos: lidos, avisoPendente: await haAvisoPendente(trx, lidos) };
      });
      const agora = Date.now();
      const daVez = abertos.filter(
        (e) => e.daVez && !e.parado && e.proximaTentativa.getTime() <= agora + 1_000,
      );
      itens.push(...daVez.map((e) => ({ ...e, organizationId })));
      const grupos = presos.get(organizationId);
      // Enquanto o item que falhou aqui não sair (ou parar), o que este worker viu vale.
      for (const grupo of grupos?.keys() ?? []) {
        if (!abertos.some((e) => e.grupo === grupo && !e.parado)) grupos!.delete(grupo);
      }
      await anotar(db, organizationId, "envios", grupos?.values().next().value, avisar);
      // O aviso no sino não atrasa o envio: se falhar, a próxima volta o grava.
      if (avisoPendente) {
        await avisarResponsaveis(db, organizationId).catch((erro) =>
          avisar(`aviso ao responsável, organização ${organizationId}: ${nomeDoErro(erro)}`),
        );
      }
    } catch (erro) {
      await anotar(db, organizationId, "envios", erro, avisar);
    }
  }
  return itens;
}

/** Entrega tudo o que pode sair agora e espera terminar. */
export async function entregarPendentes(
  db: Kysely<Database>,
  avisar: (erro: string) => void = console.error,
): Promise<void> {
  for (;;) {
    const itens = await naVez(db, avisar);
    const feitos = await Promise.all(itens.map((item) => tentar(db, item, avisar)));
    if (!feitos.some(Boolean)) return;
  }
}

/** A lista de verticais vai inteira de tempos em tempos (contrato §4): entra na mesma fila. */
export async function conferirListasDeVerticais(
  db: Kysely<Database>,
  avisar: (erro: string) => void = console.error,
  agenda?: Agenda,
  agora = Date.now(),
): Promise<void> {
  const fazer = (trx: Transaction<Database>, organizationId: string) =>
    sql`insert into presales_update_sends (organization_id, kind, ref_id, grupo,
            idempotency_key, sent_at, refused)
          select s.organization_id, 'verticais', s.organization_id, 'verticais',
                 'verticais:' || gen_random_uuid(), now(), true
            from vertical_catalog_state s
           where s.organization_id = ${organizationId} and s.version > 0
             and not exists (select 1 from presales_update_sends f
               where f.kind = 'verticais' and f.done_at is null)
             and (s.synced_version is distinct from s.version or not s.peer_supports
               or not exists (select 1 from presales_update_sends f
                 where f.kind = 'verticais' and f.done_at > now() - interval '24 hours'))`.execute(
      trx,
    );
  return porOrganizacao(db, "verticais", avisar, fazer, agenda, agora);
}

/**
 * Retenção da fila: o concluído há mais de 90 dias sai. O que não foi entregue fica, e o banco
 * impede o contrário (política da 0304). Do envio parado há mais de 90 dias sai só o retrato
 * guardado (LOTE25): a linha, a hora e o motivo da parada ficam. A trilha não é tocada.
 */
export async function apagarEnviosAntigos(
  db: Kysely<Database>,
  avisar: (erro: string) => void = console.error,
  agenda?: Agenda,
  agora = Date.now(),
): Promise<void> {
  const fazer = async (trx: Transaction<Database>) => {
    await sql`delete from presales_update_sends
      where done_at < now() - interval '90 days'`.execute(trx);
    const vencidos = await sql<{ id: string }>`select id from presales_update_sends
      where done_at is null and kind = 'atualizacao' and body is not null
        and stopped_at < now() - interval '90 days'`.execute(trx);
    // Só abre escrita quando há retrato vencido. Reaberto no meio do caminho não é mais "parado".
    for (const { id } of vencidos.rows) {
      await sql`update presales_update_sends set body = null
        where id = ${id} and done_at is null
          and stopped_at < now() - interval '90 days'`.execute(trx);
    }
  };
  return porOrganizacao(db, "retencao", avisar, fazer, agenda, agora);
}

/** Quando cada (organização, rotina) roda de novo. Sem agenda, roda em todas já. */
export type Agenda = Map<string, { em: number; falhas: number }>;

/** Rotina por organização: a falha de uma fica anotada e não muda o ritmo das outras. */
async function porOrganizacao(
  db: Kysely<Database>,
  rotina: Rotina,
  avisar: (erro: string) => void,
  fazer: (trx: Transaction<Database>, organizationId: string) => Promise<unknown>,
  agenda: Agenda | undefined,
  agora: number,
): Promise<void> {
  for (const { id: organizationId } of await organizacoesAgendadas(db)) {
    const chave = `${organizationId}:${rotina}`;
    const marcada = agenda?.get(chave);
    if (marcada && marcada.em > agora) continue;
    let falha: unknown;
    try {
      await withTenant(db, { organizationId }, (trx) => fazer(trx, organizationId));
    } catch (erro) {
      falha = erro ?? new Error("erro");
    }
    const falhas = falha === undefined ? 0 : (marcada?.falhas ?? 0) + 1;
    const espera = falhas ? esperaDaRotina(falhas) : CONFERENCIA_MS;
    agenda?.set(chave, { em: agora + espera, falhas });
    // O testemunho vale até este worker tentar de novo, com folga.
    const validade = espera / 1000 + VALIDADE_DOS_ENVIOS_S;
    await anotar(db, organizationId, rotina, falha, avisar, validade);
  }
}

const nomeDoErro = (erro: unknown) => (erro instanceof Error ? erro.message : "erro");

/** O laço do worker. Um grupo preso ocupa só a própria vaga. */
export function iniciarEntregador(
  db: Kysely<Database>,
  avisar: (erro: string) => void,
): () => void {
  const emVoo = new Set<string>();
  let parar = false;
  const agenda: Agenda = new Map();
  const volta = async () => {
    await conferirListasDeVerticais(db, avisar, agenda);
    await apagarEnviosAntigos(db, avisar, agenda);
    for (const item of await naVez(db, avisar)) {
      const vaga = `${item.organizationId}:${item.grupo}`;
      if (emVoo.has(vaga) || emVoo.size >= EM_PARALELO) continue;
      emVoo.add(vaga);
      void tentar(db, item, avisar)
        .catch((erro) => avisar(nomeDoErro(erro)))
        .finally(() => emVoo.delete(vaga));
    }
  };
  const girar = () => {
    if (parar) return;
    void volta()
      .catch((erro) => avisar(nomeDoErro(erro)))
      .finally(() => setTimeout(girar, INTERVALO_MS).unref());
  };
  girar();
  return () => {
    parar = true;
  };
}

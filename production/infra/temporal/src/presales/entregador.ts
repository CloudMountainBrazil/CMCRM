import { enviosAbertos, withTenant, type Database, type EnvioAberto } from "db";
import { sql, type Kysely, type Transaction } from "kysely";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import { notificarApiDaMensagem } from "../opportunity-messaging/notify-api-of-message-event.js";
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
 * - Sem resposta ou erro temporário: espera crescente, com a mesma chave. Não há teto de
 *   tentativas, fora o arquivo ilegível (`TETO_DE_LEITURAS`).
 * - Recusa definitiva: para, guarda o motivo em português e aparece na tela.
 */
const POSSE = sql`interval '3 minutes'`;
const ESPERA_MAXIMA_MS = 15 * 60_000;
const INTERVALO_MS = 3_000;
const CONFERENCIA_MS = 30 * 60_000;
const REPETIR_ROTINA_MS = 60_000;
const EM_PARALELO = 8;

export function esperaAposFalha(tentativas: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, tentativas - 1), ESPERA_MAXIMA_MS);
}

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
  if (erro.status) return `O CMPCP respondeu com erro ${erro.status}.`;
  return "O CMPCP está fora do ar ou sem rede.";
}

type Fim = "enviado" | "sem_efeito";
type Item = EnvioAberto & { organizationId: string };

/** Uma tentativa. Devolve o fim; lança `RecusaDefinitiva` (para) ou qualquer outro erro (espera). */
async function enviar(db: Kysely<Database>, item: Item): Promise<Fim> {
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
async function tomar(db: Kysely<Database>, item: Item): Promise<Item | null> {
  return withTenant(db, { organizationId: item.organizationId }, async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext(${item.grupo}))`.execute(trx);
    const { rows } = await sql<Pick<Item, "chave" | "corpo" | "tentativas" | "falhasDeLeitura">>`
      update presales_update_sends s set locked_until = now() + ${POSSE}
       where s.id = ${item.id} and s.done_at is null and s.stopped_at is null
         and s.next_attempt_at <= now() and (s.locked_until is null or s.locked_until <= now())
         and not exists (select 1 from presales_update_sends o
           where o.organization_id = s.organization_id and o.id <> s.id and o.done_at is null
             and coalesce(o.grupo, 'demanda:' || o.demand_id) = ${item.grupo}
             and o.locked_until > now())
      returning s.idempotency_key as chave, s.body as corpo, s.attempts as tentativas,
        s.falhas_de_leitura as "falhasDeLeitura"`.execute(trx);
    return rows[0] ? { ...item, ...rows[0] } : null;
  });
}

async function gravar(db: Kysely<Database>, item: Item, valores: Record<string, unknown>) {
  await withTenant(db, { organizationId: item.organizationId }, (trx) =>
    trx
      .updateTable("presales_update_sends")
      .set({ locked_until: null, ...valores } as never)
      .where("id", "=", item.id)
      .where("done_at", "is", null)
      .execute(),
  );
}

async function concluir(db: Kysely<Database>, item: Item, outcome: string) {
  const agora = new Date().toISOString();
  await gravar(db, item, {
    done_at: agora,
    outcome,
    sent_at: agora,
    send_error: null,
    ...(item.kind === "atualizacao" ? { body: null, refused: false } : {}),
  });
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

async function processar(db: Kysely<Database>, visto: Item): Promise<boolean> {
  const item = await tomar(db, visto);
  if (!item) return false;
  try {
    if (await superado(db, item)) await concluir(db, item, "superado");
    else {
      await concluir(db, item, await enviar(db, item));
      await aposentarAnteriores(db, item);
    }
  } catch (erro) {
    if (erro instanceof RecusaDefinitiva) {
      await gravar(db, item, {
        stopped_at: new Date().toISOString(),
        send_error: erro.message,
        attempts: sql`attempts + 1`,
        refused: true,
        // Quem mandar de novo recomeça a contagem.
        falhas_de_leitura: 0,
      });
    } else {
      if (!(erro instanceof PortaIndisponivelError)) {
        console.error(
          `envio ${item.id} (${item.kind}) falhou: ${erro instanceof Error ? erro.name : "erro"}`,
        );
      }
      await gravar(db, item, {
        send_error: causaEmPortugues(erro),
        // Somado no banco: um "Enviar de novo" durante a tentativa não é desfeito.
        attempts: sql`attempts + 1`,
        ...(erro instanceof ArquivoIlegivel
          ? { falhas_de_leitura: sql`falhas_de_leitura + 1` }
          : {}),
        next_attempt_at: new Date(Date.now() + esperaAposFalha(item.tentativas + 1)).toISOString(),
      });
    }
    avisarTela(item);
  }
  return true;
}

type Rotina = "envios" | "verticais" | "retencao";

const ROTINAS: Record<Rotina, string> = {
  envios: "envios ao CMPCP",
  verticais: "lista de verticais",
  retencao: "retenção da fila",
};

/** O que este processo já registrou no log. A situação de verdade é a do banco. */
const avisados = new Set<string>();

/** Grupos cuja posse ou gravação falhou, por organização. */
const presos = new Map<string, Map<string, unknown>>();

/**
 * Anota no banco se a rotina está falhando nesta organização, para o administrador dela ver na
 * tela. Grava sempre (sem linha nova nem apagada, a trilha não muda): com mais de um worker, o
 * que um deles lembra não vale.
 */
async function anotar(
  db: Kysely<Database>,
  organizationId: string,
  rotina: Rotina,
  erro: unknown,
  avisar: (erro: string) => void,
): Promise<void> {
  const chave = `${organizationId}:${rotina}`;
  const falhou = erro !== undefined;
  if (!falhou) avisados.delete(chave);
  else if (!avisados.has(chave)) {
    avisados.add(chave);
    avisar(`${ROTINAS[rotina]}, organização ${organizationId}: ${nomeDoErro(erro)}`);
  }
  try {
    await withTenant(db, { organizationId }, async (trx) => {
      if (falhou) {
        await trx
          .insertInto("presales_envio_falhas")
          .values({ organization_id: organizationId, rotina })
          .onConflict((oc) => oc.doNothing())
          .execute();
        return;
      }
      let apagar = trx.deleteFrom("presales_envio_falhas").where("rotina", "=", rotina);
      // Item aberto ainda em posse pode ser o que outro worker não conseguiu gravar.
      if (rotina === "envios") {
        apagar = apagar.where(
          sql<boolean>`not exists (select 1 from presales_update_sends s
            where s.done_at is null and s.stopped_at is null and s.locked_until is not null)`,
        );
      }
      await apagar.execute();
    });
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
    const feito = await processar(db, item);
    grupos.delete(item.grupo);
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
      const abertos = await withTenant(db, { organizationId }, enviosAbertos);
      const agora = Date.now();
      const daVez = abertos.filter(
        (e) => e.daVez && !e.parado && e.proximaTentativa.getTime() <= agora + 1_000,
      );
      itens.push(...daVez.map((e) => ({ ...e, organizationId })));
      const grupos = presos.get(organizationId);
      for (const grupo of grupos?.keys() ?? []) {
        if (!daVez.some((e) => e.grupo === grupo)) grupos!.delete(grupo);
      }
      await anotar(db, organizationId, "envios", grupos?.values().next().value, avisar);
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
 * impede o contrário (política da 0304). A trilha de auditoria não é tocada.
 */
export async function apagarEnviosAntigos(
  db: Kysely<Database>,
  avisar: (erro: string) => void = console.error,
  agenda?: Agenda,
  agora = Date.now(),
): Promise<void> {
  const fazer = (trx: Transaction<Database>) =>
    sql`delete from presales_update_sends where done_at < now() - interval '90 days'`.execute(trx);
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
    agenda?.set(chave, { em: agora + (falhas ? esperaDaRotina(falhas) : CONFERENCIA_MS), falhas });
    await anotar(db, organizationId, rotina, falha, avisar);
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

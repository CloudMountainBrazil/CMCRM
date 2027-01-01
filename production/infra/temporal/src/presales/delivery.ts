import { createHash } from "node:crypto";
import { redactData, redactText } from "integrations-security";
import { sql, type Kysely } from "kysely";
import {
  withTenant,
  resolvePairKey,
  registrarVerificacao,
  impressaoDaChaveDoPar,
  arquivoLiberado,
  type Database,
} from "db";
import { notificarApiDaMudancaDeEntrega } from "./notify-api-of-delivery-change.js";
import { readStoredObject } from "../storage/filesystem-storage.js";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import {
  atualizarDemanda,
  cancelarDemanda,
  criarDemanda,
  expurgar,
  lerDemanda,
  subirConteudo,
  verificarPar,
  PortaIndisponivelError,
} from "./port-client.js";

/**
 * F2 do doc 16 — a entrega da demanda ao PreSales, em segundo plano e com retentativa (D10).
 *
 * ## A regra que atravessa este arquivo
 *
 * **O que o vendedor vê é o estado real.** Nenhuma função aqui grava `entregue` sem ter recebido
 * 201 ou 200 do outro lado, e nenhuma marca `falhou` por uma queda de rede — essa vira exceção,
 * que é o que o retry do Temporal existe para tratar. As duas coisas erradas seriam simétricas:
 * dizer que entregou quando não entregou, e desistir de algo que ia dar certo na tentativa
 * seguinte.
 *
 * ## Por que o envelope não é remontado
 *
 * `demand.envelope` é o corpo congelado no ato do envio. A retentativa manda os mesmos bytes com a
 * mesma `Idempotency-Key`; remontar mudaria `sent_at` e o PreSales devolveria 409 — "mesma chave,
 * corpo diferente" —, recusando com razão a retentativa que a idempotência existe para permitir.
 */

export interface EntregaResultado {
  ok: boolean;
  status: number;
  /** `criada` (201) e `ja_existia` (200) são os dois desfechos de sucesso do contrato. */
  desfecho: "criada" | "ja_existia" | "recusada" | "sem_par";
  demandRef: string | null;
  detalhe: string | null;
}

async function chaveOuNada(db: Kysely<Database>): Promise<string | null> {
  return resolvePairKey(db);
}

/** Mensagem legível a partir do corpo de erro do contrato (`error`, `message`, `details`). */
function motivo(
  corpo: { error?: string; message?: string; details?: string[] } | null,
  bruto: string,
): string {
  if (!corpo) return bruto || "resposta sem corpo";
  const partes = [corpo.error, corpo.message].filter(Boolean);
  if (corpo.details?.length) partes.push(`campos: ${corpo.details.join(", ")}`);
  return partes.join(" — ") || bruto;
}

/**
 * Verifica o par contra a porta do PreSales e guarda o retrato.
 *
 * Chamada depois de cada heartbeat e no instante em que uma chave nova chega. É o que sustenta a
 * regra do §2.2 do plano — "use `/pair/verify` antes de exibir o botão pela primeira vez" — sem
 * pôr uma chamada de rede no caminho de cada carregamento de tela.
 */
export async function verificarParDoPresales(db: Kysely<Database>): Promise<{
  ok: boolean;
  status: number;
  queueEnabled: boolean | null;
  erro: string | null;
}> {
  const pairKey = await chaveOuNada(db);
  if (!pairKey)
    return {
      ok: false,
      status: 0,
      queueEnabled: null,
      erro: "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.",
    };

  try {
    const r = await verificarPar(pairKey);
    if (r.status !== 200 || !r.corpo?.installation_id) {
      const erro = redactText(`pair/verify respondeu ${r.status}: ${motivo(r.corpo, r.bruto)}`);
      await registrarVerificacao(db, { ok: false, erro });
      return { ok: false, status: r.status, queueEnabled: null, erro };
    }
    // `product` é conferido, e não presumido: um endereço trocado por engano para outro produto
    // responderia 200 a um GET qualquer, e a integração passaria a "funcionar" contra o servidor
    // errado até alguém abrir a tela.
    if (r.corpo.product !== "presales") {
      const erro = `o endereço configurado respondeu como produto "${r.corpo.product}", não "presales"`;
      await registrarVerificacao(db, { ok: false, erro });
      return { ok: false, status: r.status, queueEnabled: null, erro };
    }
    await registrarVerificacao(db, {
      ok: true,
      installationId: r.corpo.installation_id,
      customerId: r.corpo.customer_id,
      environment: r.corpo.environment,
      queueEnabled: r.corpo.queue_enabled === true,
      demandClearSupported: r.corpo.demand_clear_supported === true,
      demandMessagesSupported: (r.corpo.demand_messages_version ?? 0) >= 1,
    });
    return { ok: true, status: r.status, queueEnabled: r.corpo.queue_enabled === true, erro: null };
  } catch (erro) {
    const texto = erro instanceof PortaIndisponivelError ? erro.message : String(erro);
    await registrarVerificacao(db, { ok: false, erro: texto });
    return { ok: false, status: 0, queueEnabled: null, erro: texto };
  }
}

export async function entregarDemanda(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string },
): Promise<EntregaResultado> {
  const demanda = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select([
        "id",
        "demand_ref",
        "idempotency_key",
        "envelope",
        "delivery_status",
        "delivery_attempts",
        "opportunity_id",
        "discarded_at",
        "delivery_key_fingerprint",
      ])
      .where("id", "=", input.demandId)
      .executeTakeFirst(),
  );
  if (!demanda) {
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      demandRef: null,
      detalhe: "demanda não encontrada",
    };
  }
  // Já entregue: a retentativa do Temporal pode reexecutar a activity depois de um sucesso cujo
  // registro não completou. Sair aqui é mais barato — e mais honesto — do que bater de novo.
  if (demanda.delivery_status === "entregue") {
    return {
      ok: true,
      status: 200,
      desfecho: "ja_existia",
      demandRef: demanda.demand_ref,
      detalhe: "já entregue",
    };
  }

  // Descartada no esquecimento: não vai mais ao CMPCP.
  if (demanda.discarded_at) {
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      demandRef: demanda.demand_ref,
      detalhe: "demanda descartada",
    };
  }

  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    await marcarFalha(
      db,
      { ...input, opportunityId: demanda.opportunity_id },
      "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.",
    );
    return {
      ok: false,
      status: 0,
      desfecho: "sem_par",
      demandRef: demanda.demand_ref,
      detalhe: "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.",
    };
  }

  if (parMudou(demanda.delivery_key_fingerprint, pairKey)) {
    await marcarFalha(db, { ...input, opportunityId: demanda.opportunity_id }, PAR_MUDOU);
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      demandRef: demanda.demand_ref,
      detalhe: PAR_MUDOU,
    };
  }

  // R4-3-008: o envelope leva o texto dos arquivos marcados. Antes de sair, cada um tem de seguir
  // o mesmo, ligado à mesma oportunidade e liberado pelo antivírus.
  const alterados = await arquivosQueMudaram(
    db,
    input.organizationId,
    { demandId: input.demandId },
    demanda.opportunity_id,
  );
  if (alterados.length > 0) {
    const detalhe = `Não enviado: ${alterados.join("; ")} mudou, saiu da oportunidade ou não está liberado pelo antivírus. Descarte e envie de novo.`;
    await marcarFalha(db, { ...input, opportunityId: demanda.opportunity_id }, detalhe);
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      demandRef: demanda.demand_ref,
      detalhe,
    };
  }

  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demands")
      .set({ delivery_status: "entregando", delivery_attempts: demanda.delivery_attempts + 1 })
      .where("id", "=", input.demandId)
      .execute();
  });
  // F12 do doc 16: a aba PreSales escuta este canal em vez de fazer polling — ver
  // `notify-api-of-delivery-change.ts` para o porquê de ser HTTP e não uma emissão local.
  notificarApiDaMudancaDeEntrega({
    organizationId: input.organizationId,
    opportunityId: demanda.opportunity_id,
    demandId: input.demandId,
    reason: "delivering",
  });

  // O envelope guardado, byte a byte. `JSON.stringify` do que veio do jsonb reproduz o mesmo
  // objeto; o que não pode mudar entre tentativas é o CONTEÚDO, e ele está congelado na coluna.
  const envelopeJson =
    typeof demanda.envelope === "string" ? demanda.envelope : JSON.stringify(demanda.envelope);
  const r = await criarDemanda(pairKey, demanda.idempotency_key, envelopeJson);

  if (r.status === 201 || r.status === 200) {
    await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
      // A ENTREGA sempre se registra: ela é fato deste lado.
      await trx
        .updateTable("presales_demands")
        .set({
          delivery_status: "entregue",
          delivery_error: null,
          delivered_at: new Date().toISOString(),
        })
        .where("id", "=", input.demandId)
        .execute();

      /*
       * O RETRATO do outro lado, só quando ainda não houve nenhum.
       *
       * `remote_state_at is null` é a condição, e ela existe por uma corrida real: a resposta da
       * criação chega aqui DEPOIS de o outro lado já ter processado a demanda, e ele pode ter
       * empurrado um evento nesse meio-tempo — com a política automática (D16) ele empurra o
       * `assigned` no ato da chegada, antes mesmo de responder. Sem a condição, o retrato da
       * CRIAÇÃO sobrescreveria um estado mais novo, e a tela do vendedor voltaria para "na fila,
       * sem dono" segundos depois de a demanda ter sido assumida. Foi assim que o e2e desta fase
       * pegou o defeito.
       *
       * F5 (D19): `remote_due_at` entra aqui porque o prazo já vem na resposta da criação e antes
       * desta fase era descartado — sem ele, a tela ficaria sem prazo até o primeiro evento.
       */
      await trx
        .updateTable("presales_demands")
        .set({
          remote_status: r.corpo?.status ?? "queued",
          remote_state_at: new Date().toISOString(),
          remote_project_id: r.corpo?.presales_project_id ?? null,
          remote_assigned_to: r.corpo?.assigned_to ?? null,
          remote_assigned_at: r.corpo?.assigned_at ?? null,
          remote_due_at: r.corpo?.due_at ?? null,
        })
        .where("id", "=", input.demandId)
        .where("remote_state_at", "is", null)
        .execute();
    });
    notificarApiDaMudancaDeEntrega({
      organizationId: input.organizationId,
      opportunityId: demanda.opportunity_id,
      demandId: input.demandId,
      reason: "delivered",
    });
    return {
      ok: true,
      status: r.status,
      desfecho: r.status === 201 ? "criada" : "ja_existia",
      demandRef: demanda.demand_ref,
      detalhe: null,
    };
  }

  // 4xx: o outro lado respondeu, e respondeu não. Retentar não muda nada — uma ficha
  // incompleta continua incompleta, e uma chave revogada continua revogada.
  if (r.status >= 400) {
    const detalhe = redactText(`${r.status}: ${motivo(r.corpo, r.bruto)}`);
    await marcarFalha(db, { ...input, opportunityId: demanda.opportunity_id }, detalhe);
    return {
      ok: false,
      status: r.status,
      desfecho: "recusada",
      demandRef: demanda.demand_ref,
      detalhe,
    };
  }

  // 2xx fora do contrato: não é recibo. O temporário já virou exceção no `port-client`.
  throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status}: ${motivo(r.corpo, r.bruto)}`);
}

const PAR_MUDOU =
  "A chave do par com o CMPCP mudou depois da confirmação. Confira e reenvie, confirmando.";

/** Demanda anterior à 0186 não tem impressão: o reenvio confirmado grava a atual. */
function parMudou(confirmada: string | null, chave: string): boolean {
  return confirmada !== null && confirmada !== impressaoDaChaveDoPar(chave);
}

/**
 * Os arquivos da demanda (ou um só) que já não são os confirmados, ou que o antivírus não libera
 * agora. Lê o veredito gravado neste instante; o conteúdo é conferido pelo hash no upload.
 */
async function arquivosQueMudaram(
  db: Kysely<Database>,
  organizationId: string,
  filtro: { demandId: string } | { demandDocumentId: string },
  opportunityId: string,
): Promise<string[]> {
  const linhas = await withTenant(db, { organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demand_documents as d")
      .leftJoin("documents as doc", "doc.id", "d.document_id")
      .select([
        "d.filename",
        "d.sha256",
        "doc.checksum_sha256 as atual",
        "doc.opportunity_id as oportunidade",
        "doc.status",
        "doc.scan_verdict as veredito",
        "doc.archived_at as arquivado",
      ])
      .where((eb) =>
        "demandId" in filtro
          ? eb("d.demand_id", "=", filtro.demandId)
          : eb("d.id", "=", filtro.demandDocumentId),
      )
      .execute(),
  );
  return linhas
    .filter(
      (l) =>
        l.atual !== l.sha256 ||
        l.oportunidade !== opportunityId ||
        l.arquivado !== null ||
        l.status !== "processado" ||
        l.veredito !== "clean",
    )
    .map((l) => l.filename);
}

async function marcarFalha(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string; opportunityId?: string },
  detalhe: string,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demands")
      .set({ delivery_status: "falhou", delivery_error: detalhe })
      .where("id", "=", input.demandId)
      .execute();
  });
  if (input.opportunityId) {
    notificarApiDaMudancaDeEntrega({
      organizationId: input.organizationId,
      opportunityId: input.opportunityId,
      demandId: input.demandId,
      reason: "failed",
    });
  }
}

/** A causa técnica da última tentativa, dita para quem vende. */
function causaEmPortugues(causa: string): string {
  const status = /respondeu (\d{3})/.exec(causa)?.[1];
  if (status) return `o CMPCP respondeu com erro ${status}`;
  if (/falar com o CMPCP|fetch failed|timeout|timed out/i.test(causa))
    return "o CMPCP está fora do ar ou sem rede";
  return "o envio falhou antes de o CMPCP confirmar";
}

/**
 * Acabaram as tentativas do Temporal: a demanda deixa de dizer "Entregando" e ganha motivo e
 * Reenviar. Só mexe em quem ainda não foi entregue.
 */
export async function marcarEntregaEsgotada(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string; causa: string },
): Promise<void> {
  const linha = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .updateTable("presales_demands")
      .set({
        delivery_status: "falhou",
        delivery_error: `Não entregue depois de várias tentativas: ${causaEmPortugues(input.causa)}. Use Reenviar.`,
      })
      .where("id", "=", input.demandId)
      .where("delivery_status", "in", ["pendente", "entregando"])
      .returning("opportunity_id")
      .executeTakeFirst(),
  );
  if (!linha) return;
  notificarApiDaMudancaDeEntrega({
    organizationId: input.organizationId,
    opportunityId: linha.opportunity_id,
    demandId: input.demandId,
    reason: "failed",
  });
}

/** O mesmo para um arquivo: a demanda está no CMPCP, ele não. */
export async function marcarUploadEsgotado(
  db: Kysely<Database>,
  input: { organizationId: string; demandDocumentId: string; causa: string },
): Promise<void> {
  const linha = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demand_documents")
      .select("upload_status")
      .where("id", "=", input.demandDocumentId)
      .executeTakeFirst(),
  );
  if (!linha || linha.upload_status === "enviado" || linha.upload_status === "ja_existia") return;
  await marcarUpload(
    db,
    input,
    "falhou",
    `O arquivo não chegou ao CMPCP: ${causaEmPortugues(input.causa)}. Use Reenviar arquivo.`,
  );
}

export interface UploadResultado {
  ok: boolean;
  status: number;
  desfecho: "enviado" | "ja_existia" | "falhou";
  documentRef: string | null;
  detalhe: string | null;
}

/**
 * Um documento, uma chamada. A falha de um não derruba o envio inteiro (§4 do escopo da F2): a
 * demanda já existe do outro lado, e um edital que não subiu é um item pendente, não um envio
 * perdido.
 */
export async function subirDocumento(
  db: Kysely<Database>,
  input: { organizationId: string; demandDocumentId: string },
): Promise<UploadResultado> {
  const linha = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demand_documents as d")
      .innerJoin("presales_demands as dem", "dem.id", "d.demand_id")
      .leftJoin("documents as doc", "doc.id", "d.document_id")
      .select([
        "d.id",
        "d.document_ref",
        "d.sha256",
        "d.upload_status",
        "d.upload_attempts",
        "dem.demand_ref",
        "dem.opportunity_id",
        "dem.delivery_key_fingerprint",
        "doc.storage_key as storageKey",
        "doc.status as docStatus",
        "doc.scan_verdict as veredito",
      ])
      .where("d.id", "=", input.demandDocumentId)
      .executeTakeFirst(),
  );
  if (!linha)
    return {
      ok: false,
      status: 0,
      desfecho: "falhou",
      documentRef: null,
      detalhe: "documento da demanda não encontrado",
    };
  if (linha.upload_status === "enviado" || linha.upload_status === "ja_existia") {
    return {
      ok: true,
      status: 200,
      desfecho: linha.upload_status,
      documentRef: linha.document_ref,
      detalhe: null,
    };
  }
  if (!linha.storageKey) {
    await marcarUpload(
      db,
      input,
      "falhou",
      "o documento foi apagado do CRM antes de o conteúdo subir",
    );
    return {
      ok: false,
      status: 0,
      desfecho: "falhou",
      documentRef: linha.document_ref,
      detalhe: "documento apagado no CRM",
    };
  }

  // Nenhum byte sai sem a aprovação do antivírus, nem em reenvio.
  if (!arquivoLiberado({ status: linha.docStatus ?? "", scanVerdict: linha.veredito })) {
    const detalhe = "o arquivo não tem aprovação do antivírus";
    await marcarUpload(db, input, "falhou", detalhe);
    return { ok: false, status: 0, desfecho: "falhou", documentRef: linha.document_ref, detalhe };
  }

  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    await marcarUpload(
      db,
      input,
      "falhou",
      "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.",
    );
    return {
      ok: false,
      status: 0,
      desfecho: "falhou",
      documentRef: linha.document_ref,
      detalhe: "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.",
    };
  }

  const impedimento = parMudou(linha.delivery_key_fingerprint, pairKey)
    ? PAR_MUDOU
    : (await arquivosQueMudaram(db, input.organizationId, input, linha.opportunity_id)).length > 0
      ? "O arquivo mudou, saiu da oportunidade ou não está liberado pelo antivírus e não foi enviado."
      : null;
  if (impedimento) {
    await marcarUpload(db, input, "falhou", impedimento);
    return {
      ok: false,
      status: 0,
      desfecho: "falhou",
      documentRef: linha.document_ref,
      detalhe: impedimento,
    };
  }

  const conteudo = await readStoredObject(getStorageRoot(), input.organizationId, linha.storageKey);
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demand_documents")
      .set({ upload_attempts: linha.upload_attempts + 1 })
      .where("id", "=", input.demandDocumentId)
      .execute();
  });

  if (createHash("sha256").update(conteudo).digest("hex") !== linha.sha256) {
    const detalhe = "O arquivo mudou depois da conferência e não foi enviado.";
    await marcarUpload(db, input, "falhou", detalhe);
    return {
      ok: false,
      status: 0,
      desfecho: "falhou",
      documentRef: linha.document_ref,
      detalhe,
    };
  }

  const r = await subirConteudo(pairKey, linha.demand_ref, linha.document_ref, conteudo);
  if (r.status === 201 || r.status === 200) {
    // 200 é sucesso, e um sucesso DIFERENTE: o outro lado já tinha aquele conteúdo e não regravou
    // (D11). Guardar os dois desfechos separados é o que permite dizer, depois, quanto do
    // armazenamento duplicado foi evitado pelo hash.
    const desfecho = r.status === 201 ? "enviado" : "ja_existia";
    await marcarUpload(db, input, desfecho, null);
    return { ok: true, status: r.status, desfecho, documentRef: linha.document_ref, detalhe: null };
  }
  if (r.status >= 400) {
    const detalhe = redactText(`${r.status}: ${motivo(r.corpo, r.bruto)}`);
    await marcarUpload(db, input, "falhou", detalhe);
    return {
      ok: false,
      status: r.status,
      desfecho: "falhou",
      documentRef: linha.document_ref,
      detalhe,
    };
  }
  throw new PortaIndisponivelError(`upload respondeu ${r.status}: ${motivo(r.corpo, r.bruto)}`);
}

async function marcarUpload(
  db: Kysely<Database>,
  input: { organizationId: string; demandDocumentId: string },
  status: "enviado" | "ja_existia" | "falhou",
  erro: string | null,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demand_documents")
      .set({
        upload_status: status,
        upload_error: redactData(erro),
        uploaded_at: status === "falhou" ? null : new Date().toISOString(),
      })
      .where("id", "=", input.demandDocumentId)
      .execute();
  });
  // Sem este aviso a tela aberta continuaria mostrando o arquivo como "aguardando".
  const demanda = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demand_documents as d")
      .innerJoin("presales_demands as dem", "dem.id", "d.demand_id")
      .select(["dem.id", "dem.opportunity_id"])
      .where("d.id", "=", input.demandDocumentId)
      .executeTakeFirst(),
  );
  if (demanda) {
    notificarApiDaMudancaDeEntrega({
      organizationId: input.organizationId,
      opportunityId: demanda.opportunity_id,
      demandId: demanda.id,
      reason: status === "falhou" ? "failed" : "delivered",
    });
  }
}

/**
 * Lê o estado atual da demanda do outro lado e o guarda.
 *
 * O caminho normal de atualização é o PreSales empurrar eventos para a porta do CMCRM — que é a
 * F3 e ainda não existe. Até lá, e depois dela como reconciliação, é isto que mantém a tela
 * verdadeira quando um evento se perde.
 */
export async function reconciliarDemanda(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string },
): Promise<{ ok: boolean; status: number; remoteStatus: string | null }> {
  const demanda = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["id", "demand_ref", sql<string | null>`remote_state_at::text`.as("estadoEm")])
      .where("id", "=", input.demandId)
      .executeTakeFirst(),
  );
  if (!demanda) return { ok: false, status: 0, remoteStatus: null };
  const pairKey = await chaveOuNada(db);
  if (!pairKey) return { ok: false, status: 0, remoteStatus: null };

  let r: Awaited<ReturnType<typeof lerDemanda>>;
  try {
    r = await lerDemanda(pairKey, demanda.demand_ref);
  } catch (erro) {
    // Leitura, não envio: a resposta de erro volta na hora; só a falta de resposta é retentada.
    if (erro instanceof PortaIndisponivelError && erro.status) {
      return { ok: false, status: erro.status, remoteStatus: null };
    }
    throw erro;
  }
  if (r.status !== 200 || !r.corpo?.status)
    return { ok: false, status: r.status, remoteStatus: null };

  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demands")
      .set({
        remote_status: r.corpo!.status,
        remote_assigned_to: r.corpo!.assigned_to ?? null,
        remote_assigned_at: r.corpo!.assigned_at ?? null,
        remote_project_id: r.corpo!.presales_project_id ?? null,
        remote_returned_reason: r.corpo!.returned_reason ?? null,
        remote_due_at: r.corpo!.due_at ?? null,
        remote_state_at: new Date().toISOString(),
      })
      .where("id", "=", input.demandId)
      // CMCRM-REV-A: se um evento chegou enquanto a leitura estava no ar, a resposta é atrasada.
      .where(sql<boolean>`remote_state_at::text is not distinct from ${demanda.estadoEm}`)
      .execute();
  });
  return { ok: true, status: r.status, remoteStatus: r.corpo.status };
}

// ═══ F7 — o ciclo de vida: atualização, cancelamento e expurgo ═══════════════
//
// As três saem daqui, e não da API, pela mesma razão de sempre nesta frente: são chamadas de rede
// para outro produto, e prender a transação de quem clicou pelo tempo da rede do outro lado faria
// o trabalho DAQUI falhar por um problema DE LÁ. O caso oposto — a busca de empresa da F6, em que
// há uma pessoa parada na tela esperando o resultado — continua sendo síncrono, e é a exceção que
// confirma a regra.

export interface AtualizacaoResultado {
  ok: boolean;
  status: number;
  desfecho: "aceita" | "encerrada" | "recusada" | "sem_par";
  pendingUpdates: number | null;
  detalhe: string | null;
}

/**
 * F7 (D27/D29): manda ao PreSales o que mudou na oportunidade depois do envio.
 *
 * O corpo vem PRONTO de quem chamou — a API monta o retrato no instante do fato, que é quando ele
 * é verdade. Montá-lo aqui leria a oportunidade de novo, mais tarde, e mandaria um retrato que já
 * não é o da mudança que disparou a chamada.
 *
 * `409 demand_closed` NÃO é falha desta chamada: significa que a demanda acabou do outro lado, e
 * insistir não muda isso. É registrado e o desfecho é `encerrada` — a diferença importa para a
 * tela, que precisa dizer "não havia mais o que atualizar", e não "falhou".
 */
export async function atualizarDemandaNoPresales(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string; idempotencyKey: string; corpo: unknown },
): Promise<AtualizacaoResultado> {
  const tenant = { organizationId: input.organizationId };
  const { demanda, fila, superada } = await withTenant(db, tenant, async (trx) => {
    const demanda = await trx
      .selectFrom("presales_demands")
      .select(["id", "demand_ref", "delivery_status"])
      .where("id", "=", input.demandId)
      .executeTakeFirst();
    const fila = await trx
      .selectFrom("presales_update_sends")
      .select(["id", "body", "created_at", "sent_at"])
      .where("idempotency_key", "=", input.idempotencyKey)
      .executeTakeFirst();
    // Uma atualização mais nova já chegou: esta é um retrato velho e não pode passar por cima.
    const superada = fila
      ? await trx
          .selectFrom("presales_update_sends")
          .select("id")
          .where("demand_id", "=", input.demandId)
          .where("created_at", ">", fila.created_at as never)
          .where("sent_at", "is not", null)
          .where("refused", "=", false)
          .executeTakeFirst()
      : undefined;
    return { demanda, fila, superada: superada !== undefined };
  });

  /** Encerra o item da fila: sai o corpo, fica a identidade. */
  const encerrar = () =>
    anotarNaFila(db, input, {
      sent_at: new Date().toISOString(),
      body: null,
      send_error: null,
      refused: false,
    });
  const recusar = async (status: number, detalhe: string): Promise<AtualizacaoResultado> => {
    await anotarNaFila(db, input, { send_error: redactData(detalhe), refused: true });
    return { ok: false, status, desfecho: "recusada", pendingUpdates: null, detalhe };
  };
  const semEnvio = (desfecho: "recusada" | "encerrada", detalhe: string) => ({
    ok: false,
    status: 0,
    desfecho,
    pendingUpdates: null,
    detalhe,
  });

  if (!demanda) return semEnvio("recusada", "demanda não encontrada");
  if (fila?.sent_at || superada) {
    if (!fila?.sent_at) await encerrar();
    return semEnvio("encerrada", "esta atualização já foi enviada ou superada por outra");
  }
  // Uma demanda que nunca foi entregue não tem o que atualizar do outro lado — e uma ESPELHO (F6)
  // nunca viajou daqui. Nos dois casos o PATCH responderia 404, e a chamada é dispensada antes.
  if (demanda.delivery_status !== "entregue") {
    await encerrar();
    return semEnvio(
      "recusada",
      `a demanda está em '${demanda.delivery_status}': não há o que atualizar do outro lado`,
    );
  }

  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    const detalhe = "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.";
    await anotarNaFila(db, input, { send_error: detalhe });
    return { ok: false, status: 0, desfecho: "sem_par", pendingUpdates: null, detalhe };
  }

  // O corpo da fila, e não o do workflow: primeira tentativa e reenvio mandam os mesmos bytes.
  const r = await atualizarDemanda(
    pairKey,
    demanda.demand_ref,
    input.idempotencyKey,
    fila?.body ?? input.corpo,
  );

  if (r.status === 202) {
    const pendentes = r.corpo?.pending_updates ?? 0;
    await withTenant(db, tenant, async (trx) => {
      await trx
        .updateTable("presales_demands")
        .set({ remote_pending_updates: pendentes, last_patch_at: new Date().toISOString() })
        .where("id", "=", input.demandId)
        .execute();
    });
    await encerrar();
    return {
      ok: true,
      status: r.status,
      desfecho: "aceita",
      pendingUpdates: pendentes,
      detalhe: null,
    };
  }

  if (r.status === 409 && r.corpo?.error === "demand_closed") {
    await encerrar();
    return { ...semEnvio("encerrada", motivo(r.corpo, r.bruto)), status: r.status };
  }

  if (r.status >= 400) return recusar(r.status, `${r.status}: ${motivo(r.corpo, r.bruto)}`);
  throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status} fora do contrato`, r.status);
}

async function anotarNaFila(
  db: Kysely<Database>,
  input: { organizationId: string; idempotencyKey: string },
  valores: Record<string, unknown>,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .updateTable("presales_update_sends")
      .set(valores as never)
      .where("idempotency_key", "=", input.idempotencyKey)
      .where("sent_at", "is", null)
      .execute(),
  );
}

/** Acabaram as tentativas: a tela passa a dizer que não foi e a oferecer o envio do mesmo pedido. */
export async function marcarAtualizacaoEsgotada(
  db: Kysely<Database>,
  input: {
    organizationId: string;
    demandId: string;
    idempotencyKey: string;
    corpo: unknown;
    causa: string;
  },
): Promise<void> {
  const erro = `A atualização não chegou ao CMPCP: ${causaEmPortugues(input.causa)}.`;
  await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .insertInto("presales_update_sends")
      .values({
        organization_id: input.organizationId,
        demand_id: input.demandId,
        idempotency_key: input.idempotencyKey,
        body: JSON.stringify(input.corpo),
        send_error: erro,
      })
      // Já enviada ou recusada: o que está gravado vale mais que o fim das tentativas.
      .onConflict((oc) =>
        oc
          .columns(["organization_id", "idempotency_key"])
          .doUpdateSet({ send_error: erro })
          .where("presales_update_sends.sent_at", "is", null)
          .where("presales_update_sends.refused", "=", false),
      )
      .execute(),
  );
}

export interface CancelamentoResultado {
  ok: boolean;
  status: number;
  /** Os dois desfechos do contrato, mais os de erro. */
  desfecho: "cancelled" | "cancellation_requested" | "encerrada" | "recusada" | "sem_par";
  detalhe: string | null;
}

/**
 * F7 (D18): manda ao PreSales o cancelamento que o líder direto já aprovou AQUI.
 *
 * A alçada é conferida deste lado, e é aqui que ela pode ser conferida: quem sabe quem é o líder
 * de quem são as equipes, a hierarquia e o papel de administrador desta organização. O outro lado
 * recebe `approved_by` e o guarda — pedir a ele que valide o organograma de uma organização que
 * ele não conhece seria teatro de controle.
 */
export async function cancelarDemandaNoPresales(
  db: Kysely<Database>,
  input: { organizationId: string; cancellationId: string },
): Promise<CancelamentoResultado> {
  const pedido = await withTenant(db, { organizationId: input.organizationId }, async (trx) =>
    trx
      .selectFrom("presales_demand_cancellations as c")
      .innerJoin("presales_demands as d", "d.id", "c.demand_id")
      .leftJoin("users as aprovador", "aprovador.id", "c.decided_by_user_id")
      .leftJoin("users as solicitante", "solicitante.id", "c.requested_by_user_id")
      .select([
        "c.id as id",
        "c.justification as justification",
        "c.status as status",
        "c.decided_by_user_id as decidedBy",
        "aprovador.name as approverName",
        "aprovador.email as approverEmail",
        "solicitante.id as requesterId",
        "solicitante.name as requesterName",
        "d.demand_ref as demandRef",
        "d.delivery_status as deliveryStatus",
      ])
      .where("c.id", "=", input.cancellationId)
      .executeTakeFirst(),
  );
  if (!pedido)
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      detalhe: "pedido de cancelamento não encontrado",
    };
  if (pedido.status !== "aprovado") {
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      detalhe: `o pedido está em '${pedido.status}'`,
    };
  }
  if (pedido.deliveryStatus !== "entregue") {
    return {
      ok: false,
      status: 0,
      desfecho: "recusada",
      detalhe: `a demanda está em '${pedido.deliveryStatus}': não há o que cancelar do outro lado`,
    };
  }

  /** Falha fica no pedido (o sucesso a limpa): é o que permite pedir de novo se ninguém retentar. */
  const anotarFalha = (erro: string) =>
    withTenant(db, { organizationId: input.organizationId }, async (trx) => {
      await trx
        .updateTable("presales_demand_cancellations")
        .set({ send_error: redactData(erro) })
        .where("id", "=", input.cancellationId)
        .execute();
    });

  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    const detalhe = "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.";
    await anotarFalha(detalhe);
    return { ok: false, status: 0, desfecho: "sem_par", detalhe };
  }

  const corpo = {
    justification: pedido.justification,
    approved_by: {
      crm_user_id: pedido.decidedBy ?? "",
      name: pedido.approverName ?? "Líder direto",
      ...(pedido.approverEmail ? { email: pedido.approverEmail } : {}),
    },
  };
  const quemPediu =
    pedido.requesterId && pedido.requesterName
      ? { crm_user_id: pedido.requesterId, name: pedido.requesterName }
      : null;
  let r = await cancelarDemanda(
    pairKey,
    pedido.demandRef,
    quemPediu ? { ...corpo, requested_by: quemPediu } : corpo,
  );
  // CMPCP antigo que recusa campo desconhecido: o cancelamento vale mais que o nome de quem pediu.
  if (quemPediu && (r.status === 400 || r.status === 422)) {
    r = await cancelarDemanda(pairKey, pedido.demandRef, corpo);
  }

  const agora = new Date().toISOString();
  if (r.status === 200) {
    const desfecho = r.corpo?.outcome === "cancelled" ? "cancelled" : "cancellation_requested";
    await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
      await trx
        .updateTable("presales_demand_cancellations")
        .set({ sent_at: agora, outcome: desfecho, send_error: null })
        .where("id", "=", input.cancellationId)
        .execute();
      // O ciclo da demanda quem move é o EVENTO que volta (`cancellation_ack`), e não esta
      // resposta: o outro lado é o dono do estado dele. O que se guarda aqui é o desfecho do
      // PEDIDO — se ele foi executado na hora ou se ficou com quem assumiu.
    });
    return { ok: true, status: r.status, desfecho, detalhe: null };
  }

  const detalhe = redactText(`${r.status}: ${motivo(r.corpo, r.bruto)}`);
  if (r.status >= 400) {
    await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
      await trx
        .updateTable("presales_demand_cancellations")
        .set({ sent_at: agora, send_error: redactData(detalhe) })
        .where("id", "=", input.cancellationId)
        .execute();
    });
    return {
      ok: false,
      status: r.status,
      desfecho: r.status === 409 ? "encerrada" : "recusada",
      detalhe,
    };
  }
  throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status} fora do contrato`, r.status);
}

/** Acabaram as tentativas: o pedido ganha o motivo e o "Enviar de novo". */
export async function marcarCancelamentoEsgotado(
  db: Kysely<Database>,
  input: { organizationId: string; cancellationId: string; causa: string },
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .updateTable("presales_demand_cancellations")
      .set({
        send_error: `O cancelamento não chegou ao CMPCP: ${causaEmPortugues(input.causa)}.`,
      })
      .where("id", "=", input.cancellationId)
      .where("status", "=", "aprovado")
      .where("sent_at", "is", null)
      .execute(),
  );
}

export interface ExpurgoResultado {
  ok: boolean;
  status: number;
  purged: Array<{ crm_id: string; deleted: number }>;
  executedAt: string | null;
  detalhe: string | null;
}

/**
 * F7 (D35): o expurgo em cascata, quando o CRM apaga documento ou empresa.
 *
 * A varredura marca cada alvo (`purge_pending_id`) antes de apagar o documento daqui; a marca só sai
 * com o 200 do CMPCP. Temporário lança, para o Temporal retentar; o que sobrar sai pelo heartbeat.
 * Recusa definitiva devolve o motivo e mantém a marca: conformidade não desiste.
 */
export async function expurgarNoPresales(
  db: Kysely<Database>,
  input: {
    reason: "retention" | "data_subject_request";
    targets: Array<{ kind: "document" | "company"; crm_id: string }>;
  },
): Promise<ExpurgoResultado> {
  if (input.targets.length === 0) {
    return { ok: true, status: 0, purged: [], executedAt: null, detalhe: "nenhum alvo" };
  }
  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    return {
      ok: false,
      status: 0,
      purged: [],
      executedAt: null,
      detalhe: "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.",
    };
  }
  const r = await expurgar(pairKey, input);
  if (r.status !== 200) {
    return {
      ok: false,
      status: r.status,
      purged: [],
      executedAt: null,
      detalhe: `${r.status}: ${motivo(r.corpo, r.bruto)}`,
    };
  }
  const ids = input.targets.map((t) => t.crm_id);
  for (const { id: organizationId } of await organizacoesAgendadas(db)) {
    await withTenant(db, { organizationId }, (trx) =>
      trx
        .updateTable("presales_demand_documents")
        .set({ purge_pending_id: null })
        .where("purge_pending_id", "in", ids)
        .execute(),
    );
  }
  return {
    ok: true,
    status: r.status,
    purged: r.corpo?.purged ?? [],
    executedAt: r.corpo?.executed_at ?? null,
    detalhe: null,
  };
}

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");
  return root;
}

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readdir } from "node:fs/promises";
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
import {
  atualizarDemanda,
  cancelarDemanda,
  criarDemanda,
  expurgar,
  lerDemanda,
  subirConteudo,
  verificarPar,
  Aguardar,
  motivoDaRecusa,
  PortaIndisponivelError,
  RecusaDefinitiva,
} from "./port-client.js";

/**
 * F2 do doc 16 — a entrega da demanda ao PreSales, em segundo plano e com retentativa (D10).
 *
 * ## A regra que atravessa este arquivo
 *
 * **O que o vendedor vê é o estado real.** Nenhuma função aqui grava `entregue` sem ter recebido
 * 201 ou 200 do outro lado, e nenhuma marca `falhou` por uma queda de rede — essa vira exceção,
 * que é o que a fila de saída (`entregador.ts`) trata. As duas coisas erradas seriam simétricas:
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
  desfecho: "criada" | "ja_existia" | "recusada" | "sem_par" | "sem_efeito";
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
      desfecho: "sem_efeito",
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
      desfecho: "sem_efeito",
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
    const detalhe = motivoDaRecusa(r.status, r.corpo?.error);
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

export interface UploadResultado {
  ok: boolean;
  status: number;
  desfecho: "enviado" | "ja_existia" | "falhou";
  documentRef: string | null;
  detalhe: string | null;
}

/** Leituras que falham, com a pasta acessível, antes de desistir: cerca de 36 minutos de espera. */
export const TETO_DE_LEITURAS = 10;

/** Só estes contam para o teto: dizem respeito ao arquivo ou ao disco onde ele está. */
const ERROS_DO_ARQUIVO = new Set(["EIO", "ESTALE", "ENOENT", "EACCES", "EPERM", "EISDIR"]);

/** Vai tentar de novo, e a leitura conta para o teto. */
export class ArquivoIlegivel extends Aguardar {}

/** Pasta vazia também não serve: é o que sobra de um volume que não montou. */
async function raizAcessivel(raiz: string): Promise<boolean> {
  try {
    await access(raiz, constants.R_OK | constants.X_OK);
    return (await readdir(raiz)).length > 0;
  } catch {
    return false;
  }
}

/**
 * Um documento, uma chamada. A falha de um não derruba o envio inteiro (§4 do escopo da F2): a
 * demanda já existe do outro lado, e um edital que não subiu é um item pendente, não um envio
 * perdido.
 */
export async function subirDocumento(
  db: Kysely<Database>,
  input: {
    organizationId: string;
    demandDocumentId: string;
    falhasDeLeitura?: number;
    /** A leitura deu certo depois de ter falhado. */
    aoLer?: () => Promise<void>;
  },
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
        "dem.discarded_at",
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
  // Demanda descartada no esquecimento: nenhum arquivo dela sai.
  if (linha.discarded_at) {
    return {
      ok: true,
      status: 0,
      desfecho: "ja_existia",
      documentRef: linha.document_ref,
      detalhe: "demanda descartada",
    };
  }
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

  let conteudo: Buffer;
  const raiz = getStorageRoot();
  try {
    conteudo = await readStoredObject(raiz, input.organizationId, linha.storageKey);
  } catch (erro) {
    // Sem a pasta, nenhum arquivo se lê: espera, sem contar para o teto de ninguém.
    if (!(await raizAcessivel(raiz))) {
      throw new Aguardar(
        "O CRM não está alcançando a pasta onde guarda os arquivos. Vai tentar de novo sozinho.",
      );
    }
    const codigo = (erro as NodeJS.ErrnoException).code ?? "";
    // Falta de recurso (EMFILE, ENOMEM…) ou erro sem código não é do arquivo: repete sem teto.
    if (!ERROS_DO_ARQUIVO.has(codigo)) {
      throw new Aguardar(
        "O CRM não conseguiu ler o arquivo no disco agora. Vai tentar de novo sozinho.",
      );
    }
    const falha =
      codigo === "ENOENT"
        ? "O arquivo não está mais no disco do CRM"
        : "O CRM não conseguiu ler o arquivo no disco";
    const leitura = (input.falhasDeLeitura ?? 0) + 1;
    if (leitura < TETO_DE_LEITURAS) {
      throw new ArquivoIlegivel(
        `${falha} (tentativa ${leitura} de ${TETO_DE_LEITURAS}). Vai tentar de novo sozinho.`,
      );
    }
    const detalhe = `${falha}, mesmo depois de ${TETO_DE_LEITURAS} tentativas, e ele não foi enviado. Avise quem administra o sistema.`;
    await marcarUpload(db, input, "falhou", detalhe);
    return { ok: false, status: 0, desfecho: "falhou", documentRef: linha.document_ref, detalhe };
  }
  if (input.falhasDeLeitura) await input.aoLer?.();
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
    const detalhe = motivoDaRecusa(r.status, r.corpo?.error);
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
// Saem daqui, chamadas pela fila (`entregador.ts`): o retorno encerra o item, `RecusaDefinitiva`
// o para e qualquer `PortaIndisponivelError` o deixa para a próxima tentativa.

const SEM_PAR = "A ligação com o CMPCP não está ativa. Avise quem administra o sistema.";

type FimDoEnvio = "enviado" | "sem_efeito";

/**
 * F7 (D27/D29): manda ao CMPCP o que mudou na oportunidade depois do envio. O corpo é o retrato
 * gravado no ato; `409 demand_closed` não é falha: a demanda acabou do outro lado.
 */
export async function atualizarDemandaNoPresales(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string; idempotencyKey: string; corpo: unknown },
): Promise<FimDoEnvio> {
  const tenant = { organizationId: input.organizationId };
  const demanda = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["demand_ref", "delivery_status", "discarded_at"])
      .where("id", "=", input.demandId)
      .executeTakeFirst(),
  );
  // Espelho (F6) nunca viajou daqui; descartada não viaja mais.
  if (!demanda || demanda.discarded_at || demanda.delivery_status === "espelho") {
    return "sem_efeito";
  }
  if (demanda.delivery_status !== "entregue")
    throw new Aguardar("A demanda ainda não foi entregue.");
  const pairKey = await chaveOuNada(db);
  if (!pairKey) throw new Aguardar(SEM_PAR);

  const r = await atualizarDemanda(pairKey, demanda.demand_ref, input.idempotencyKey, input.corpo);
  if (r.status === 202) {
    await withTenant(db, tenant, (trx) =>
      trx
        .updateTable("presales_demands")
        .set({
          remote_pending_updates: r.corpo?.pending_updates ?? 0,
          last_patch_at: new Date().toISOString(),
        })
        .where("id", "=", input.demandId)
        .execute(),
    );
    return "enviado";
  }
  if (r.status === 409 && r.corpo?.error === "demand_closed") return "sem_efeito";
  if (r.status >= 400) throw new RecusaDefinitiva(motivoDaRecusa(r.status, r.corpo?.error));
  throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status} fora do contrato`, r.status);
}

/**
 * F7 (D18): manda ao CMPCP o cancelamento que o líder direto já aprovou AQUI. A alçada é conferida
 * deste lado; o outro recebe `approved_by` e o guarda.
 */
export async function cancelarDemandaNoPresales(
  db: Kysely<Database>,
  input: { organizationId: string; cancellationId: string },
): Promise<FimDoEnvio> {
  const tenant = { organizationId: input.organizationId };
  const pedido = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("presales_demand_cancellations as c")
      .innerJoin("presales_demands as d", "d.id", "c.demand_id")
      .leftJoin("users as aprovador", "aprovador.id", "c.decided_by_user_id")
      .leftJoin("users as solicitante", "solicitante.id", "c.requested_by_user_id")
      .select([
        "c.justification as justification",
        "c.status as status",
        "c.sent_at as sentAt",
        "c.send_error as sendError",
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
  if (!pedido || pedido.status !== "aprovado" || pedido.deliveryStatus !== "entregue") {
    return "sem_efeito";
  }
  if (pedido.sentAt && !pedido.sendError) return "enviado";
  const pairKey = await chaveOuNada(db);
  if (!pairKey) throw new Aguardar(SEM_PAR);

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

  const gravar = (valores: Record<string, unknown>) =>
    withTenant(db, tenant, (trx) =>
      trx
        .updateTable("presales_demand_cancellations")
        .set({ sent_at: new Date().toISOString(), ...valores } as never)
        .where("id", "=", input.cancellationId)
        .execute(),
    );
  if (r.status === 200) {
    // O ciclo da demanda quem move é o evento que volta; aqui fica o desfecho do PEDIDO.
    await gravar({
      outcome: r.corpo?.outcome === "cancelled" ? "cancelled" : "cancellation_requested",
      send_error: null,
    });
    return "enviado";
  }
  if (r.status >= 400) {
    const detalhe = motivoDaRecusa(r.status, r.corpo?.error);
    await gravar({ send_error: detalhe });
    throw new RecusaDefinitiva(detalhe);
  }
  throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status} fora do contrato`, r.status);
}

/**
 * F7 (D35): o expurgo em cascata. A varredura marca o alvo (`purge_pending_id`) antes de apagar o
 * documento daqui; a marca só sai com o 200 do CMPCP. Conformidade não desiste.
 */
export async function expurgarNoPresales(
  db: Kysely<Database>,
  organizationId: string,
  corpo: unknown,
): Promise<FimDoEnvio> {
  const pedido = corpo as Parameters<typeof expurgar>[1];
  const ids = pedido.targets.map((t) => t.crm_id);
  const pairKey = await chaveOuNada(db);
  if (!pairKey) throw new Aguardar(SEM_PAR);
  const r = await expurgar(pairKey, pedido);
  if (r.status >= 400) throw new RecusaDefinitiva(motivoDaRecusa(r.status, r.corpo?.error));
  if (r.status !== 200) {
    throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status} fora do contrato`, r.status);
  }
  await withTenant(db, { organizationId }, (trx) =>
    trx
      .updateTable("presales_demand_documents")
      .set({ purge_pending_id: null })
      .where("purge_pending_id", "in", ids)
      .execute(),
  );
  return "enviado";
}

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");
  return root;
}

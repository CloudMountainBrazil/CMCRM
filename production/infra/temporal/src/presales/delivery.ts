import type { Kysely } from "kysely";
import { withTenant, resolvePairKey, registrarVerificacao, type Database } from "db";
import { readStoredObject } from "../storage/filesystem-storage.js";
import { criarDemanda, lerDemanda, subirConteudo, verificarPar, PortaIndisponivelError } from "./port-client.js";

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
function motivo(corpo: { error?: string; message?: string; details?: string[] } | null, bruto: string): string {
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
  if (!pairKey) return { ok: false, status: 0, queueEnabled: null, erro: "sem chave do par (nenhum par ativo declarado no CMSaaS)" };

  try {
    const r = await verificarPar(pairKey);
    if (r.status !== 200 || !r.corpo?.installation_id) {
      const erro = `pair/verify respondeu ${r.status}: ${motivo(r.corpo, r.bruto)}`;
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
      .select(["id", "demand_ref", "idempotency_key", "envelope", "delivery_status", "delivery_attempts"])
      .where("id", "=", input.demandId)
      .executeTakeFirst(),
  );
  if (!demanda) {
    return { ok: false, status: 0, desfecho: "recusada", demandRef: null, detalhe: "demanda não encontrada" };
  }
  // Já entregue: a retentativa do Temporal pode reexecutar a activity depois de um sucesso cujo
  // registro não completou. Sair aqui é mais barato — e mais honesto — do que bater de novo.
  if (demanda.delivery_status === "entregue") {
    return { ok: true, status: 200, desfecho: "ja_existia", demandRef: demanda.demand_ref, detalhe: "já entregue" };
  }

  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    await marcarFalha(db, input, "sem chave do par — o CMSaaS não está entregando a chave desta instalação");
    return { ok: false, status: 0, desfecho: "sem_par", demandRef: demanda.demand_ref, detalhe: "sem chave do par" };
  }

  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demands")
      .set({ delivery_status: "entregando", delivery_attempts: demanda.delivery_attempts + 1 })
      .where("id", "=", input.demandId)
      .execute();
  });

  // O envelope guardado, byte a byte. `JSON.stringify` do que veio do jsonb reproduz o mesmo
  // objeto; o que não pode mudar entre tentativas é o CONTEÚDO, e ele está congelado na coluna.
  const envelopeJson = typeof demanda.envelope === "string" ? demanda.envelope : JSON.stringify(demanda.envelope);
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
    return {
      ok: true,
      status: r.status,
      desfecho: r.status === 201 ? "criada" : "ja_existia",
      demandRef: demanda.demand_ref,
      detalhe: null,
    };
  }

  // 401/404/409/422: o outro lado respondeu, e respondeu não. Retentar não muda nada — uma ficha
  // incompleta continua incompleta, e uma chave revogada continua revogada.
  if (r.status === 401 || r.status === 404 || r.status === 409 || r.status === 422 || r.status === 400) {
    const detalhe = `${r.status}: ${motivo(r.corpo, r.bruto)}`;
    await marcarFalha(db, input, detalhe);
    return { ok: false, status: r.status, desfecho: "recusada", demandRef: demanda.demand_ref, detalhe };
  }

  // 5xx e qualquer outra coisa: pode passar sozinho. Exceção, para o retry do Temporal cuidar — e
  // a demanda fica em `entregando`, que é o estado verdadeiro enquanto ele tenta.
  throw new PortaIndisponivelError(`o PreSales respondeu ${r.status}: ${motivo(r.corpo, r.bruto)}`);
}

async function marcarFalha(
  db: Kysely<Database>,
  input: { organizationId: string; demandId: string },
  detalhe: string,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demands")
      .set({ delivery_status: "falhou", delivery_error: detalhe })
      .where("id", "=", input.demandId)
      .execute();
  });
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
        "doc.storage_key as storageKey",
      ])
      .where("d.id", "=", input.demandDocumentId)
      .executeTakeFirst(),
  );
  if (!linha) return { ok: false, status: 0, desfecho: "falhou", documentRef: null, detalhe: "documento da demanda não encontrado" };
  if (linha.upload_status === "enviado" || linha.upload_status === "ja_existia") {
    return { ok: true, status: 200, desfecho: linha.upload_status, documentRef: linha.document_ref, detalhe: null };
  }
  if (!linha.storageKey) {
    await marcarUpload(db, input, "falhou", "o documento foi apagado do CRM antes de o conteúdo subir");
    return { ok: false, status: 0, desfecho: "falhou", documentRef: linha.document_ref, detalhe: "documento apagado no CRM" };
  }

  const pairKey = await chaveOuNada(db);
  if (!pairKey) {
    await marcarUpload(db, input, "falhou", "sem chave do par");
    return { ok: false, status: 0, desfecho: "falhou", documentRef: linha.document_ref, detalhe: "sem chave do par" };
  }

  const conteudo = await readStoredObject(getStorageRoot(), input.organizationId, linha.storageKey);
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("presales_demand_documents")
      .set({ upload_attempts: linha.upload_attempts + 1 })
      .where("id", "=", input.demandDocumentId)
      .execute();
  });

  const r = await subirConteudo(pairKey, linha.demand_ref, linha.document_ref, conteudo);
  if (r.status === 201 || r.status === 200) {
    // 200 é sucesso, e um sucesso DIFERENTE: o outro lado já tinha aquele conteúdo e não regravou
    // (D11). Guardar os dois desfechos separados é o que permite dizer, depois, quanto do
    // armazenamento duplicado foi evitado pelo hash.
    const desfecho = r.status === 201 ? "enviado" : "ja_existia";
    await marcarUpload(db, input, desfecho, null);
    return { ok: true, status: r.status, desfecho, documentRef: linha.document_ref, detalhe: null };
  }
  if (r.status === 422 || r.status === 404 || r.status === 401) {
    const detalhe = `${r.status}: ${motivo(r.corpo, r.bruto)}`;
    await marcarUpload(db, input, "falhou", detalhe);
    return { ok: false, status: r.status, desfecho: "falhou", documentRef: linha.document_ref, detalhe };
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
        upload_error: erro,
        uploaded_at: status === "falhou" ? null : new Date().toISOString(),
      })
      .where("id", "=", input.demandDocumentId)
      .execute();
  });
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
    trx.selectFrom("presales_demands").select(["id", "demand_ref"]).where("id", "=", input.demandId).executeTakeFirst(),
  );
  if (!demanda) return { ok: false, status: 0, remoteStatus: null };
  const pairKey = await chaveOuNada(db);
  if (!pairKey) return { ok: false, status: 0, remoteStatus: null };

  const r = await lerDemanda(pairKey, demanda.demand_ref);
  if (r.status !== 200 || !r.corpo?.status) return { ok: false, status: r.status, remoteStatus: null };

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
      .execute();
  });
  return { ok: true, status: r.status, remoteStatus: r.corpo.status };
}

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");
  return root;
}

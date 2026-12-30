import { createHash } from "node:crypto";
import type { Kysely } from "kysely";
import { decryptSecret, encryptSecret } from "integrations-security";
import type { Database } from "./types.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`, D39 — a camada de chave do par
 * deste lado, e o espelho do que a F1 construiu no PreSales.
 *
 * ## Por que aqui, em `packages/db`, e não dentro de um dos dois processos
 *
 * Mesma razão de `cmsaas-credential.ts`, escrita ao lado: a chave é lida pelo worker (que envia a
 * demanda e sobe os documentos) e pela API (que decide se o botão aparece e qual o estado do par).
 * Uma cópia por processo divergiria no primeiro campo novo, e a frente 14 já mediu o preço dessa
 * duplicação em outro contexto.
 *
 * ## O que esta camada NÃO faz
 *
 * Ela não decide se o par existe. Quem sabe disso é o CMSaaS, e o que chega aqui é a consequência:
 * a chave está na licença assinada ou não está. Não há interruptor local de "integrado" — é
 * exatamente o estado que o §2.1 do plano proíbe (um lado achando que está integrado e o outro
 * não), e é por isso que a revogação do par apaga o botão sozinha, no primeiro poll seguinte.
 */

/** Onde o PreSales atende. A chave é entregue; o endereço é configuração de implantação. */
export function presalesBaseUrl(): string {
  // `replace(/\/+$/, "")` tem retrocesso super-linear numa string de barras; cortar caractere a
  // caractere resolve o mesmo em tempo linear.
  let base = process.env.PRESALES_BASE_URL ?? "";
  while (base.endsWith("/")) base = base.slice(0, -1);
  return base;
}

/** So o host do endereco configurado (ex. "presales-dev-01" ou "nome.ts.net"), sem protocolo,
 * porta ou caminho -- para a tela provar que o endereco e o nome Tailscale, sem expor a URL
 * inteira (que poderia levar porta/credencial de implantacao). */
export function presalesBaseUrlHost(): string | null {
  const base = presalesBaseUrl();
  if (!base) return null;
  try {
    return new URL(base).host;
  } catch {
    return null;
  }
}

export interface PresalesPairState {
  /** Há chave guardada, e portanto o CMCRM tem como chamar o outro lado. */
  hasKey: boolean;
  keyHint: string | null;
  keyReceivedAt: string | null;
  keyRemovedAt: string | null;
  environment: string | null;
  presalesInstallationId: string | null;
  presalesCustomerId: string | null;
  presalesEnvironment: string | null;
  queueEnabled: boolean | null;
  demandClearSupported: boolean;
  /** R10: o CMPCP anuncia `demand_messages_version: 1`. */
  demandMessagesSupported: boolean;
  verifiedAt: string | null;
  verifyError: string | null;
  /** D03: derivado dos DOIS ambientes atuais, nunca de uma lembrança do pareamento. */
  crossEnvironment: boolean;
  baseUrlConfigured: boolean;
  /** So o host (nunca a URL inteira) -- para a tela provar qual endereco esta
   * configurado sem expor a URL completa. */
  baseUrlHost: string | null;
}

const iso = (v: Date | string | null | undefined): string | null =>
  v == null ? null : new Date(v as string).toISOString();

async function lerLinha(db: Kysely<Database>) {
  return db
    .selectFrom("platform_presales_pair")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirst();
}

/**
 * Select-then-write explícito, nunca `ON CONFLICT` — a mesma disciplina que
 * `upsertPlatformInstallationStatus` já segue para a linha singleton da 0014.
 */
async function gravar(db: Kysely<Database>, valores: Record<string, unknown>): Promise<void> {
  const existente = await db
    .selectFrom("platform_presales_pair")
    .select("id")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  if (existente) {
    await db
      .updateTable("platform_presales_pair")
      .set(valores as never)
      .where("id", "=", "singleton")
      .execute();
    return;
  }
  await db
    .insertInto("platform_presales_pair")
    .values({ id: "singleton", ...valores } as never)
    .execute();
}

/** Qual chave o envio confirmou: o despacho recusa se ela tiver mudado. Nunca a chave. */
export function impressaoDaChaveDoPar(chave: string): string {
  return createHash("sha256").update(chave).digest("hex");
}

export function pairKeyHintOf(chave: string): string | null {
  const limpa = chave.trim();
  return limpa.length >= 4 ? limpa.slice(-4) : null;
}

/**
 * O que a licença trouxe (ou deixou de trazer) nesta rodada.
 *
 * Chamado SÓ depois de a assinatura Ed25519 ter sido verificada — uma chave de origem não
 * verificada é pior do que chave nenhuma: ela apontaria a escrita do CRM para o servidor de quem
 * conseguisse responder no lugar do CMSaaS.
 *
 * A ausência do campo é informação, e não silêncio: significa "não há par ativo para este lado", e
 * apaga o que estava guardado. É assim que a revogação chega — sem comando, sem passo manual, no
 * primeiro `license-status` seguinte.
 */
export async function aplicarChaveDaLicenca(
  db: Kysely<Database>,
  licenca: { pair_key?: string; environment?: string },
): Promise<{ mudou: boolean; estado: "recebida" | "mantida" | "removida" | "ausente" }> {
  const linha = await lerLinha(db);
  const chaveNova =
    typeof licenca.pair_key === "string" && licenca.pair_key.length > 0 ? licenca.pair_key : null;
  const ambiente =
    typeof licenca.environment === "string" && licenca.environment.length > 0
      ? licenca.environment
      : null;
  const agora = new Date().toISOString();

  if (!chaveNova) {
    if (!linha?.pair_key_encrypted) {
      // Nada guardado e nada chegando: só o ambiente pode ter mudado.
      if (ambiente && linha?.environment !== ambiente) {
        await gravar(db, { environment: ambiente });
        return { mudou: true, estado: "ausente" };
      }
      return { mudou: false, estado: "ausente" };
    }
    // Tinha e deixou de vir: o par foi revogado, ou um dos lados foi suspenso.
    await gravar(db, {
      pair_key_encrypted: null,
      key_removed_at: agora,
      queue_enabled: null,
      demand_clear_supported: false,
      demand_messages_supported: false,
      verified_at: null,
      verify_error: null,
      ...(ambiente ? { environment: ambiente } : {}),
    });
    return { mudou: true, estado: "removida" };
  }

  const atual = linha?.pair_key_encrypted ? seguraDecifrar(linha.pair_key_encrypted) : null;
  if (atual === chaveNova) {
    if (ambiente && linha?.environment !== ambiente) await gravar(db, { environment: ambiente });
    return { mudou: false, estado: "mantida" };
  }

  // Chave nova (primeira entrega, ou repareamento): o retrato do outro lado que estava guardado é
  // de outro par e não vale mais — some junto, para a tela não afirmar `queue_enabled` de um par
  // que deixou de existir.
  await gravar(db, {
    pair_key_encrypted: encryptSecret(chaveNova),
    pair_key_hint: pairKeyHintOf(chaveNova),
    key_received_at: agora,
    key_removed_at: null,
    queue_enabled: null,
    demand_clear_supported: false,
    demand_messages_supported: false,
    verified_at: null,
    verify_error: null,
    presales_installation_id: null,
    presales_customer_id: null,
    presales_environment: null,
    ...(ambiente ? { environment: ambiente } : {}),
  });
  return { mudou: true, estado: "recebida" };
}

function seguraDecifrar(cifrada: string): string | null {
  try {
    return decryptSecret(cifrada);
  } catch {
    return null;
  }
}

/**
 * A chave em claro, para quem vai chamar a porta do PreSales. `null` quando não há par — e quem
 * chama trata isso como "não mande", nunca como erro de programação: perder o par é um estado
 * legítimo do produto, não uma exceção.
 */
export async function resolvePairKey(db: Kysely<Database>): Promise<string | null> {
  const linha = await lerLinha(db);
  if (!linha?.pair_key_encrypted) return null;
  return seguraDecifrar(linha.pair_key_encrypted);
}

/** O que o `/pair/verify` do PreSales respondeu, guardado para a tela e para o próximo envio. */
export async function registrarVerificacao(
  db: Kysely<Database>,
  resultado:
    | {
        ok: true;
        installationId: string;
        customerId: string;
        environment: string;
        queueEnabled: boolean;
        /** O CMPCP aceita `opportunity_clear` (R2-03). Ausente = não aceita. */
        demandClearSupported?: boolean;
        demandMessagesSupported?: boolean;
      }
    | { ok: false; erro: string },
): Promise<void> {
  if (resultado.ok) {
    await gravar(db, {
      presales_installation_id: resultado.installationId,
      presales_customer_id: resultado.customerId,
      presales_environment: resultado.environment,
      queue_enabled: resultado.queueEnabled,
      demand_clear_supported: resultado.demandClearSupported === true,
      demand_messages_supported: resultado.demandMessagesSupported === true,
      verified_at: new Date().toISOString(),
      verify_error: null,
    });
    return;
  }
  // O sucesso anterior fica: a tela precisa poder dizer "verificado às 14h, fora do ar desde as
  // 15h", e não trocar tudo por um "não sei" a cada oscilação de rede.
  await gravar(db, { verify_error: resultado.erro });
}

/** `avaliarEstadoDoPar()` — "integrado" e o motivo de não estar, quando não está. */
export interface AvaliacaoDoPar {
  integrado: boolean;
  motivo: string | null;
}

/**
 * U-CRMB-25 (QA F2, 08/11/2026, CMCRM-035): extraída de `PresalesService.status()` para ser a
 * ÚNICA conta de "o par com o PreSales está integrado" — antes só existia lá, e a aba "Outras
 * integrações" tinha a SUA PRÓPRIA noção de "configurada" (o interruptor comercial
 * `integration_settings.enabled`, que libera o menu de Propostas e é DELIBERADAMENTE
 * independente do par técnico — ver o comentário da entrada `presales`/`unlocks` em
 * `integration-catalog.ts`). As duas coisas são verdades DIFERENTES e continuam sendo: esta
 * função só evita que as telas que falam do PAR TÉCNICO (a aba dedicada do PreSales e o selo
 * extra que a aba "Outras integrações" passou a mostrar) reimplementem a mesma conta duas
 * vezes e divirjam entre si.
 */
export function avaliarEstadoDoPar(estado: PresalesPairState): AvaliacaoDoPar {
  let motivo: string | null = null;
  if (!estado.hasKey) {
    motivo = estado.keyRemovedAt
      ? "A ligação com o CMPCP foi desfeita no CMSaaS — o histórico continua visível, e nada novo é enviado."
      : "Nenhuma ligação com o CMPCP foi criada no CMSaaS para esta instalação.";
  } else if (!estado.baseUrlConfigured) {
    motivo =
      "A ligação foi criada, mas o endereço do CMPCP não está configurado nesta instalação. Quem administra o servidor precisa informar o endereço.";
  } else if (estado.queueEnabled === false) {
    motivo = "O CMPCP respondeu que ainda não está pronto para receber.";
  } else if (estado.queueEnabled === null) {
    motivo = estado.verifyError
      ? "A última verificação da ligação falhou. Tente verificar de novo; se continuar, avise o suporte."
      : "A ligação com o CMPCP ainda não foi verificada.";
  }
  return {
    integrado: estado.hasKey && estado.baseUrlConfigured && estado.queueEnabled === true,
    motivo,
  };
}

export async function lerEstadoDoPar(db: Kysely<Database>): Promise<PresalesPairState> {
  const linha = await lerLinha(db);
  const ambienteLocal = linha?.environment ?? null;
  const ambienteRemoto = linha?.presales_environment ?? null;
  return {
    hasKey: !!linha?.pair_key_encrypted,
    keyHint: linha?.pair_key_hint ?? null,
    keyReceivedAt: iso(linha?.key_received_at ?? null),
    keyRemovedAt: iso(linha?.key_removed_at ?? null),
    environment: ambienteLocal,
    presalesInstallationId: linha?.presales_installation_id ?? null,
    presalesCustomerId: linha?.presales_customer_id ?? null,
    presalesEnvironment: ambienteRemoto,
    queueEnabled: linha?.queue_enabled ?? null,
    demandClearSupported: linha?.demand_clear_supported === true,
    demandMessagesSupported: linha?.demand_messages_supported === true,
    verifiedAt: iso(linha?.verified_at ?? null),
    verifyError: linha?.verify_error ?? null,
    // Só afirma o cruzamento quando conhece os dois lados. Com um deles desconhecido, `false` é a
    // resposta honesta — um aviso de risco baseado em metade da informação treina o operador a
    // ignorá-lo.
    crossEnvironment: !!ambienteLocal && !!ambienteRemoto && ambienteLocal !== ambienteRemoto,
    baseUrlConfigured: presalesBaseUrl().length > 0,
    baseUrlHost: presalesBaseUrlHost(),
  };
}

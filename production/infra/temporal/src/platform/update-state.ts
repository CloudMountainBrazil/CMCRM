import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { montarPlanoDeAtualizacao, refComparavel, type PlanoDeAtualizacao } from "update-plan";
import type { HeartbeatLatestRelease } from "./cmsaas-client.js";

/**
 * Fase 5 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md` (ADR 0013 §2.8) — o Sistema de
 * Atualização de Produção do lado do CMCRM, na parte que roda no worker.
 *
 * ## O que este arquivo resolve
 *
 * `latest_release` chega em toda resposta de heartbeat, dentro do envelope assinado v2, **e era
 * descartado**: o CMCRM verificava a assinatura dele (Fase 2) e não guardava o conteúdo. A tela de
 * Atualizações precisa dele — é a "versão mais nova" —, e a tela roda no processo da API, que não
 * fala com o CMSaaS de 1800s em 1800s. Guardar aqui é o que faz os dois processos concordarem
 * sobre qual versão está sendo oferecida.
 *
 * ## Por que a versão ATUAL também é gravada aqui
 *
 * Porque quem sabe calculá-la é este processo: `getAppVersion` roda `git describe` no checkout, e
 * é o mesmo valor que vai no heartbeat. Se a API recalculasse por conta própria, existiriam dois
 * caminhos para o mesmo campo — que é exatamente como `app_version` passou um ano afirmando
 * `gate-f-fase12` enquanto o código estava dezenas de commits à frente (Fase 1). A tela mostra o
 * que o CMSaaS recebeu, com a idade dessa informação ao lado.
 *
 * ## `apply_update` deixou de ser `registrado_sem_executor` — e continua NÃO aplicando
 *
 * Isto não é contradição, é a diferença entre não ter executor e ter um executor honesto. O que o
 * executor faz de verdade, hoje: valida o comando contra a release que o CMSaaS está oferecendo,
 * calcula o **plano por peça** (D7) a partir do diff git real, e grava tudo em
 * `platform_update_history` com o desfecho `nao_aplicado` e o motivo por extenso.
 *
 * O que ele **não** faz é `git checkout`, build e restart — porque não existe servidor de produção
 * do CMCRM (D5), e um executor que aplicasse aqui aplicaria numa máquina de desenvolvimento. A
 * linha do histórico diz isso em português, e a de `platform_commands` também: um `completed` no
 * CMSaaS lido daqui a um ano não pode parecer "o CMCRM foi atualizado".
 */

/** Onde o repositório git vive. O código está em `production/`, o `.git` está um nível acima. */
export function raizDoRepositorio(): string {
  return process.env.CMCRM_REPO_DIR ?? "/home/sakae/projects/cmcrm";
}

/**
 * Verdadeiro só quando esta instalação tem um executor de aplicação de verdade. Enquanto D5 valer,
 * é sempre falso — e a variável existe para que o dia em que o servidor de produção existir seja
 * uma decisão de configuração explícita, não um `if` que alguém precisa lembrar de trocar.
 */
export function aplicacaoHabilitada(): boolean {
  return process.env.CMCRM_UPDATE_APPLY_ENABLED === "true";
}

export interface EstadoDeAtualizacaoPatch {
  current_version?: string | null;
  current_git_sha?: string | null;
  current_version_at?: string | null;
  latest_release_id?: string | null;
  latest_release_version?: string | null;
  latest_release_channel?: string | null;
  latest_release_code_ref?: string | null;
  latest_release_published_at?: string | null;
  latest_release_seen_at?: string | null;
  latest_release_notes_md?: string | null;
  scheduled_release_id?: string | null;
  scheduled_release_version?: string | null;
  scheduled_code_ref?: string | null;
  scheduled_for?: string | null;
  scheduled_by_user_id?: string | null;
  scheduled_by_name?: string | null;
  scheduled_at?: string | null;
}

/** Select-then-write explícito, nunca upsert bruto — disciplina do projeto inteiro (ver a 0014). */
export async function gravarEstadoDeAtualizacao(db: Kysely<Database>, patch: EstadoDeAtualizacaoPatch): Promise<void> {
  const valores = { ...patch, updated_at: new Date().toISOString() };
  const existente = await db
    .selectFrom("platform_update_state")
    .select("id")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  if (existente) {
    await db.updateTable("platform_update_state").set(valores).where("id", "=", "singleton").execute();
  } else {
    await db.insertInto("platform_update_state").values({ id: "singleton", ...valores }).execute();
  }
}

export interface RegistrarReleaseOferecidaDeps {
  /** Busca as notas da release. Só é chamada quando a release oferecida MUDA. */
  buscarNotas?: (releaseId: string) => Promise<{ ok: boolean; notes?: string; version?: string }>;
}

/**
 * Guarda o que o CMSaaS está oferecendo agora, junto com a versão que esta instalação reportou.
 *
 * `latest_release_seen_at` é gravado **sempre**, mesmo quando a release não mudou: é a idade da
 * informação, e é ela que permite a tela dizer "conferido há 4 minutos" em vez de apresentar um
 * dado de até 30 minutos atrás como se fosse de agora (item 5 do escopo, S4c).
 *
 * Uma release oferecida que passa a ser `null` (foi retratada, ou o canal mudou) **limpa** os
 * campos em vez de deixar a última conhecida: uma tela oferecendo uma versão que o CMSaaS já
 * retirou é pior do que uma tela dizendo que não há versão nova.
 */
export async function registrarReleaseOferecida(
  db: Kysely<Database>,
  latestRelease: HeartbeatLatestRelease | null | undefined,
  versaoAtual: { version: string; gitSha: string | null },
  deps: RegistrarReleaseOferecidaDeps = {},
): Promise<{ mudou: boolean; notasBuscadas: boolean }> {
  const agora = new Date().toISOString();
  const anterior = await db
    .selectFrom("platform_update_state")
    .select(["latest_release_id", "latest_release_version", "latest_release_notes_md"])
    .where("id", "=", "singleton")
    .executeTakeFirst();

  const idAnterior = anterior?.latest_release_id ?? null;
  const idNovo = latestRelease?.id ?? null;
  const mudou =
    idAnterior !== idNovo ||
    (anterior?.latest_release_version ?? null) !== (latestRelease?.version ?? null);

  let notas: string | null | undefined = undefined;
  let notasBuscadas = false;
  // Busca as notas quando a release muda, e também quando ela é a mesma mas as notas nunca
  // chegaram (a busca anterior pode ter falhado por rede — repetir é barato, e sem isso a tela
  // ficaria para sempre sem o texto por causa de uma falha transitória).
  if (idNovo && (mudou || !anterior?.latest_release_notes_md) && deps.buscarNotas) {
    const resultado = await deps.buscarNotas(idNovo);
    notasBuscadas = true;
    // As notas não são assinadas: só entram se forem da versão que a oferta conferida anuncia.
    notas =
      resultado.ok && resultado.version === latestRelease?.version
        ? (resultado.notes ?? null)
        : null;
  } else if (!idNovo || mudou) {
    notas = null;
  }

  await gravarEstadoDeAtualizacao(db, {
    current_version: versaoAtual.version,
    current_git_sha: versaoAtual.gitSha,
    current_version_at: agora,
    latest_release_id: idNovo,
    latest_release_version: latestRelease?.version ?? null,
    latest_release_channel: latestRelease?.channel ?? null,
    latest_release_code_ref: latestRelease?.code_ref ?? null,
    latest_release_published_at: latestRelease?.published_at ?? null,
    latest_release_seen_at: agora,
    ...(notas !== undefined ? { latest_release_notes_md: notas } : {}),
  });

  return { mudou, notasBuscadas };
}

export type OrigemDaAtualizacao = "cmsaas_command" | "tela_local" | "agendamento";

export interface SolicitacaoDeAtualizacao {
  origem: OrigemDaAtualizacao;
  releaseId: string | null;
  releaseVersion: string | null;
  codeRef: string | null;
  versaoAnterior: string | null;
  solicitanteUserId?: string | null;
  solicitanteNome?: string | null;
  plano: PlanoDeAtualizacao | null;
  outcome: "nao_aplicado" | "aplicado" | "falhou";
  outcomeDetail: string;
}

/** Append-only: uma linha por solicitação, com o desfecho REAL dela. Nunca sobrescreve. */
export async function registrarNoHistorico(
  db: Kysely<Database>,
  solicitacao: SolicitacaoDeAtualizacao,
  novoId: () => string = () => randomUUID(),
): Promise<string> {
  const id = novoId();
  await db
    .insertInto("platform_update_history")
    .values({
      id,
      origin: solicitacao.origem,
      release_id: solicitacao.releaseId,
      release_version: solicitacao.releaseVersion,
      code_ref: solicitacao.codeRef,
      version_before: solicitacao.versaoAnterior,
      requested_by_user_id: solicitacao.solicitanteUserId ?? null,
      requested_by_name: solicitacao.solicitanteNome ?? null,
      finished_at: new Date().toISOString(),
      outcome: solicitacao.outcome,
      outcome_detail: solicitacao.outcomeDetail,
      plan_json: solicitacao.plano ? JSON.stringify(solicitacao.plano) : null,
    })
    .execute();
  return id;
}

/**
 * O executor de `apply_update`. Devolve o detalhe em português que vai para `outcome_detail` de
 * `platform_commands` — quem executa é quem sabe descrever o efeito (mesma convenção da Fase 3).
 *
 * A ordem importa: o plano é calculado ANTES de decidir o desfecho, porque é ele que descobre o
 * impedimento mais comum depois de D5 — a tag da release não existe neste checkout, o que
 * acontece sempre que a release foi publicada apontando para uma tag que ninguém empurrou.
 */
export async function executarApplyUpdate(
  db: Kysely<Database>,
  payload: unknown,
  versaoAtual: { version: string; gitSha: string | null },
  opcoes: {
    repoDir?: string;
    aplicacaoHabilitada?: boolean;
    executarGit?: (args: string[], repoDir: string) => Promise<string>;
    novoId?: () => string;
  } = {},
): Promise<string> {
  const dados = (payload ?? {}) as { release_id?: string; code_ref?: string };
  const releaseId = typeof dados.release_id === "string" ? dados.release_id : null;
  const codeRef = typeof dados.code_ref === "string" ? dados.code_ref : null;

  const estado = await db
    .selectFrom("platform_update_state")
    .select(["latest_release_id", "latest_release_version", "latest_release_code_ref"])
    .where("id", "=", "singleton")
    .executeTakeFirst();

  if (!codeRef) {
    const detalhe =
      "Recebido e confirmado, mas NÃO aplicado: o comando veio sem `code_ref`, e sem ele não há para onde atualizar. Nada foi tocado.";
    await registrarNoHistorico(
      db,
      {
        origem: "cmsaas_command",
        releaseId,
        releaseVersion: null,
        codeRef: null,
        versaoAnterior: versaoAtual.version,
        plano: null,
        outcome: "nao_aplicado",
        outcomeDetail: detalhe,
      },
      opcoes.novoId,
    );
    return detalhe;
  }

  const habilitada = opcoes.aplicacaoHabilitada ?? aplicacaoHabilitada();
  const plano = await montarPlanoDeAtualizacao({
    repoDir: opcoes.repoDir ?? raizDoRepositorio(),
    refAtual: refComparavel(versaoAtual.version, versaoAtual.gitSha) ?? "HEAD",
    refAlvo: codeRef,
    aplicacaoHabilitada: habilitada,
    executarGit: opcoes.executarGit,
  });

  // O CMSaaS manda o `release_id` que ELE decidiu; o estado local guarda o que ele estava
  // oferecendo no último heartbeat. Divergirem não é erro (o comando pode ser mais novo que o
  // último heartbeat, ou apontar para uma release de outro canal) — mas é fato que o histórico
  // precisa registrar, porque é o que explica um `code_ref` inesperado meses depois.
  const divergeDoOferecido = Boolean(estado?.latest_release_id) && estado?.latest_release_id !== releaseId;

  const releaseEntreParenteses = releaseId ? ` (release ${releaseId})` : "";
  const partes = [
    `Recebido e confirmado, mas NÃO aplicado: não existe servidor de produção do CMCRM (decisão D5 do plano de integração), e esta instalação não tem executor de aplicação habilitado.`,
    `Alvo do comando: ${codeRef}${releaseEntreParenteses}. Versão em execução: ${versaoAtual.version}.`,
    plano.refAlvoExiste
      ? `O plano por peça foi calculado a partir do diff real: ${plano.arquivosAlterados} arquivo(s), ${plano.migrationsNovas.length} migration(s) nova(s), Temporal ${plano.tocaTemporal ? "TOCADO" : "não tocado"}.`
      : `A referência ${codeRef} NÃO existe neste checkout — o plano registrado assume o pior caso para cada peça.`,
    divergeDoOferecido
      ? `Atenção: o comando aponta para uma release diferente da que o CMSaaS oferecia no último heartbeat (${estado?.latest_release_version ?? estado?.latest_release_id}).`
      : "",
    "O plano completo ficou gravado no histórico de atualizações desta instalação.",
  ].filter(Boolean);

  const detalhe = partes.join(" ");

  await registrarNoHistorico(
    db,
    {
      origem: "cmsaas_command",
      releaseId,
      releaseVersion: estado?.latest_release_id === releaseId ? (estado?.latest_release_version ?? null) : null,
      codeRef,
      versaoAnterior: versaoAtual.version,
      plano,
      outcome: "nao_aplicado",
      outcomeDetail: detalhe,
    },
    opcoes.novoId,
  );

  return detalhe;
}

/**
 * Dispara o agendamento cuja hora já chegou, se houver.
 *
 * Quem chama é o heartbeat, a cada 1800s — e essa é a latência real do agendamento, que a tela diz
 * com todas as letras em vez de deixar quem agendou descobrir esperando. Não existe um segundo
 * agendador aqui de propósito: um Schedule próprio no Temporal para isto seria uma segunda fonte
 * de "quando é hora de atualizar", e as duas divergiriam no primeiro fuso horário mal resolvido.
 *
 * O agendamento é **limpo antes** de o desfecho ser registrado, e não depois: se o registro falhar,
 * o pior caso é uma solicitação perdida (que o administrador vê que não aconteceu e refaz). Limpar
 * depois teria o pior caso oposto — um agendamento vencido disparando de novo a cada heartbeat,
 * para sempre, uma linha de histórico a cada meia hora.
 */
export async function dispararAgendamentoVencido(
  db: Kysely<Database>,
  versaoAtual: { version: string; gitSha: string | null },
  opcoes: {
    agora?: Date;
    repoDir?: string;
    aplicacaoHabilitada?: boolean;
    executarGit?: (args: string[], repoDir: string) => Promise<string>;
    novoId?: () => string;
  } = {},
): Promise<{ disparou: boolean; detalhe?: string }> {
  const agora = opcoes.agora ?? new Date();
  const estado = await db
    .selectFrom("platform_update_state")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirst();

  if (!estado?.scheduled_for) return { disparou: false };
  if (new Date(estado.scheduled_for).getTime() > agora.getTime()) return { disparou: false };

  const codeRef = estado.scheduled_code_ref;
  const quando = new Date(estado.scheduled_for).toISOString();
  const solicitanteUserId = estado.scheduled_by_user_id;
  const solicitanteNome = estado.scheduled_by_name;

  await gravarEstadoDeAtualizacao(db, {
    scheduled_release_id: null,
    scheduled_release_version: null,
    scheduled_code_ref: null,
    scheduled_for: null,
    scheduled_by_user_id: null,
    scheduled_by_name: null,
    scheduled_at: null,
  });

  if (!codeRef) {
    const detalhe = `Agendamento para ${quando} descartado: não havia referência de código associada a ele.`;
    await registrarNoHistorico(
      db,
      {
        origem: "agendamento",
        releaseId: estado.scheduled_release_id,
        releaseVersion: estado.scheduled_release_version,
        codeRef: null,
        versaoAnterior: versaoAtual.version,
        solicitanteUserId,
        solicitanteNome,
        plano: null,
        outcome: "nao_aplicado",
        outcomeDetail: detalhe,
      },
      opcoes.novoId,
    );
    return { disparou: true, detalhe };
  }

  const habilitada = opcoes.aplicacaoHabilitada ?? aplicacaoHabilitada();
  const plano = await montarPlanoDeAtualizacao({
    repoDir: opcoes.repoDir ?? raizDoRepositorio(),
    refAtual: refComparavel(versaoAtual.version, versaoAtual.gitSha) ?? "HEAD",
    refAlvo: codeRef,
    aplicacaoHabilitada: habilitada,
    executarGit: opcoes.executarGit,
  });

  const detalhe = [
    `Agendamento de ${solicitanteNome ?? "autor desconhecido"} para ${quando} disparado neste heartbeat.`,
    "NÃO aplicado: não existe servidor de produção do CMCRM (decisão D5) e esta instalação não tem executor de aplicação habilitado.",
    `Alvo: ${codeRef}. Versão em execução: ${versaoAtual.version}.`,
    plano.refAlvoExiste
      ? `Plano por peça calculado do diff real: ${plano.arquivosAlterados} arquivo(s), ${plano.migrationsNovas.length} migration(s) nova(s), Temporal ${plano.tocaTemporal ? "TOCADO" : "não tocado"}.`
      : `A referência ${codeRef} não existe neste checkout — o plano registrado assume o pior caso para cada peça.`,
  ].join(" ");

  await registrarNoHistorico(
    db,
    {
      origem: "agendamento",
      releaseId: estado.scheduled_release_id,
      releaseVersion: estado.scheduled_release_version,
      codeRef,
      versaoAnterior: versaoAtual.version,
      solicitanteUserId,
      solicitanteNome,
      plano,
      outcome: "nao_aplicado",
      outcomeDetail: detalhe,
    },
    opcoes.novoId,
  );

  return { disparou: true, detalhe };
}

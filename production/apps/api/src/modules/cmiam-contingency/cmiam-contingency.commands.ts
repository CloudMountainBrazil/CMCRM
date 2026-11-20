import {
  applyLinkEvent,
  verifierOpen,
  type LinkConfig,
  type ProbeClass,
  type RejectReason,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { CmiamCommandError } from "../cmiam-integration/cmiam-integration.commands.js";
import { readIntegrationMode } from "../cmiam-integration/integration-mode.js";
import { alertarAdministradores } from "../cmiam-login/cmiam-auditoria.js";
import { lerEstadoDaLigacao } from "../cmiam-login/cmiam-link-state.js";
import { PgLinkStateStore } from "./cmiam-link-store.js";
import { gravarEventoDeContingencia } from "./contingency-events.js";
import { ContingenciaPelaLigacao } from "./contingency-gate-ligacao.js";
import {
  GRANT_TYPES,
  macDaLiberacao,
  novoCodigoDeLiberacao,
  type GrantType,
} from "./contingency-grants.js";
import { lerOpcoesDoAmbiente } from "./contingency-options.js";
import { ContingencyPeppers } from "./contingency-peppers.js";

/**
 * F3 do CMIaM, C-1 — a lógica do comando local `cmiam-contingency` (`scripts/cmiam-contingency.ts`
 * é só o invólucro de linha de comando), doc 02 §3.4. Mora em `src/` para os testes exercitarem
 * EXATAMENTE o que o operador roda.
 *
 *   cmiam-contingency declare --reason "<texto>" --ttl-minutes 60
 *   cmiam-contingency end --reason "<texto>"
 *   cmiam-contingency status
 *
 *   cmiam-contingency grant --local-user-id <id> --grant-type <mfa_waiver|no_credential> --reason "<texto>"
 *
 * `grant` (F4, C7, doc 02 §3.4 e §9, D-4) é a liberação temporária SEM administrador: roda no servidor,
 * o autor é o usuário do sistema operacional e o acesso ao servidor faz o papel da segunda aprovação
 * (alvo administrador sai sem `approve`). Continuam valendo as condições 1 (estado aberto e sonda), 5
 * (vínculo ativo, conta ativa, sem recusa durável) e 6 (motivo de 10 a 500). Não se aplicam as que
 * falam de administrador e de sessão (2, 3, 4, 7, 9) nem a 8: aqui não há sessão de administrador, e
 * o acesso ao servidor é o controle.
 *
 * ## Regras (doc 02 §3.4)
 *  - Só se declara a partir de `ANOMALY` (falha real classificada como anomalia, como certificado
 *    vencido) ou para renovar uma declaração em curso. Prazo padrão de 60 min; renovar soma, com
 *    teto cumulativo de 240 min por incidente. Esse teto e a recusa por estado são do `reduce` do SDK.
 *  - O comando FAZ UMA SONDA e recusa se ela responder `available` ou `service_refused`.
 *  - Não existe tela nem rota para declarar: este comando, no servidor, é o único caminho.
 *  - Auditoria com o usuário real do sistema operacional, o motivo e alerta crítico aos
 *    administradores com a idade do último feed (as recusas desse período podem não ter chegado).
 *
 * Conecta como `cmcrm_iam_admin` (0123 + 0128): ler e escrever `iam_link_state`, gravar evidência e
 * auditoria, e inserir em `notifications` para o alerta. Nunca imprime chave nem URL de banco.
 */

const ACTOR_SERVICE = "cmiam-cli";
const MOTIVO_MAXIMO = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RECUSAS: Record<RejectReason, string> = {
  not_in_anomaly:
    "só se declara a partir do estado ANOMALY (ou para renovar uma declaração em curso)",
  not_declared: "não há declaração em curso para encerrar",
  probe_responded:
    "a sonda respondeu available ou service_refused: o CMIaM está de pé, não há o que declarar",
  cap_reached: "o teto cumulativo de 240 min de declaração deste incidente foi atingido",
  invalid_ttl: "o prazo precisa ser inteiro entre 1 e 240 minutos",
};

export interface SondaFeita {
  cls: ProbeClass;
  reason: string;
}

export interface EstadoDaContingencia {
  state: string;
  since: Date;
  consecutiveFailures: number;
  availableStreak: number;
  refusedStreak: number;
  everAvailable: boolean;
  pendingItems: number;
  declaredUntil: Date | null;
  declaredMinutesUsed: number;
  lastProbeAt: Date | null;
  lastProbeClass: string | null;
  lastProbeReason: string | null;
  lastAvailableAt: Date | null;
  securityCursor: string;
  lastFeedAt: Date | null;
  /** Idade do último feed de eventos, em segundos; `null` se nunca houve. */
  lastFeedAgeSeconds: number | null;
  openRefusals: number;
}

function exigirOrganizacao(organizationId: string): string {
  if (!UUID.test(organizationId)) {
    throw new CmiamCommandError("USAGE", "organization-id precisa ser um UUID");
  }
  return organizationId.toLowerCase();
}

function exigirMotivo(motivo: string | undefined): string {
  const texto = (motivo ?? "").trim();
  if (texto.length === 0) throw new CmiamCommandError("USAGE", "informe --reason");
  if (texto.length > MOTIVO_MAXIMO) {
    throw new CmiamCommandError("USAGE", `--reason passa de ${MOTIVO_MAXIMO} caracteres`);
  }
  return texto;
}

function contexto(organizationId: string, operador: string) {
  return {
    organizationId,
    actorService: ACTOR_SERVICE,
    actorContext: { os_operator: operador },
  };
}

export async function statusDaContingencia(
  db: Kysely<Database>,
  organizationId: string,
  operador: string,
  agora: Date = new Date(),
): Promise<EstadoDaContingencia> {
  const org = exigirOrganizacao(organizationId);
  return withTenant(db, contexto(org, operador), async (trx) => {
    const linha = await trx
      .selectFrom("iam_link_state")
      .selectAll()
      .where("organization_id", "=", org)
      .executeTakeFirst();
    const abertas = await trx
      .selectFrom("iam_refusal_ledger")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("organization_id", "=", org)
      .where("cleared_at", "is", null)
      .executeTakeFirstOrThrow();
    const ultimoFeed = linha?.last_feed_at ?? null;
    return {
      state: linha?.state ?? "NORMAL",
      since: linha?.since ?? agora,
      consecutiveFailures: linha?.consecutive_failures ?? 0,
      availableStreak: linha?.available_streak ?? 0,
      refusedStreak: linha?.refused_streak ?? 0,
      everAvailable: linha?.ever_available ?? false,
      pendingItems: linha?.pending_items ?? 0,
      declaredUntil: linha?.declared_until ?? null,
      declaredMinutesUsed: Math.round(Number(linha?.declared_used_ms ?? 0) / 60_000),
      lastProbeAt: linha?.last_probe_at ?? null,
      lastProbeClass: linha?.last_probe_class ?? null,
      lastProbeReason: linha?.last_probe_reason ?? null,
      lastAvailableAt: linha?.last_available_at ?? null,
      securityCursor: linha?.security_cursor ?? "0",
      lastFeedAt: ultimoFeed,
      lastFeedAgeSeconds: ultimoFeed
        ? Math.max(0, Math.round((agora.getTime() - ultimoFeed.getTime()) / 1000))
        : null,
      openRefusals: Number(abertas.n),
    };
  });
}

export interface ResultadoDaDeclaracao {
  until: Date;
  ttlMinutes: number;
  probe: SondaFeita;
  lastFeedAgeSeconds: number | null;
}

export async function declararContingencia(
  db: Kysely<Database>,
  organizationId: string,
  args: {
    reason: string | undefined;
    ttlMinutes?: number;
    operator: string;
    /** Faz UMA sonda ao CMIaM (a do SDK, com o canal fixado). Injetada para o teste. */
    probe: () => Promise<SondaFeita>;
    linkConfig?: LinkConfig;
    now?: () => number;
  },
): Promise<ResultadoDaDeclaracao> {
  const org = exigirOrganizacao(organizationId);
  const motivo = exigirMotivo(args.reason);
  const ttl = args.ttlMinutes ?? 60;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 240) {
    throw new CmiamCommandError("USAGE", RECUSAS.invalid_ttl);
  }
  const agora = args.now ?? Date.now;

  const sonda = await args.probe();
  const armazem = new PgLinkStateStore(db, org, {
    actorService: ACTOR_SERVICE,
    atorNaAuditoria: { os_operator: args.operator },
    observacao: { cls: sonda.cls, motivo: sonda.reason },
  });
  const step = await applyLinkEvent(
    armazem,
    { kind: "declare", at: agora(), ttlMinutes: ttl, probe: sonda.cls },
    args.linkConfig,
  );

  if (step.rejected !== undefined) {
    await withTenant(db, contexto(org, args.operator), (trx) =>
      trx
        .insertInto("audit_log")
        .values({
          organization_id: org,
          actor_user_id: null,
          action: "contingency.declare_refused",
          entity_table: "iam_link_state",
          entity_id: org,
          changes: JSON.stringify({
            os_operator: args.operator,
            refusal: step.rejected,
            probe_class: sonda.cls,
            probe_reason: sonda.reason,
          }),
          actor_service: ACTOR_SERVICE,
        })
        .execute(),
    );
    throw new CmiamCommandError(`DECLARE_${step.rejected.toUpperCase()}`, RECUSAS[step.rejected]);
  }

  const ate = new Date(step.snapshot.declaredUntil!);
  const estado = await statusDaContingencia(db, org, args.operator, new Date(agora()));
  await withTenant(db, contexto(org, args.operator), async (trx) => {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: org,
        actor_user_id: null,
        action: "contingency.declared",
        entity_table: "iam_link_state",
        entity_id: org,
        changes: JSON.stringify({
          os_operator: args.operator,
          reason: motivo,
          ttl_minutes: ttl,
          declared_until: ate.toISOString(),
          probe_class: sonda.cls,
          probe_reason: sonda.reason,
          last_feed_age_seconds: estado.lastFeedAgeSeconds,
        }),
        actor_service: ACTOR_SERVICE,
      })
      .execute();
    await alertarAdministradores(trx, org, {
      title: "Contingência do login único DECLARADA",
      body: `Declaração manual no servidor, válida até ${ate.toISOString()}. O login por contingência está aberto. ${
        estado.lastFeedAgeSeconds === null
          ? "Nunca houve leitura do feed de eventos."
          : `Último feed de eventos há ${Math.round(estado.lastFeedAgeSeconds / 60)} min: recusas feitas desde então podem não ter chegado.`
      }`,
      sourceTable: "iam_link_state",
      sourceId: org,
    });
  });
  return {
    until: ate,
    ttlMinutes: ttl,
    probe: sonda,
    lastFeedAgeSeconds: estado.lastFeedAgeSeconds,
  };
}

export async function encerrarContingencia(
  db: Kysely<Database>,
  organizationId: string,
  args: {
    reason: string | undefined;
    operator: string;
    linkConfig?: LinkConfig;
    now?: () => number;
  },
): Promise<{ state: string }> {
  const org = exigirOrganizacao(organizationId);
  const motivo = exigirMotivo(args.reason);
  const armazem = new PgLinkStateStore(db, org, {
    actorService: ACTOR_SERVICE,
    atorNaAuditoria: { os_operator: args.operator },
  });
  const step = await applyLinkEvent(
    armazem,
    { kind: "end_declaration", at: (args.now ?? Date.now)() },
    args.linkConfig,
  );
  if (step.rejected !== undefined) {
    throw new CmiamCommandError(`END_${step.rejected.toUpperCase()}`, RECUSAS[step.rejected]);
  }
  await withTenant(db, contexto(org, args.operator), async (trx) => {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: org,
        actor_user_id: null,
        action: "contingency.declaration_ended",
        entity_table: "iam_link_state",
        entity_id: org,
        changes: JSON.stringify({ os_operator: args.operator, reason: motivo }),
        actor_service: ACTOR_SERVICE,
      })
      .execute();
    await alertarAdministradores(trx, org, {
      title: "Declaração de contingência encerrada",
      body: "A declaração manual foi encerrada no servidor. O login por contingência voltou a ficar fechado (estado ANOMALY até 3 respostas válidas do CMIaM).",
      sourceTable: "iam_link_state",
      sourceId: org,
    });
  });
  return { state: step.snapshot.state };
}

export interface ResultadoDaLiberacaoLocal {
  grantId: string;
  /** Exibido UMA vez pelo comando; nunca gravado em claro, auditado nem registrado. */
  grantCode: string;
  grantType: GrantType;
  expiresAt: Date;
  targetIsAdmin: boolean;
}

/** Liberação temporária local (doc 02 §3.4 e §9, D-4). Ver o cabeçalho do arquivo. */
export async function liberarLocalmente(
  db: Kysely<Database>,
  organizationId: string,
  args: {
    localUserId: string | undefined;
    grantType: string | undefined;
    reason: string | undefined;
    operator: string;
    /** A mesma sonda do `declare` (canal fixado). Injetada para o teste. */
    probe: () => Promise<SondaFeita>;
    peppers?: ContingencyPeppers;
    grantCodeMinutes?: number;
    now?: () => number;
  },
): Promise<ResultadoDaLiberacaoLocal> {
  const org = exigirOrganizacao(organizationId);
  const alvoId = (args.localUserId ?? "").toLowerCase();
  if (!UUID.test(alvoId)) {
    throw new CmiamCommandError("USAGE", "--local-user-id precisa ser um UUID");
  }
  const tipo = GRANT_TYPES.find((t) => t === args.grantType);
  if (!tipo) {
    throw new CmiamCommandError("USAGE", `--grant-type precisa ser ${GRANT_TYPES.join(" ou ")}`);
  }
  // Condição 6: de 10 a 500 caracteres (o CHECK da tabela diz o mesmo).
  const motivo = (args.reason ?? "").trim();
  if ([...motivo].length < 10 || [...motivo].length > MOTIVO_MAXIMO) {
    throw new CmiamCommandError(
      "USAGE",
      `--reason precisa ter de 10 a ${MOTIVO_MAXIMO} caracteres`,
    );
  }
  const agora = args.now ?? Date.now;

  if ((await readIntegrationMode(db, org)) !== "managed") {
    throw new CmiamCommandError("GRANT_NOT_MANAGED", "a integração não está em modo gerido");
  }
  // Condição 1: estado aberto (CONTINGENCY, DECLARED ou SERVICE_REFUSED) e a sonda não contradiz.
  const estado = await lerEstadoDaLigacao(db, org);
  if (!verifierOpen(estado)) {
    throw new CmiamCommandError(
      "GRANT_CONTINGENCY_CLOSED",
      `a contingência não está aberta (estado ${estado})`,
    );
  }
  const sonda = await args.probe();
  if (sonda.cls === "available" || (sonda.cls === "anomaly" && estado !== "DECLARED")) {
    throw new CmiamCommandError(
      "GRANT_CONTINGENCY_CLOSED",
      `a sonda respondeu ${sonda.cls}: a contingência não está aberta`,
    );
  }

  const peppers = args.peppers ?? new ContingencyPeppers();
  const minutos = args.grantCodeMinutes ?? lerOpcoesDoAmbiente().grantCodeMinutes;
  const expiraEm = new Date(agora() + minutos * 60_000);
  const gate = new ContingenciaPelaLigacao(db);

  return withTenant(db, contexto(org, args.operator), async (trx) => {
    // Condição 5: vínculo ativo, conta ativa e nenhuma recusa durável.
    const alvo = await trx
      .selectFrom("users as u")
      .innerJoin("iam_account_link as l", (join) =>
        join
          .onRef("l.local_user_id", "=", "u.id")
          .onRef("l.organization_id", "=", "u.organization_id"),
      )
      .select(["u.id", "u.role", "u.status", "l.last_known_epoch"])
      .where("u.id", "=", alvoId)
      .where("l.status", "=", "active")
      .executeTakeFirst();
    if (!alvo || alvo.status !== "ativo" || (await gate.refusalActive(org, alvoId))) {
      throw new CmiamCommandError("GRANT_TARGET_INVALID", "o alvo não pode receber liberação");
    }
    const alvoAdmin = alvo.role === "org_admin";
    const codigo = novoCodigoDeLiberacao();
    const pepper = peppers.current();
    const linha = await trx
      .insertInto("iam_temporary_access")
      .values({
        organization_id: org,
        local_user_id: alvoId,
        grant_type: tipo,
        granted_by_local_user_id: null,
        granted_by_os_operator: args.operator,
        target_is_admin: alvoAdmin,
        reason: motivo,
        expires_at: expiraEm.toISOString(),
        created_at: new Date(agora()).toISOString(),
        code_mac: macDaLiberacao(pepper.bytes, org, alvoId, codigo.normalizado),
        pepper_id: pepper.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const epoca = BigInt(alvo.last_known_epoch ?? 0);
    const eventId = await gravarEventoDeContingencia(trx, {
      organizationId: org,
      localUserId: alvoId,
      kind: "grant_issued",
      identityEpoch: (epoca >= 1n ? epoca : 1n).toString(),
    });
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: org,
        actor_user_id: null,
        action: "cmiam.contingency.grant_issued_local",
        entity_table: "iam_temporary_access",
        entity_id: linha.id,
        changes: JSON.stringify({
          os_operator: args.operator,
          grant_type: tipo,
          local_user_id: alvoId,
          target_is_admin: alvoAdmin,
          reason: motivo,
          probe_class: sonda.cls,
          contingency_event_id: eventId,
        }),
        actor_service: ACTOR_SERVICE,
      })
      .execute();
    await alertarAdministradores(trx, org, {
      title: "ALERTA CRÍTICO: liberação temporária emitida no servidor",
      body: `${args.operator} emitiu, no servidor, uma liberação ${tipo} para a conta ${alvoId}${
        alvoAdmin ? " (administrador, sem segunda aprovação)" : ""
      }, válida até ${expiraEm.toISOString()}. Motivo registrado na auditoria.`,
      sourceTable: "iam_temporary_access",
      sourceId: linha.id,
    });
    return {
      grantId: linha.id,
      grantCode: codigo.exibido,
      grantType: tipo,
      expiresAt: expiraEm,
      targetIsAdmin: alvoAdmin,
    };
  });
}

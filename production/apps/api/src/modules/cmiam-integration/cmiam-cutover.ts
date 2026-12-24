import { createHash } from "node:crypto";
import type { Database } from "db";
import { sql, type Transaction } from "kysely";
import { ContingencyLimitKey } from "../cmiam-contingency/contingency-limit-key.js";
import { ContingencyPeppers } from "../cmiam-contingency/contingency-peppers.js";

/** O sondador lê o feed P05 a cada 30 s; mais velho que isto, suspensão pode não ter chegado. */
const FEED_MAX_IDADE_MS = 5 * 60_000;

/** Recusas do feed P05 que tiram a pessoa do CMIaM. Senha comprometida não desliga ninguém. */
const RECUSAS_DE_DESLIGAMENTO = [
  "person_suspended",
  "person_disabled",
  "product_access_revoked",
  "link_revoked",
];

/**
 * A virada para `managed` (22/12/2026, como o CMPEX): antes de ligar, a lista de quem perde o
 * acesso, a confirmação escrita dessa lista e a recusa sem material de contingência. Depois de
 * virar, conta sem vínculo não entra (`lerEstadoDeContaGerida`) e não há volta pela tela.
 *
 * O acesso de emergência é por pessoa e vem ANTES (R17 em `preparing`): o relatório diz quem está
 * sem material, e administrador vinculado sem material impede a virada.
 */
export interface ContaSemAcesso {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface RelatorioDaVirada {
  ativas: number;
  /**
   * Desligadas ou suspensas no CMIaM que ainda entram com a senha local (o login local vale em
   * `preparing`, decisão do dono). Entram em `semAcesso`: é na virada que deixam de entrar.
   */
  desligadasNoCmiam: ContaSemAcesso[];
  semAcesso: ContaSemAcesso[];
  /** Contas ativas vinculadas que não entrariam numa queda do CMIaM. */
  semEmergencia: ContaSemAcesso[];
  /** O que impede a virada. Vazio = pode virar, com a confirmação. */
  pendencias: string[];
  /** A frase que o operador digita. Muda quando a lista muda, e a anterior deixa de valer. */
  confirmacao: string;
}

export async function montarRelatorioDaVirada(
  trx: Transaction<Database>,
  organizationId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<RelatorioDaVirada> {
  const contas = await trx
    .selectFrom("users")
    .select(["id", "name", "email", "role", "status", "is_master_email"])
    .where("organization_id", "=", organizationId)
    .where("status", "in", ["ativo", "convite-pendente"])
    .orderBy("name")
    .orderBy("id")
    .execute();
  const vinculos = await trx
    .selectFrom("iam_account_link")
    .select("local_user_id")
    .where("organization_id", "=", organizationId)
    .where("status", "=", "active")
    .execute();
  const vinculadas = new Set(vinculos.map((v) => v.local_user_id));
  const recusas = await trx
    .selectFrom("iam_refusal_ledger")
    .select("local_user_id")
    .where("organization_id", "=", organizationId)
    .where("refusal_code", "in", RECUSAS_DE_DESLIGAMENTO)
    .where("cleared_at", "is", null)
    .execute();
  const desligadas = new Set(recusas.map((r) => r.local_user_id));
  const agora = new Date();
  const chave = await trx
    .selectFrom("iam_machine_key")
    .select("kid")
    .where("organization_id", "=", organizationId)
    .where("key_class", "=", "contingency")
    .where("revoked_at", "is", null)
    .where("not_before", "<=", agora)
    .where("not_after", ">", agora)
    .executeTakeFirst();

  const pendencias: string[] = [];
  const adminPronto = contas.some(
    (c) =>
      c.role === "org_admin" &&
      c.status === "ativo" &&
      vinculadas.has(c.id) &&
      !desligadas.has(c.id),
  );
  if (!adminPronto) {
    pendencias.push("nenhum administrador ativo está vinculado ao CMIaM (bootstrap-link)");
  }
  if (!contas.some((c) => c.is_master_email && c.status === "ativo")) {
    pendencias.push("contingência: não há conta mestre ativa para a janela de emergência");
  }
  if (!chave) {
    pendencias.push("contingência: falta chave válida da classe 'contingency' (keys add)");
  }
  const peppers = new ContingencyPeppers(env);
  let pepperOk = true;
  try {
    peppers.current();
  } catch {
    pepperOk = false;
    pendencias.push("contingência: pepper ilegível (CMIAM_CONTINGENCY_PEPPER_FILE)");
  }
  try {
    new ContingencyLimitKey(env).carregar();
  } catch {
    pendencias.push(
      "contingência: chave de limite ilegível (CMIAM_CONTINGENCY_LIMIT_KEY_FILE), ninguém entraria na queda",
    );
  }
  const feed = await trx
    .selectFrom("iam_link_state")
    .select("last_feed_at")
    .where("organization_id", "=", organizationId)
    .executeTakeFirst();
  if (!feed?.last_feed_at || agora.getTime() - +new Date(feed.last_feed_at) > FEED_MAX_IDADE_MS) {
    pendencias.push(
      "contingência: o feed de segurança do CMIaM não foi lido nos últimos 5 minutos (suspensões podem faltar)",
    );
  }
  if (!env["CMIAM_PROBE_BASE_URL"]?.trim()) {
    pendencias.push("contingência: CMIAM_PROBE_BASE_URL ausente, ela não abriria sozinha");
  }

  const comEmergencia = pepperOk
    ? await contasComMaterial(trx, organizationId, peppers, agora)
    : new Set<string>();
  const resumida = (c: (typeof contas)[number]): ContaSemAcesso => ({
    id: c.id,
    name: c.name,
    email: c.email,
    role: c.role,
  });
  const semEmergencia = contas
    .filter((c) => c.status === "ativo" && vinculadas.has(c.id) && !comEmergencia.has(c.id))
    .map(resumida);
  const adminsSemMaterial = semEmergencia.filter((c) => c.role === "org_admin");
  if (adminsSemMaterial.length > 0) {
    pendencias.push(
      "contingência: administrador sem material de emergência: " +
        adminsSemMaterial.map((c) => c.email).join(", ") +
        " (a pessoa entra uma vez no CMIaM; quem não deve entrar é desativado ou desvinculado)",
    );
  }

  const desligadasNoCmiam = contas.filter((c) => desligadas.has(c.id)).map(resumida);
  const semAcesso = contas
    .filter((c) => !vinculadas.has(c.id) || desligadas.has(c.id))
    .map(resumida);
  const resumo = createHash("sha256")
    .update(
      semAcesso
        .map((c) => c.id)
        .sort()
        .join(","),
    )
    .digest("hex")
    .slice(0, 8);
  return {
    ativas: contas.length,
    desligadasNoCmiam,
    semAcesso,
    semEmergencia,
    pendencias,
    confirmacao: `SEM ACESSO: ${semAcesso.length} (${resumo})`,
  };
}

/**
 * Quem entraria na queda, pelas mesmas condições do login de contingência: verificador não vencido,
 * de época atual, com pepper que este servidor tem, sem recusa vigente e, se a conta exige segundo
 * fator, com ao menos um código da época ainda não usado.
 */
async function contasComMaterial(
  trx: Transaction<Database>,
  organizationId: string,
  peppers: ContingencyPeppers,
  agora: Date,
): Promise<Set<string>> {
  const linhas = await sql<{ local_user_id: string; pepper_id: string }>`
    select c.local_user_id, c.pepper_id
      from iam_contingency_credential c
      join iam_account_link l
        on l.organization_id = c.organization_id and l.local_user_id = c.local_user_id
     where c.organization_id = ${organizationId}
       and l.status = 'active'
       and c.expires_at > ${agora.toISOString()}
       and c.identity_epoch >= coalesce(l.last_known_epoch, 0)
       and not exists (
         select 1 from iam_refusal_ledger r
          where r.organization_id = c.organization_id and r.local_user_id = c.local_user_id
            and r.cleared_at is null and r.identity_epoch >= coalesce(l.last_known_epoch, 0))
       and (not c.mfa_required or exists (
         select 1 from iam_contingency_code k
          where k.organization_id = c.organization_id and k.local_user_id = c.local_user_id
            and k.used_at is null
            and k.identity_epoch >= coalesce(l.last_known_epoch, 0)))
  `.execute(trx);
  return new Set(
    linhas.rows.filter((r) => peppers.byId(r.pepper_id) !== null).map((r) => r.local_user_id),
  );
}

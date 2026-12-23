import { createHash } from "node:crypto";
import type { Database } from "db";
import type { Transaction } from "kysely";
import { ContingencyPeppers } from "../cmiam-contingency/contingency-peppers.js";

/**
 * A virada para `managed` (22/12/2026, como o CMPEX): antes de ligar, a lista de quem perde o
 * acesso, a confirmação escrita dessa lista e a recusa sem material de contingência. Depois de
 * virar, conta sem vínculo não entra (`lerEstadoDeContaGerida`) e não há volta pela tela.
 *
 * O verificador por pessoa (R17) NÃO é exigido aqui: o contrato do CMIaM (§4.1) só o entrega ao
 * CMCRM já em `managed`. O que se exige é o que o produto precisa ter para recebê-lo e para a
 * emergência pelo servidor.
 */
export interface ContaSemAcesso {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface RelatorioDaVirada {
  ativas: number;
  semAcesso: ContaSemAcesso[];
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
  if (!contas.some((c) => c.role === "org_admin" && c.status === "ativo" && vinculadas.has(c.id))) {
    pendencias.push("nenhum administrador ativo está vinculado ao CMIaM (bootstrap-link)");
  }
  if (!contas.some((c) => c.is_master_email && c.status === "ativo")) {
    pendencias.push("contingência: não há conta mestre ativa para a janela de emergência");
  }
  if (!chave) {
    pendencias.push("contingência: falta chave válida da classe 'contingency' (keys add)");
  }
  try {
    new ContingencyPeppers(env).current();
  } catch {
    pendencias.push("contingência: pepper ilegível (CMIAM_CONTINGENCY_PEPPER_FILE)");
  }
  if (!env["CMIAM_PROBE_BASE_URL"]?.trim()) {
    pendencias.push("contingência: CMIAM_PROBE_BASE_URL ausente, ela não abriria sozinha");
  }

  const semAcesso = contas
    .filter((c) => !vinculadas.has(c.id))
    .map((c) => ({ id: c.id, name: c.name, email: c.email, role: c.role }));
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
    semAcesso,
    pendencias,
    confirmacao: `SEM ACESSO: ${semAcesso.length} (${resumo})`,
  };
}

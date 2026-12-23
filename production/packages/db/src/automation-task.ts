/**
 * Tarefa de automação: quem a recebe e o texto dela com dado do registro. Vive em `db` porque a API
 * (prévia do "testar com um registro") e o worker (execução) precisam do MESMO resultado.
 *
 * O modelo gravado é o texto com "peças": `\uE000empresa\uE001`. Os marcadores são da área de uso
 * privado do Unicode, que ninguém digita; a tela mostra a peça, nunca o marcador. A troca é feita
 * numa passada só, sobre o modelo: o que vem do registro nunca é reinterpretado.
 */
import { sql, type Transaction } from "kysely";
import type { Database } from "./types.js";

export type EntidadeDaTarefa = "company" | "person" | "lead" | "opportunity";

export type Peca = "empresa" | "negocio" | "valor" | "vertical" | "responsavel";

/** Lista fechada do que pode entrar no texto, por entidade que dispara a regra. */
export const PECAS_DA_TAREFA: Record<EntidadeDaTarefa, readonly Peca[]> = {
  opportunity: ["empresa", "negocio", "valor", "vertical", "responsavel"],
  company: ["empresa", "responsavel"],
  person: ["empresa", "responsavel"],
  lead: ["responsavel"],
};

const PECA_VAZIA: Record<Peca, string> = {
  empresa: "sem empresa",
  negocio: "sem negócio",
  valor: "sem valor",
  vertical: "sem vertical",
  responsavel: "sem responsável",
};

const SEM_ACESSO = "não disponível";

const MARCA = /\uE000([a-z]+)\uE001/g;

export const temPeca = (texto: string): boolean => /[\uE000\uE001]/.test(texto);

/** `false` quando há marcador solto ou peça fora da lista da entidade. */
export function textoDeTarefaValido(texto: string, entidade: EntidadeDaTarefa): boolean {
  const permitidas: readonly string[] = PECAS_DA_TAREFA[entidade];
  let desconhecida = false;
  const resto = texto.replace(MARCA, (_, peca: string) => {
    desconhecida ||= !permitidas.includes(peca);
    return "";
  });
  return !desconhecida && !temPeca(resto);
}

export function montarTextoDaTarefa(
  modelo: string,
  valores: Partial<Record<Peca, string>>,
): string {
  return modelo.replace(MARCA, (_, peca: Peca) => valores[peca] ?? SEM_ACESSO);
}

/** Tabela de cada entidade que dispara automação. */
const TABELA = {
  company: "companies",
  person: "people",
  lead: "leads",
  opportunity: "opportunities",
} as const;

/**
 * CRM-AU. Quem recebe a tarefa de automação: 1) o DONO (`owner_user_id`) da entidade que disparou,
 * se ativo; 2) sem dono (ou dono desligado), a regra do CRM-B3: o CRIADOR do registro (ator do
 * `insert` mais antigo em `audit_log`), se ativo na organização; 3) senão o `org_admin` ativo mais
 * antigo (`created_at`, desempate por `id`); 4) nenhum: `null` (tarefa sem responsável, nada inventado).
 */
export async function resolveTaskAssignee(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: string,
  entityId: string,
): Promise<string | null> {
  const table = TABELA[entityType as EntidadeDaTarefa];
  if (table) {
    const row = await trx
      .selectFrom(table)
      .select("owner_user_id as ownerUserId")
      .where("id", "=", entityId)
      .executeTakeFirst();
    if (row?.ownerUserId) {
      const owner = await trx
        .selectFrom("users")
        .select("id")
        .where("id", "=", row.ownerUserId)
        .where("organization_id", "=", organizationId)
        .where("status", "=", "ativo")
        .executeTakeFirst();
      if (owner) return owner.id;
    }
    const insert = await trx
      .selectFrom("audit_log")
      .select("actor_user_id as actorUserId")
      .where("entity_table", "=", table)
      .where("entity_id", "=", entityId)
      .where("action", "=", "insert")
      .where("actor_user_id", "is not", null)
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .limit(1)
      .executeTakeFirst();
    if (insert?.actorUserId) {
      const creator = await trx
        .selectFrom("users")
        .select("id")
        .where("id", "=", insert.actorUserId)
        .where("organization_id", "=", organizationId)
        .where("status", "=", "ativo")
        .executeTakeFirst();
      if (creator) return creator.id;
    }
  }
  const admin = await trx
    .selectFrom("users")
    .select("id")
    .where("organization_id", "=", organizationId)
    .where("role", "=", "org_admin")
    .where("status", "=", "ativo")
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .limit(1)
    .executeTakeFirst();
  return admin?.id ?? null;
}

/**
 * Quem recebe a tarefa pode ler o registro que a disparou? Mesmo recorte das telas
 * (`apps/api`, `permissions/row-scope.ts` e `opportunity-scope.ts`; MANTENHA EM SINCRONIA).
 */
async function podeLer(
  trx: Transaction<Database>,
  userId: string,
  entidade: EntidadeDaTarefa,
  registro: { ownerUserId: string | null; presalesUserId?: string | null },
): Promise<boolean> {
  const user = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select([
      "users.role",
      "permission_profiles.slug as slug",
      "permission_profiles.data_scope as dataScope",
    ])
    .where("users.id", "=", userId)
    .executeTakeFirst();
  if (!user) return false;
  if (user.role === "org_admin" || registro.ownerUserId === userId) return true;
  const soOsProprios = user.slug === "executivo-comercial" || user.slug === "visualizador";
  if (entidade === "company" || entidade === "person") return !soOsProprios;
  if (soOsProprios) return false;
  if (user.slug === "gestor-comercial") {
    if (!registro.ownerUserId) return false;
    const daEquipe = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", registro.ownerUserId)
      .where(sql<boolean>`team_id in (select id from teams where manager_user_id = ${userId})`)
      .executeTakeFirst();
    return Boolean(daEquipe);
  }
  if (user.slug === "pre-vendas") {
    return entidade === "opportunity" && registro.presalesUserId === userId;
  }
  return user.dataScope === "legacy";
}

interface Lido {
  ownerUserId: string | null;
  presalesUserId?: string | null;
  valores: Partial<Record<Peca, string | null>>;
}

function dinheiro(valor: unknown, moeda: string | null): string | null {
  // 0 é o padrão da coluna: valor ainda não informado
  if (valor === null || valor === undefined || Number(valor) === 0) return null;
  return Number(valor).toLocaleString("pt-BR", { style: "currency", currency: moeda || "BRL" });
}

async function lerRegistro(
  trx: Transaction<Database>,
  entidade: EntidadeDaTarefa,
  id: string,
): Promise<Lido | null> {
  if (entidade === "opportunity") {
    const row = await trx
      .selectFrom("opportunities")
      .leftJoin("companies", "companies.id", "opportunities.company_id")
      .leftJoin("verticals", "verticals.id", "opportunities.vertical_id")
      .select([
        "opportunities.owner_user_id as ownerUserId",
        "opportunities.presales_user_id as presalesUserId",
        "opportunities.name as negocio",
        "opportunities.value as valor",
        "opportunities.currency as moeda",
        "companies.name as empresa",
        "verticals.name as vertical",
      ])
      .where("opportunities.id", "=", id)
      .executeTakeFirst();
    if (!row) return null;
    const { ownerUserId, presalesUserId, negocio, empresa, vertical } = row;
    const valor = dinheiro(row.valor, row.moeda);
    return { ownerUserId, presalesUserId, valores: { negocio, empresa, vertical, valor } };
  }
  if (entidade === "company") {
    const row = await trx
      .selectFrom("companies")
      .select(["owner_user_id as ownerUserId", "name"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row ? { ownerUserId: row.ownerUserId, valores: { empresa: row.name } } : null;
  }
  if (entidade === "person") {
    const row = await trx
      .selectFrom("people")
      .select("owner_user_id as ownerUserId")
      .where("id", "=", id)
      .executeTakeFirst();
    if (!row) return null;
    const vinculo = await trx
      .selectFrom("company_people")
      .innerJoin("companies", "companies.id", "company_people.company_id")
      .select("companies.name")
      .where("company_people.person_id", "=", id)
      .where("company_people.is_current", "=", true)
      .orderBy("company_people.created_at", "desc")
      .limit(1)
      .executeTakeFirst();
    return { ownerUserId: row.ownerUserId, valores: { empresa: vinculo?.name ?? null } };
  }
  const row = await trx
    .selectFrom("leads")
    .select("owner_user_id as ownerUserId")
    .where("id", "=", id)
    .executeTakeFirst();
  return row ? { ownerUserId: row.ownerUserId, valores: {} } : null;
}

/** Texto de registro entra como texto de uma linha, sem marcador e com tamanho limitado. */
const limpar = (valor: string): string =>
  valor
    .replace(/[\p{Cc}\uE000\uE001]+/gu, " ")
    .trim()
    .slice(0, 200);

/** Valor de cada peça para quem vai ler; `{}` (tudo "não disponível") se não puder ler o registro. */
export async function lerPecasDaTarefa(
  trx: Transaction<Database>,
  entidade: EntidadeDaTarefa,
  entityId: string,
  leitorUserId: string | null,
): Promise<Partial<Record<Peca, string>>> {
  const registro = await lerRegistro(trx, entidade, entityId);
  if (!registro || !leitorUserId) return {};
  if (!(await podeLer(trx, leitorUserId, entidade, registro))) return {};
  if (registro.ownerUserId) {
    const dono = await trx
      .selectFrom("users")
      .select("name")
      .where("id", "=", registro.ownerUserId)
      .executeTakeFirst();
    registro.valores.responsavel = dono?.name ?? null;
  }
  return Object.fromEntries(
    PECAS_DA_TAREFA[entidade].map((peca) => [
      peca,
      limpar(registro.valores[peca] ?? "") || PECA_VAZIA[peca],
    ]),
  );
}

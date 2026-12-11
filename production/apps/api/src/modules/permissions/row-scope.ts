import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "db";
import { perfilComercialPodeAtribuir } from "../opportunities/perfis-que-atribuem.js";

/**
 * CRM-B (dono, 06/12/2026) — escopo de LINHAS por perfil: o Executivo Comercial e o Visualizador
 * veem e editam só os PRÓPRIOS registros (resposta "Só vê o seu"), inclusive empresas e pessoas.
 * Antes, o ramo por slug devolvia `null` ("vê a organização inteira") nos serviços de linha.
 *
 * Fonte ÚNICA do conjunto de slugs: cada serviço continua tendo o seu predicado por entidade
 * (o campo de dono muda: `owner_user_id`, `assignee_user_id`, `created_by_user_id`...), mas a
 * decisão "este perfil só enxerga o que é seu" vive aqui, para nenhum serviço novo esquecê-la.
 * Gestor, Diretor, Pré-vendas e `org_admin` NÃO mudam (cada serviço trata os seus ramos antes).
 * A cópia do Temporal (`infra/temporal/src/ai/copilot-scoped-tools.ts`) segue em sincronia.
 */
export const OWN_ROWS_PROFILE_SLUGS: readonly string[] = ["executivo-comercial", "visualizador"];

/** `true` quando o perfil do viewer só enxerga os próprios registros por decisão do dono. */
export function isOwnRowsProfile(viewer: {
  role?: string | null;
  profileSlug: string | null;
}): boolean {
  if (viewer.role === "org_admin") return false;
  return viewer.profileSlug !== null && OWN_ROWS_PROFILE_SLUGS.includes(viewer.profileSlug);
}

export interface OwnRowsViewer {
  userId: string;
  role: string;
  profileSlug: string | null;
}

/** Resolve o viewer pelo e-mail da sessão (mesma junção usada pelos serviços de linha). */
export async function resolveOwnRowsViewer(
  trx: Transaction<Database>,
  email: string,
): Promise<OwnRowsViewer | null> {
  const row = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select(["users.id", "users.role", "permission_profiles.slug as profileSlug"])
    .where("users.email", "=", email)
    .executeTakeFirst();
  if (!row) return null;
  return { userId: row.id, role: row.role, profileSlug: row.profileSlug ?? null };
}

/**
 * Predicado de dono para `companies`/`people` (que não tinham recorte nenhum): `null` = sem
 * recorte; senão `<tabela>.owner_user_id = <viewer>`. Usuário não encontrado na organização
 * vira `false` (fail-closed), nunca "vê tudo".
 */
export async function resolveOwnerRowCondition(
  trx: Transaction<Database>,
  viewerEmail: string,
  table: "companies" | "people",
): Promise<RawBuilder<boolean> | null> {
  const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
  if (!viewer) return sql<boolean>`false`;
  if (!isOwnRowsProfile(viewer)) return null;
  const column = sql.ref(table + ".owner_user_id");
  return sql<boolean>`${column} = ${viewer.userId}`;
}

/**
 * CRM-L12b (dono, 10/12/2026, corrige o CRM-L12) — predicado de LEITURA de empresa. A `semDono` da
 * lista de Empresas é só um FILTRO opcional (`companies.service.ts`), não um caminho de tela: o
 * caminho da tela até a empresa sem dono é a fila de oportunidades sem dono, e essa fila é dos perfis
 * que atribuem (`perfilComercialPodeAtribuir`: Administrador, Executivo e Gestor comercial). Logo:
 * quem acessa a fila lê a ficha da empresa SEM dono (dono = o viewer OU sem dono); o Visualizador, sem
 * acesso à fila, volta a ler só a PRÓPRIA. Empresa de OUTRA pessoa é 404 para os dois. ESCRITA não usa
 * este predicado: segue `resolveOwnerRowCondition` (só o dono). O `or` vai entre parênteses para
 * não anular os filtros já aplicados ao builder.
 */
export async function resolveCompanyReadCondition(
  trx: Transaction<Database>,
  viewerEmail: string,
): Promise<RawBuilder<boolean> | null> {
  const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
  if (!viewer) return sql<boolean>`false`;
  if (!isOwnRowsProfile(viewer)) return null;
  const column = sql.ref("companies.owner_user_id");
  if (!perfilComercialPodeAtribuir(viewer.role, viewer.profileSlug)) {
    return sql<boolean>`${column} = ${viewer.userId}`;
  }
  return sql<boolean>`(${column} is null or ${column} = ${viewer.userId})`;
}

import "dotenv/config";
import { Client } from "pg";

/**
 * Desativa os tenants efêmeros que a suíte e2e deixa para trás (nada é apagado).
 *
 * F5 do doc 17 (01/09/2026): eram dois lados, Postgres e Keycloak. Sobrou um. O CMCRM guarda a
 * própria credencial desde a F4, o realm saiu do caminho nesta fase, e a metade do script que
 * varria usuários e organizações do Keycloak foi removida junto — não desligada, removida: um
 * caminho que fala com um servidor que ninguém mais mantém volta a rodar no dia em que alguém
 * o chamar sem ler.
 *
 * ## Por que este script existe
 *
 * `POST /organizations/bootstrap` cria uma organização e um administrador no Postgres E no
 * realm do Keycloak. 49 dos specs e2e o chamam, nenhum remove o que criou, e a suíte aponta
 * para a stack de desenvolvimento (`:5173`/`:3000` → `cmcrm` no cmcrm-dedicated-postgres,
 * 127.0.0.1:5648), não para a de teste. O resultado se acumula: em 22/08/2026 o banco tinha
 * 320 organizações para 2 reais, e o realm — que nenhuma limpeza anterior tinha tocado — tinha
 * 3.028 organizações e 3.726 usuários, o lixo de todas as rodadas desde sempre.
 *
 * Das três saídas avaliadas na Fase 4 do doc 21, o dono escolheu esta: aceitar que a sujeira
 * seja criada e removê-la periodicamente. As outras duas — apontar a suíte para a stack de
 * teste, ou dar teardown a cada spec — resolveriam a criação, mas ambas esbarram no Keycloak:
 * a stack de teste não tem realm próprio, e não existe rota de remoção de organização (nem
 * deve existir; o bootstrap já é a única rota sem sessão do produto). O custo desta escolha
 * está registrado e é conhecido: o lixo existe entre duas execuções.
 *
 * ## O critério
 *
 * **Preserva por lista explícita e desativa o complemento.** Nunca por padrão de nome: das 318
 * organizações removidas em 22/08, 18 tinham nome dado por gente ("Painéis doc 21 doc21f1") e
 * nenhuma denylist as pegaria — e uma denylist erra em favor da destruição, bastando um tenant
 * real com nome infeliz. A lista vem por argumento, e uma lista vazia aborta.
 *
 * ## Uso
 *
 *   # ensaio (padrão): mostra o que sairia, não altera nada
 *   pnpm --filter api exec tsx scripts/purge-test-tenants.ts --preserve=<uuid>,<uuid>
 *   # execução
 *   pnpm --filter api exec tsx scripts/purge-test-tenants.ts --preserve=<uuid>,<uuid> --apply
 *
 * É idempotente: rodar de novo não desativa nada outra vez. Não há mais timer: execução é manual.
 */

interface Alvo {
  id: string;
  name: string;
}

function parseArgs(): { preserve: string[]; apply: boolean } {
  const preserveArg = process.argv.find((a) => a.startsWith("--preserve="));
  const preserve = (preserveArg?.slice("--preserve=".length) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  /**
   * TRAVA 0, e a mais importante: sem lista de preservação o complemento é o banco inteiro.
   * Um erro de digitação no nome do argumento não pode significar "apague tudo".
   */
  if (preserve.length === 0) {
    throw new Error(
      "ABORTADO: --preserve=<uuid>[,<uuid>…] é obrigatório e não pode ser vazio — sem lista de " +
        "preservação, o complemento a remover seria o banco inteiro.",
    );
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const id of preserve) {
    if (!uuid.test(id)) throw new Error(`ABORTADO: '${id}' não é um UUID de organização`);
  }
  return { preserve, apply: process.argv.includes("--apply") };
}

async function purgarPostgres(
  client: Client,
  preserve: string[],
  apply: boolean,
): Promise<{ alvos: Alvo[]; emailsPreservados: string[] }> {
  const { rows: existentes } = await client.query<{ id: string }>(
    "select id from organizations where id = any($1::uuid[])",
    [preserve],
  );
  /**
   * TRAVA 1: toda organização da lista tem de existir. Um id errado (colado torto, de outro
   * ambiente) faria o script "preservar" algo que não está lá e remover o que deveria ficar.
   */
  if (existentes.length !== preserve.length) {
    const achados = new Set(existentes.map((r) => r.id));
    throw new Error(
      `ABORTADO: ${preserve.filter((id) => !achados.has(id)).join(", ")} não existe(m) neste banco`,
    );
  }

  const { rows: alvos } = await client.query<Alvo>(
    "select id, name from organizations where not (id = any($1::uuid[])) order by name",
    [preserve],
  );
  const { rows: emails } = await client.query<{ email: string }>(
    "select email from users where organization_id = any($1::uuid[]) order by email",
    [preserve],
  );
  const emailsPreservados = emails.map((r) => r.email);

  console.log(
    `[postgres] preservar: ${preserve.length} organização(ões), ${emailsPreservados.length} usuário(s)`,
  );
  console.log(`[postgres] desativar: ${alvos.length} organização(ões)`);
  if (alvos.length === 0) {
    console.log("[postgres] nada a fazer");
    return { alvos, emailsPreservados };
  }
  if (!apply) {
    for (const a of alvos.slice(0, 10)) console.log(`             - ${a.name}`);
    if (alvos.length > 10) console.log(`             … e mais ${alvos.length - 10}`);
    return { alvos, emailsPreservados };
  }

  const antes = await contarTudo(client);
  /**
   * Nada é apagado (decisão do dono, 14/12/2026: ninguém apaga trilha). A organização de teste
   * é DESATIVADA: nenhum usuário dela entra, sessões revogadas, retenção desligada. Apagar a
   * organização levava por cascata os pedidos de titular e zerava o autor na trilha.
   */
  await client.query("begin");
  let usuarios = 0;
  for (const alvo of alvos) {
    // RLS forçado: sem o contexto do tenant o UPDATE afeta zero linha e não levanta erro.
    await client.query("select set_config('app.current_org_id', $1, true)", [alvo.id]);
    const r = await client.query(
      `update users set status = 'inativo', deactivated_at = now()
        where organization_id = $1 and status in ('ativo', 'convite-pendente')`,
      [alvo.id],
    );
    usuarios += r.rowCount ?? 0;
    await client.query(
      `update user_sessions set revoked_at = now(), revoked_reason = 'organizacao de teste desativada'
        where organization_id = $1 and revoked_at is null`,
      [alvo.id],
    );
    await client.query(
      "update data_retention_policies set enabled = false where organization_id = $1 and enabled",
      [alvo.id],
    );
  }
  await client.query("commit");
  console.log(`[postgres] ${alvos.length} organização(ões) desativada(s), ${usuarios} usuário(s)`);

  const depois = await contarTudo(client);
  if (depois < antes) {
    throw new Error(`ABORTADO: o audit_log perdeu linhas (${antes} -> ${depois}).`);
  }
  console.log(`[postgres] audit_log: ${antes} -> ${depois} linha(s)`);
  return { alvos, emailsPreservados };
}

async function contarTudo(client: Client): Promise<number> {
  const { rows } = await client.query<{ n: string }>("select count(*)::text as n from audit_log");
  return Number(rows[0]?.n ?? 0);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`ABORTADO: ${name} ausente no ambiente`);
  return value;
}

async function main(): Promise<void> {
  const { preserve, apply } = parseArgs();
  console.log(
    apply ? "=== EXECUÇÃO (--apply) ===" : "=== ENSAIO (sem --apply, nada é alterado) ===",
  );

  const connectionString = requireEnv("MIGRATOR_DATABASE_URL");
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await purgarPostgres(client, preserve, apply);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

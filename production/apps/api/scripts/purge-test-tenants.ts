import "dotenv/config";
import { Client } from "pg";
import { AdminClient, getAdminToken } from "infra-keycloak";

/**
 * Purga dos tenants efêmeros que a suíte e2e deixa para trás — nos DOIS lados, Postgres e
 * Keycloak.
 *
 * ## Por que este script existe
 *
 * `POST /organizations/bootstrap` cria uma organização e um administrador no Postgres E no
 * realm do Keycloak. 49 dos specs e2e o chamam, nenhum remove o que criou, e a suíte aponta
 * para a stack de desenvolvimento (`:5173`/`:3000` → `cmcrm_prod` na 5545), não para a de
 * teste. O resultado se acumula: em 22/08/2026 o banco tinha 320 organizações para 2 reais, e
 * o realm — que nenhuma limpeza anterior tinha tocado — tinha 3.028 organizações e 3.726
 * usuários, o lixo de todas as rodadas desde sempre.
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
 * **Preserva por lista explícita e apaga o complemento.** Nunca por padrão de nome: das 318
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
 * É idempotente: rodar de novo sobre um banco já limpo remove zero linhas e zero usuários.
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
  console.log(`[postgres] remover:   ${alvos.length} organização(ões)`);
  if (alvos.length === 0) {
    console.log("[postgres] nada a fazer");
    return { alvos, emailsPreservados };
  }
  if (!apply) {
    for (const a of alvos.slice(0, 10)) console.log(`             - ${a.name}`);
    if (alvos.length > 10) console.log(`             … e mais ${alvos.length - 10}`);
    return { alvos, emailsPreservados };
  }

  const trilhaAntes = await contar(client, "audit_log", preserve);

  /**
   * Fase A — a trilha das organizações que saem, ANTES de removê-las, seguida de
   * `vacuum (full, analyze)`.
   *
   * Não é otimização prematura: `audit_log.actor_user_id` referencia `users` e não tem índice.
   * Cada usuário removido em cascata força uma varredura sequencial da `audit_log` inteira, e
   * as linhas continuam FISICAMENTE na tabela até um `vacuum` — apagá-las na mesma transação
   * não adianta, e `vacuum` não roda dentro de transação. Medido em 21/08/2026: 17+ minutos
   * sem terminar numa transação única, contra 2m45s com a separação.
   */
  await client.query("begin");
  const faseA = await client.query(
    "delete from audit_log where not (organization_id = any($1::uuid[]))",
    [preserve],
  );
  await assertTrilhaIntacta(client, preserve, trilhaAntes, "fase A");
  await client.query("commit");
  console.log(`[postgres] fase A: ${faseA.rowCount} linha(s) de auditoria das removidas`);
  await client.query("vacuum (full, analyze) audit_log");

  // Fase B — as organizações. As 67 tabelas com `organization_id` saem por `on delete cascade`.
  await client.query("begin");
  const faseB = await client.query("delete from organizations where not (id = any($1::uuid[]))", [
    preserve,
  ]);
  /**
   * TRAVA 2: sob `force row level security` um `delete` sem contexto de tenant afeta zero linha
   * e retorna SEM ERRO — indistinguível de sucesso. Conferir a contagem afetada é o que separa
   * os dois casos, e é por isso que ela é comparada com o alvo materializado antes.
   */
  if (faseB.rowCount !== alvos.length) {
    await client.query("rollback");
    throw new Error(
      `ABORTADO: o delete afetou ${faseB.rowCount} organização(ões), esperado ${alvos.length} — ` +
        "sob RLS forçada um delete silencioso não levanta erro; nada foi gravado.",
    );
  }
  await assertPreservadosVivos(client, preserve);
  await client.query("commit");
  console.log(`[postgres] fase B: ${faseB.rowCount} organização(ões) e tudo que pendia delas`);

  /**
   * Fase C — a auditoria que a PRÓPRIA remoção gerou. Os triggers `audit_log_capture` gravam
   * cada `delete` em cascata; em 22/08 foram 16.507 linhas, todas apontando para organizações
   * que deixaram de existir no mesmo instante. Auditoria de organização inexistente não audita
   * nada, e o registro de que a purga aconteceu vive no log da execução, não nelas.
   */
  await client.query("begin");
  const faseC = await client.query(
    "delete from audit_log where not (organization_id = any($1::uuid[]))",
    [preserve],
  );
  await assertTrilhaIntacta(client, preserve, trilhaAntes, "fase C");
  await client.query("commit");
  console.log(
    `[postgres] fase C: ${faseC.rowCount} linha(s) de auditoria gerada pela própria remoção`,
  );

  // `vacuum (analyze)` e nunca `vacuum full` no banco inteiro: o full exige lock exclusivo e
  // reescreve cada tabela — inaceitável num banco que pode estar servindo a aplicação.
  await client.query("vacuum (analyze)");
  console.log("[postgres] vacuum (analyze) concluído");
  return { alvos, emailsPreservados };
}

async function contar(client: Client, tabela: "audit_log", preserve: string[]): Promise<number> {
  const { rows } = await client.query<{ n: string }>(
    `select count(*)::text as n from ${tabela} where organization_id = any($1::uuid[])`,
    [preserve],
  );
  return Number(rows[0]?.n ?? 0);
}

async function assertTrilhaIntacta(
  client: Client,
  preserve: string[],
  esperado: number,
  fase: string,
): Promise<void> {
  const agora = await contar(client, "audit_log", preserve);
  if (agora !== esperado) {
    await client.query("rollback");
    throw new Error(
      `ABORTADO na ${fase}: a trilha dos preservados tinha ${esperado} linhas e ficou com ${agora} — ` +
        "auditoria de tenant preservado não sai em limpeza nenhuma; nada foi gravado.",
    );
  }
}

async function assertPreservadosVivos(client: Client, preserve: string[]): Promise<void> {
  const { rows } = await client.query<{ id: string; usuarios: string }>(
    `select o.id, (select count(*)::text from users u where u.organization_id = o.id) as usuarios
       from organizations o where o.id = any($1::uuid[])`,
    [preserve],
  );
  if (rows.length !== preserve.length) {
    await client.query("rollback");
    throw new Error(
      `ABORTADO: sobraram ${rows.length} das ${preserve.length} organizações preservadas`,
    );
  }
  for (const row of rows) {
    if (Number(row.usuarios) === 0) {
      await client.query("rollback");
      throw new Error(
        `ABORTADO: a organização preservada ${row.id} ficou sem usuário — a conta que a suíte ` +
          "dirige vive num tenant preservado; sem ela a limpeza quebra o ambiente em vez de arrumá-lo.",
      );
    }
  }
}

async function purgarKeycloak(
  preserve: string[],
  emailsPreservados: string[],
  apply: boolean,
): Promise<void> {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");

  /**
   * O token de admin é renovado a cada `RENOVAR_A_CADA` operações.
   *
   * A primeira versão pegava UM token e o usava até o fim. Funciona para as dezenas de chamadas
   * de um bootstrap; não funciona aqui: a purga de 22/08 fez 6.749 chamadas, o token do realm
   * `master` expirou no meio (padrão: 60s de vida) e a Admin API passou a responder `401` —
   * depois de já ter removido os 3.723 usuários. Como `AdminClient.request()` devolve o status
   * em vez de lançar, um 401 não interrompe nada: o laço seguiria até o fim "removendo" tudo
   * sem remover nada, e o relatório final diria 3.026 organizações apagadas. A renovação
   * periódica evita a expiração, e `assertOk` abaixo garante que um 401 que passe assim mesmo
   * pare o script em vez de virar sucesso silencioso.
   */
  const RENOVAR_A_CADA = 200;
  let operacoes = 0;
  let admin = new AdminClient(baseUrl, await novoToken(baseUrl));
  const cliente = async (): Promise<AdminClient> => {
    if (operacoes > 0 && operacoes % RENOVAR_A_CADA === 0) {
      admin = new AdminClient(baseUrl, await novoToken(baseUrl));
    }
    operacoes += 1;
    return admin;
  };

  const { json: usuarios } = await (
    await cliente()
  ).request<Array<{ id: string; username: string; serviceAccountClientId?: string }>>(
    "GET",
    `/admin/realms/${realm}/users?max=100000&briefRepresentation=true`,
  );
  const { json: organizacoes } = await (
    await cliente()
  ).request<Array<{ id: string; name: string; alias: string }>>(
    "GET",
    `/admin/realms/${realm}/organizations?max=100000&briefRepresentation=true`,
  );
  if (!usuarios || !organizacoes)
    throw new Error("ABORTADO: Admin API não devolveu o inventário do realm");

  /**
   * A lista de preservação do realm é DERIVADA do Postgres: preserva quem tem conta num tenant
   * preservado. Manter uma segunda lista à mão seria uma segunda chance de errar.
   *
   * Contas de serviço nunca entram no escopo. Na prática a Admin API não as devolve em
   * `/users`, mas a exclusão é explícita porque depender de um comportamento não documentado
   * para não apagar a credencial da própria aplicação seria uma aposta ruim.
   */
  const preservarUsuario = new Set(emailsPreservados.map((e) => e.toLowerCase()));
  const alvosUsuario = usuarios.filter(
    (u) => !u.serviceAccountClientId && !preservarUsuario.has((u.username ?? "").toLowerCase()),
  );
  const preservarOrg = new Set(preserve);
  const alvosOrg = organizacoes.filter((o) => !preservarOrg.has(o.alias));

  console.log(
    `[keycloak] realm ${realm}: ${usuarios.length} usuário(s), ${organizacoes.length} organização(ões)`,
  );
  console.log(
    `[keycloak] preservar: ${usuarios.length - alvosUsuario.length} usuário(s), ${organizacoes.length - alvosOrg.length} organização(ões)`,
  );
  console.log(
    `[keycloak] remover:   ${alvosUsuario.length} usuário(s), ${alvosOrg.length} organização(ões)`,
  );

  /**
   * TRAVA 3: se nenhum usuário preservado for encontrado no realm, a derivação falhou (e-mail
   * divergente entre Postgres e Keycloak, realm errado) e o complemento seria o realm inteiro —
   * incluindo a conta que a suíte usa para logar.
   */
  const encontrados = usuarios.length - alvosUsuario.length;
  if (encontrados === 0) {
    throw new Error(
      `ABORTADO: nenhum dos ${emailsPreservados.length} usuário(s) preservado(s) foi encontrado no ` +
        `realm ${realm} — a lista não bate com este realm e o complemento seria o realm inteiro.`,
    );
  }
  if (!apply) return;

  let removidos = 0;
  for (const u of alvosUsuario) {
    const { status } = await (
      await cliente()
    ).request("DELETE", `/admin/realms/${realm}/users/${u.id}`);
    assertOk(status, `usuário ${u.username}`);
    removidos += 1;
    if (removidos % 250 === 0)
      console.log(`[keycloak] ${removidos}/${alvosUsuario.length} usuários`);
  }
  console.log(`[keycloak] ${removidos} usuário(s) removido(s)`);

  let removidasOrgs = 0;
  for (const o of alvosOrg) {
    const { status } = await (
      await cliente()
    ).request("DELETE", `/admin/realms/${realm}/organizations/${o.id}`);
    assertOk(status, `organização ${o.name}`);
    removidasOrgs += 1;
    if (removidasOrgs % 250 === 0)
      console.log(`[keycloak] ${removidasOrgs}/${alvosOrg.length} organizações`);
  }
  console.log(`[keycloak] ${removidasOrgs} organização(ões) removida(s)`);

  const conferencia = await cliente();
  const { json: usuariosDepois } = await conferencia.request<Array<{ id: string }>>(
    "GET",
    `/admin/realms/${realm}/users?max=100000&briefRepresentation=true`,
  );
  const { json: orgsDepois } = await conferencia.request<Array<{ id: string }>>(
    "GET",
    `/admin/realms/${realm}/organizations?max=100000&briefRepresentation=true`,
  );
  console.log(
    `[keycloak] restante no realm: ${usuariosDepois?.length ?? "?"} usuário(s), ${orgsDepois?.length ?? "?"} organização(ões)`,
  );
}

async function novoToken(baseUrl: string): Promise<string> {
  return getAdminToken({
    baseUrl,
    adminUsername: requireEnv("KEYCLOAK_ADMIN_USER"),
    adminPassword: requireEnv("KEYCLOAK_ADMIN_PASSWORD"),
  });
}

/**
 * `AdminClient.request()` devolve `{ status }` em vez de lançar — deliberado, porque vários
 * chamadores tratam 404 como "não existe". Numa remoção em massa esse contrato é perigoso:
 * sem esta verificação, uma resposta de erro conta como sucesso e o relatório final mente.
 */
function assertOk(status: number, o: string): void {
  if (status >= 400 && status !== 404) {
    throw new Error(
      `ABORTADO: Admin API respondeu ${status} ao remover ${o} — nada mais será removido`,
    );
  }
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
  let emailsPreservados: string[];
  try {
    ({ emailsPreservados } = await purgarPostgres(client, preserve, apply));
  } finally {
    await client.end();
  }
  await purgarKeycloak(preserve, emailsPreservados, apply);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

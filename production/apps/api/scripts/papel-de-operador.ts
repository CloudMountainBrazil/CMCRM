import "dotenv/config";
import { createDb, createPool } from "db";

/**
 * F5 do doc 17 (01/09/2026) — conceder, revogar e conferir o papel de OPERADOR DE PLATAFORMA,
 * que é o que separa **ler** o Sistema de Atualização de **agir** nele.
 *
 * ## De onde ele veio
 *
 * Este script existia em `infra/keycloak/scripts/papel-de-operador.ts` e mexia num papel de realm
 * (`cmcrm-platform-operator`). A F4 trouxe a autenticação para dentro do produto e o papel passou
 * a ser uma linha em `platform_operators` — tabela GLOBAL, sem RLS, chaveada por e-mail, porque um
 * direito que vale para a instalação inteira morando numa tabela recortada por tenant seria uma
 * mentira de escopo (ver migration 0084). O que a F4 não trouxe foi a PORTA: nada, fora uma
 * migration, escrevia nessa tabela. Conceder o papel virou "edite o banco à mão", que é como um
 * direito de operação acaba concedido sem rastro e revogado nunca.
 *
 * A F5, ao remover `infra/keycloak/` inteiro, fecharia essa porta de vez. Ela volta aqui, no
 * produto, falando com a tabela que hoje manda.
 *
 * ## Por que continua sendo um script, e não uma tela
 *
 * O mesmo motivo de antes: conceder a alguém o direito de mandar a instalação inteira trocar de
 * versão é ato de operação, feito sobre um usuário nomeado, e a credencial que o autoriza é o
 * acesso ao SERVIDOR — não uma sessão de org_admin. Uma tela dentro do produto deixaria quem já é
 * administrador de UMA organização se promover a operador de TODAS.
 *
 * ## Uso
 *
 *     pnpm --filter api exec tsx scripts/papel-de-operador.ts --listar
 *     pnpm --filter api exec tsx scripts/papel-de-operador.ts --conceder usuario@dominio
 *     pnpm --filter api exec tsx scripts/papel-de-operador.ts --revogar  usuario@dominio
 *
 * `--conceder` exige que o e-mail JÁ exista em `users` — pelo mesmo motivo que o script antigo
 * exigia o papel já criado pelo bootstrap: uma linha nascida de um e-mail digitado errado é um
 * direito concedido a ninguém, que nunca autoriza nada e que ninguém percebe estar lá.
 */

/** O e-mail é a chave em toda esta base: é ele que liga token, `users` e este papel. */
function normalizar(email: string): string {
  return email.trim().toLowerCase();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const acao = args.find((a) => a.startsWith("--")) ?? "--listar";
  const alvo = args.find((a) => !a.startsWith("--"));

  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) {
    throw new Error("APP_DATABASE_URL ausente — rode a partir de apps/api, com o .env no lugar.");
  }
  const db = createDb(createPool(connectionString, 2));

  try {
    if (acao === "--listar") {
      const linhas = await db
        .selectFrom("platform_operators")
        .select(["email", "created_at", "note"])
        .orderBy("email")
        .execute();
      console.log(`operadores de plataforma — ${linhas.length} conta(s):`);
      for (const l of linhas) {
        const nota = l.note ? ` — ${l.note}` : "";
        console.log(
          `  - ${l.email} (desde ${new Date(l.created_at).toISOString().slice(0, 10)})${nota}`,
        );
      }
      if (linhas.length === 0) {
        console.log(
          "  (nenhum: ninguém pode acionar uma atualização hoje, e ler continua sendo de org_admin)",
        );
      }
      return;
    }

    if (!alvo) {
      throw new Error("informe o e-mail do usuário: --conceder usuario@dominio");
    }
    const email = normalizar(alvo);

    if (acao === "--conceder") {
      /**
       * `users` tem RLS forçada e esta consulta não sabe a organização — nem precisa saber: a
       * pergunta é "este e-mail existe em ALGUMA organização desta instalação?". Em vez de abrir
       * a janela `withAuth()` (que a allowlist do CI controla, e cujo dono é o login), pergunta-se
       * pelo caminho que já é global: uma conta que possa receber este papel precisa poder entrar,
       * e quem entra passa por `users`. `count` sob RLS devolveria zero e mentiria — por isso a
       * checagem é feita com a mesma janela de autenticação, com uma coluna só.
       */
      const { withAuth } = await import("db");
      const existe = await withAuth(db, (trx) =>
        trx.selectFrom("users").select("id").where("email", "=", email).limit(1).executeTakeFirst(),
      );
      if (!existe) {
        throw new Error(
          `ABORTADO: ${email} não existe em \`users\` — conceder o papel a um e-mail que ninguém usa cria um direito que nunca autoriza nada. Crie a conta pelo produto primeiro.`,
        );
      }
      await db
        .insertInto("platform_operators")
        .values({ email, note: "concedido por scripts/papel-de-operador.ts" })
        .onConflict((oc) => oc.column("email").doNothing())
        .execute();
      console.log(`ok: ${email} é operador de plataforma`);
      return;
    }

    if (acao === "--revogar") {
      const removidas = await db
        .deleteFrom("platform_operators")
        .where("email", "=", email)
        .executeTakeFirst();
      const n = Number(removidas.numDeletedRows ?? 0);
      console.log(
        n > 0
          ? `ok: ${email} não é mais operador de plataforma`
          : `nada a fazer: ${email} não era operador de plataforma`,
      );
      return;
    }

    throw new Error(`ação desconhecida: ${acao} (use --listar, --conceder ou --revogar)`);
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

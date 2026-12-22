import "dotenv/config";
import { randomInt } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, createPool, withAuth, withTenant } from "db";
import {
  POLITICA_PADRAO,
  mensagemDeViolacao,
  violacoesDaPolitica,
  type PoliticaDeSenha,
} from "password-policy";
import { hashPassword } from "../src/modules/auth/password-hash.js";

/**
 * F4 do doc 17 (01/09/2026) — A SENHA DO ADMINISTRADOR MASTER, pela linha de comando.
 *
 * ## Por que este script existe
 *
 * Duas razões, e as duas são estruturais, não conveniência.
 *
 * **A primeira é esta fase.** As contas deste produto nasceram no Keycloak e nenhuma delas tem
 * senha local: `users.password_hash` é nulo em todas até alguém definir a primeira. O item 7 do
 * prompt da F4 é explícito — recriar APENAS o administrador master. Os outros voltam pelo caminho
 * normal (o administrador redefine a senha de cada um, ver `UsersTeamsService.redefinirSenha`), e
 * dar senha a todo mundo de uma vez seria repetir o erro que a F1 evitou no PreSales, onde
 * `ensurePasswordHashes` teria dado a mesma senha aos 28 usuários.
 *
 * **A segunda é permanente.** A recuperação de senha deste produto é administrativa: quem perde a
 * senha fala com quem administra. Se quem perde é o próprio administrador master, não há mais
 * ninguém dentro — este script é a única porta que não depende de outra pessoa já estar autenticada,
 * e por isso ele exige acesso ao SERVIDOR, que é a credencial que o substitui.
 *
 * ## O que ele faz, e o que recusa fazer
 *
 * Define a senha de UM usuário, identificado por e-mail. Valida contra a política REAL da
 * organização dele (não contra o padrão de fábrica, a menos que seja o que estiver valendo),
 * grava no histórico de reuso e derruba as sessões abertas — exatamente o que
 * `AuthService.definirSenha` faria, pelas mesmas razões, sem depender de um servidor no ar.
 *
 * Ele NÃO cria usuário. Se o e-mail não existe em `users`, ele para e diz isso: criar um
 * administrador por fora do produto contornaria as regras que o produto aplica (perfil, equipe,
 * e-mail mestre único por organização).
 *
 * ## Uso
 *
 *     # sorteia uma senha que cumpre a política e a grava em arquivo (600); imprime só o caminho
 *     pnpm --filter api exec tsx scripts/f4-senha-do-master.ts --email=alguem@empresa.com
 *
 *     # define uma senha escolhida (o valor NÃO é ecoado)
 *     pnpm --filter api exec tsx scripts/f4-senha-do-master.ts --email=alguem@empresa.com --senha='...'
 *
 *     # obriga a trocar no primeiro acesso — o padrão quando a senha foi sorteada aqui
 *     ... --forcar-troca
 *     # ...e o contrário, para quem digitou a própria senha
 *     ... --senha='...' --sem-forcar-troca
 *
 * Os três nomes de flag são os mesmos de `scripts/f1-restaurar-administrador-master.ts` no
 * PreSales, de propósito: são as mesmas pessoas operando os três produtos.
 */

interface Argumentos {
  email: string;
  senha?: string;
  forcarTroca: boolean;
}

function lerArgumentos(): Argumentos {
  const argv = process.argv.slice(2);
  const valor = (nome: string): string | undefined => {
    const achado = argv.find((a) => a.startsWith(`--${nome}=`));
    return achado?.slice(nome.length + 3);
  };

  const email = valor("email")?.trim().toLowerCase();
  if (!email) {
    throw new Error(
      "informe --email=<endereço>. Sem ele o script não tem como saber de quem é a senha.",
    );
  }

  const senha = valor("senha");
  /**
   * Senha sorteada nasce com troca obrigatória; senha digitada, não. É a diferença entre "alguém
   * te entregou uma credencial" e "você escolheu a sua" — a mesma distinção que separa o convite
   * do bootstrap dentro do produto. As duas flags existem para inverter cada caso quando preciso.
   */
  const padrao = senha === undefined;
  const forcarTroca = argv.includes("--forcar-troca")
    ? true
    : argv.includes("--sem-forcar-troca")
      ? false
      : padrao;

  return { email, senha, forcarTroca };
}

/**
 * Mesma construção de `UsersTeamsService.senhaTemporaria`: uma classe de cada e o resto do
 * alfabeto, embaralhado por chave aleatória com `randomInt`.
 *
 * Está duplicado aqui, e a duplicação é deliberada: importar o serviço do Nest arrastaria o
 * container de injeção inteiro para dentro de um script que precisa rodar com o servidor
 * DESLIGADO — que é justamente o cenário em que alguém recorre a ele. O que não pode divergir é a
 * REGRA, e ela não diverge: a senha passa por `violacoesDaPolitica` antes de ser usada, a mesma
 * função que a rota chama para recusar.
 */
function sortearSenha(politica: PoliticaDeSenha): string {
  const MAIUSCULAS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const MINUSCULAS = "abcdefghijkmnpqrstuvwxyz";
  const NUMEROS = "23456789";
  const ESPECIAIS = "!@#$%&*+-=?";
  const alfabeto = MAIUSCULAS + MINUSCULAS + NUMEROS + ESPECIAIS;
  const sortear = (conjunto: string): string => conjunto.charAt(randomInt(conjunto.length));

  const comprimento = Math.max(24, politica.comprimento_minimo);
  const caracteres = [
    sortear(MAIUSCULAS),
    sortear(MINUSCULAS),
    sortear(NUMEROS),
    sortear(ESPECIAIS),
  ];
  while (caracteres.length < comprimento) caracteres.push(sortear(alfabeto));

  return caracteres
    .map((caractere) => ({ caractere, chave: randomInt(2 ** 31) }))
    .sort((a, b) => a.chave - b.chave)
    .map((item) => item.caractere)
    .join("");
}

async function principal(): Promise<void> {
  const { email, senha: senhaInformada, forcarTroca } = lerArgumentos();

  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) {
    throw new Error("APP_DATABASE_URL ausente — rode a partir de apps/api, com o .env no lugar.");
  }
  const db = createDb(createPool(connectionString, 2));

  try {
    /**
     * `withAuth()` pela mesma razão que o login: `users` tem RLS forçada, e a organização do
     * e-mail é o que este script precisa DESCOBRIR. É a segunda chamada da função no repositório
     * inteiro — a allowlist do teste `with-auth-allowlist.spec.ts` a inclui nominalmente.
     */
    const candidatos = await withAuth(db, (trx) =>
      trx
        .selectFrom("users")
        .select(["id", "organization_id", "email", "name", "role", "status"])
        .where("email", "=", email)
        .execute(),
    );

    if (candidatos.length === 0) {
      throw new Error(
        `nenhum usuário com o e-mail ${email}. Este script define a senha de quem já existe; ele não cria administrador por fora do produto.`,
      );
    }
    if (candidatos.length > 1) {
      throw new Error(
        `${candidatos.length} usuários com o e-mail ${email}, em organizações diferentes — o login recusaria os dois por ambiguidade. Resolva a duplicidade antes de definir a senha.`,
      );
    }

    const usuario = candidatos[0]!;
    if (usuario.status === "removido") {
      throw new Error(
        `o usuário ${email} está removido: a conta foi anonimizada e não deve voltar por aqui.`,
      );
    }

    // A política REAL da organização — não o padrão de fábrica, a menos que seja o que vale.
    const linha = await withTenant(db, { organizationId: usuario.organization_id }, (trx) =>
      trx
        .selectFrom("password_policies")
        .select([
          "comprimento_minimo",
          "exigir_maiuscula",
          "exigir_minuscula",
          "exigir_numero",
          "exigir_especial",
          "historico_de_reuso",
          "validade_em_dias",
        ])
        .executeTakeFirst(),
    );
    const politica: PoliticaDeSenha = linha ?? POLITICA_PADRAO;

    const senha = senhaInformada ?? sortearSenha(politica);
    const violacoes = violacoesDaPolitica(senha, politica);
    if (violacoes.length > 0) {
      throw new Error(
        `a senha não cumpre a política desta organização. ${mensagemDeViolacao(violacoes)}`,
      );
    }

    const hash = await hashPassword(senha);
    const agora = new Date().toISOString();

    const afetadas = await withTenant(
      db,
      { organizationId: usuario.organization_id },
      async (trx) => {
        const resultado = await trx
          .updateTable("users")
          .set({
            password_hash: hash,
            password_changed_at: agora,
            must_change_password: forcarTroca,
            provisional_used_at: null,
          })
          .where("id", "=", usuario.id)
          .executeTakeFirst();

        if (politica.historico_de_reuso > 0) {
          await trx
            .insertInto("password_history")
            .values({
              organization_id: usuario.organization_id,
              user_id: usuario.id,
              password_hash: hash,
            })
            .execute();
          const excedentes = await trx
            .selectFrom("password_history")
            .select("id")
            .where("user_id", "=", usuario.id)
            .orderBy("created_at", "desc")
            .offset(politica.historico_de_reuso)
            .limit(1000)
            .execute();
          if (excedentes.length > 0) {
            await trx
              .deleteFrom("password_history")
              .where(
                "id",
                "in",
                excedentes.map((e) => e.id),
              )
              .execute();
          }
        } else {
          await trx.deleteFrom("password_history").where("user_id", "=", usuario.id).execute();
        }

        return Number(resultado.numUpdatedRows ?? 0n);
      },
    );

    /**
     * "Sucesso sem efeito" é o modo de falha a impedir aqui, e ele é real: `users` tem RLS
     * FORÇADA, e um UPDATE fora do contexto de tenant afeta ZERO linhas sem erro nenhum — a
     * lição que o PreSales registrou na F1. Conferir a contagem é o que separa "gravou" de
     * "rodou".
     */
    if (afetadas !== 1) {
      throw new Error(
        `o UPDATE afetou ${afetadas} linhas, e devia afetar exatamente 1. Nada foi confirmado — a senha NÃO está valendo.`,
      );
    }

    // Sessões abertas caem: definir uma senha nova para alguém sem derrubar as sessões deixaria
    // a credencial antiga valendo por outro caminho.
    await db
      .updateTable("user_sessions")
      .set({ revoked_at: agora, revoked_reason: "troca-de-senha" })
      .where("user_id", "=", usuario.id)
      .where("revoked_at", "is", null)
      .execute();

    console.log(`Senha definida para ${usuario.name} <${usuario.email}> (${usuario.role}).`);
    console.log(`Organização: ${usuario.organization_id}`);
    console.log(`Troca obrigatória no próximo acesso: ${forcarTroca ? "sim" : "não"}`);
    if (!senhaInformada) {
      // A senha SORTEADA nunca vai para a saída: stdout cai em log de terminal, de CI e de
      // histórico de sessão. Ela vai para um arquivo 600 em diretório 700, e só o caminho é
      // impresso. Quem lê o arquivo, lê com a permissão do servidor — a mesma credencial que
      // este script já exige. Apague o arquivo depois de entregar a senha.
      const pasta = mkdtempSync(join(tmpdir(), "f4-senha-"));
      const caminho = join(pasta, "senha.txt");
      writeFileSync(caminho, `${senha}\n`, { mode: 0o600, flag: "wx" });
      console.log(`\nSenha sorteada gravada em: ${caminho} (permissão 600).`);
      console.log("Leia, entregue por canal seguro e apague o arquivo.\n");
    }
  } finally {
    await db.destroy();
  }
}

principal().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : String(erro));
  process.exitCode = 1;
});

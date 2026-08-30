import "dotenv/config";
import { randomBytes } from "node:crypto";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Fase 13, etapa 2 — leva uma organização e seus administradores do realm `cmcrm` para o realm
 * compartilhado `cloudmountain`, que é o que passa a autenticar os três produtos.
 *
 * Por que um script, e não um clique no console: a migração precisa ser REPETÍVEL (se algo
 * falhar no meio, rodar de novo tem que convergir, não duplicar) e precisa deixar registro do
 * que foi feito. Tudo aqui é idempotente pelos mesmos `ensure*` que o bootstrap usa.
 *
 * O QUE ESTE SCRIPT NÃO FAZ, deliberadamente: copiar a senha. Ela não é copiável — o Keycloak
 * guarda hash, e mesmo que guardasse, mover credencial entre realms por baixo do pano é
 * exatamente o tipo de atalho que não se audita depois. Cada conta migrada nasce com uma senha
 * temporária e a ação obrigatória `UPDATE_PASSWORD`: a pessoa entra uma vez, define a sua, e a
 * temporária morre ali. Foi a decisão do dono em 30/08/2026 para os 32 usuários dos três
 * produtos, e vale igual para estes dois.
 *
 * A senha temporária é gerada aqui e impressa UMA vez, na saída do comando. Ela não vai para o
 * repositório, não vai para o `.env` e não fica em lugar nenhum depois que o terminal fecha —
 * quem roda o script é quem a entrega a quem vai usá-la.
 *
 * Uso:
 *   npm run migra-organizacao-sso
 */

/**
 * A organização real do CMCRM e as contas que a administram, lidas do Postgres (`organizations`
 * e `users`) e do realm `cmcrm` em 30/08/2026 — não inventadas aqui.
 *
 * `alias` é o `organizations.id` do Postgres, e é assim que o Keycloak e o banco se reconhecem
 * (ADR 0004 §3.1). O id INTERNO da Organization no Keycloak é outro, gerado por ele, e muda de
 * realm para realm — por isso o alias é o que precisa ser preservado, e o id interno não.
 */
const ORGANIZACAO = {
  name: "CloudMountain",
  alias: "1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f",
  domains: [{ name: "cloudmountain.com", verified: false }],
};

const CONTAS = [
  { username: "admin@cloudmountain.com", firstName: "Admin", lastName: "CloudMountain" },
  /**
   * Conta de inventário de interface, criada por uma fase anterior. Continua `org_admin` e
   * ativa no Postgres, então migra junto: deixá-la para trás faria o produto ver no banco um
   * administrador que não consegue mais entrar — o pior dos dois mundos.
   */
  { username: "inventario@cmcrm-dev.test", firstName: "Inventário", lastName: "CMCRM" },
];

/**
 * Senha temporária que atende à política do realm (12+ caracteres, sem repetir usuário ou
 * e-mail). Gerada com `randomBytes`, nunca com `Math.random`: é uma credencial, ainda que de
 * vida curta, e uma senha previsível numa janela em que a conta ainda não tem MFA é uma janela
 * de verdade.
 */
function senhaTemporaria(): string {
  return `CM-${randomBytes(12).toString("base64url")}`;
}

async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = process.env.SSO_REALM ?? "cloudmountain";
  const adminUsername = requireEnv("KEYCLOAK_ADMIN_USER");
  const adminPassword = requireEnv("KEYCLOAK_ADMIN_PASSWORD");

  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  const admin = new AdminClient(baseUrl, token);

  const orgInternalId = await admin.ensureOrganization(realm, ORGANIZACAO);
  console.log(`organization ${ORGANIZACAO.name} (alias ${ORGANIZACAO.alias}) ok no realm ${realm}`);

  const criadas: Array<{ usuario: string; senha: string }> = [];

  for (const conta of CONTAS) {
    const jaExistia = await admin.findUserId(realm, conta.username);
    const senha = senhaTemporaria();

    const userId = await admin.ensureUser(realm, {
      username: conta.username,
      email: conta.username,
      enabled: true,
      emailVerified: true,
      firstName: conta.firstName,
      lastName: conta.lastName,
      /**
       * `temporary: true` é o que faz o Keycloak exigir a troca no primeiro acesso, e
       * `UPDATE_PASSWORD` deixa a exigência explícita no perfil da conta em vez de implícita
       * na credencial.
       *
       * Os dois só têm efeito na CRIAÇÃO: `ensureUser` devolve o id e não escreve nada quando a
       * conta já existe. Isso é proposital, e é o que torna este script seguro de repetir —
       * rodá-lo de novo depois que alguém já definiu a própria senha não a joga fora nem obriga
       * a pessoa a trocá-la outra vez.
       */
      credentials: [{ type: "password", value: senha, temporary: true }],
      requiredActions: ["UPDATE_PASSWORD"],
    });

    if (!(await admin.isOrganizationMember(realm, orgInternalId, userId))) {
      await admin.addOrganizationMember(realm, orgInternalId, userId);
    }

    console.log(
      `usuário ${conta.username} ${jaExistia ? "atualizado" : "criado"}, membro de ${ORGANIZACAO.name}`,
    );
    if (!jaExistia) criadas.push({ usuario: conta.username, senha });
  }

  if (criadas.length > 0) {
    console.log("\n--- senhas temporárias (anote agora; não são recuperáveis depois) ---");
    for (const c of criadas) console.log(`  ${c.usuario}  ->  ${c.senha}`);
    console.log(
      "--- cada uma vale para UM acesso: o Keycloak exige definir a senha nova antes de qualquer outra coisa ---",
    );
  } else {
    console.log(
      "\nnenhuma conta nova — as duas já existiam neste realm, e as senhas anteriores continuam valendo.",
    );
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente — ver .env.example`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

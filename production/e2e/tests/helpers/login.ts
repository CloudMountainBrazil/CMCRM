import type { Page } from "@playwright/test";
import { E2E_NEW_PASSWORD } from "./test-credentials.js";

/**
 * Como a suíte chega à tela de entrada e entra — F4 do doc 17: a tela agora é do PRODUTO.
 *
 * Antes desta fase o caminho terminava numa página servida pelo Keycloak
 * (`/realms/cmcrm/protocol/openid-connect/auth`, campos `#username`/`#password`/`#kc-login`).
 * A autenticação voltou para dentro do CMCRM, e `/login` deixou de ser passagem: é a tela.
 *
 * **Os dois apelidos que traziam o nome do Keycloak no sufixo saíram na F6, e não há mais apelido
 * nenhum aqui.** A F4 os manteve exportados para não mexer em dezenas de specs no meio de uma fase
 * que já mexia em 48. O comentário que ficou no lugar dizia "36 arquivos" e envelheceu sem ninguém
 * conferir: a contagem real na F6 era 64 arquivos usando o apelido de `irParaLogin` e 5 usando o
 * de `esperarTelaDeLogin` — 66 arquivos distintos. A substituição foi mecânica e os dois apelidos
 * foram removidos: um nome que aponta para o provedor de identidade que este produto não usa mais
 * ensina o lugar errado a quem chega depois, e um número escrito à mão num comentário envelhece
 * sozinho.
 *
 * O motivo de o helper existir não mudou (doc 19 Fase 2): com o caminho descrito num lugar só,
 * o app pode mudar como quiser que os specs continuam falando de intenção ("leve-me ao login")
 * em vez de mecanismo ("clique naquele botão"). Foi justamente essa concentração que permitiu
 * trocar o provedor de identidade inteiro mexendo em um arquivo.
 */
const TELA_DE_LOGIN = /\/login(\?|$)/;

/** A tela de senha nova — para onde vai quem tem senha temporária ou senha vencida. */
export const TELA_DE_SENHA = /\/senha(\?|$)/;

/**
 * Sai de onde estiver e para na tela de entrada do CMCRM.
 *
 * `waitUntil: "commit"` e o `catch` continuam aqui, pelos mesmos motivos medidos na fase que os
 * introduziu: `/login` podia estar em meio a uma navegação quando esta função é chamada (logo
 * depois de um logout real), e o `goto` concorrente falha com "interrupted by another
 * navigation" por chegar tarde ao lugar certo. Engolir isso não esconde defeito — quem decide se
 * deu certo é a espera da linha seguinte, e o erro dela traz a URL em que a página ficou parada.
 *
 * Uma coisa MUDOU e vale registrar: `/login` não redireciona mais para lugar nenhum, então a
 * corrida que tornava isto intermitente (35 de 36 chamadas passavam, uma caía) deixou de existir.
 * O cuidado fica porque o logout ainda navega, e custa nada.
 */
export async function irParaLogin(page: Page): Promise<void> {
  await page.goto("/login", { waitUntil: "commit" }).catch(() => undefined);
  await esperarTelaDeLogin(page);
}

/**
 * Espera a tela de entrada quando quem levou até lá foi o próprio produto — depois de um logout
 * real, ao terminar a instalação inicial, ou quando a sessão foi recusada. Não navega: só
 * reconhece a chegada, e confirma que o formulário está montado (a URL sozinha diria apenas que
 * a rota casou).
 */
export async function esperarTelaDeLogin(page: Page): Promise<void> {
  await page.waitForURL(TELA_DE_LOGIN, { timeout: 30_000 });
  await page.locator("#login-email").waitFor({ state: "visible", timeout: 30_000 });
}

/**
 * Preenche credencial e entra — numa submissão só.
 *
 * A regra que originou esta função continua valendo, por outro motivo. No Keycloak, submeter com
 * a senha vazia rendia um `LOGIN_ERROR` para cada login bem-sucedido (78 e 78 numa execução
 * completa) e esbarrava na proteção de força bruta do realm. Agora o teto de tentativas é do
 * próprio produto (`LoginRateLimitGuard`: 20 por IP e **10 por e-mail** por minuto), e uma suíte
 * que gastasse duas tentativas por login chegaria ao limite na metade do caminho — com 429 em vez
 * de falha de credencial, que é ainda mais confuso de diagnosticar.
 *
 * Preencher os dois campos e submeter uma vez: uma tentativa por login.
 */
export async function entrarComCredencial(page: Page, email: string, senha: string): Promise<void> {
  await page.locator("#login-email").fill(email);
  await page.locator("#login-senha").fill(senha);
  // `exact`: a tela também tem "Entrar pelo CMIaM" (CMIaM), que casa por substring.
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

/**
 * Troca a senha na tela `/senha`. Existe para a F6 exercitar o caminho do convite e o da senha
 * vencida, que antes eram do Keycloak (required action "Update Password") e agora são do produto.
 */
export async function trocarSenhaObrigatoria(
  page: Page,
  senhaAtual: string,
  senhaNova: string,
): Promise<void> {
  await page.waitForURL(TELA_DE_SENHA, { timeout: 30_000 });
  await page.locator("#senha-atual").fill(senhaAtual);
  await page.locator("#senha-nova").fill(senhaNova);
  await page.locator("#senha-confirmacao").fill(senhaNova);
  await page.getByRole("button", { name: "Salvar senha" }).click();
}

/** Quem já trocou a senha inicial neste worker — a troca acontece uma vez só por pessoa. */
const jaTrocaram = new Set<string>();

/**
 * Primeiro acesso de quem nasceu pelo `/organizations/bootstrap`: o produto exige a troca da
 * senha inicial. Entra com ela, troca pela tela e espera o Meu Dia. Nas entradas seguintes da
 * mesma pessoa, usa a senha nova (`E2E_NEW_PASSWORD`).
 */
export async function primeiroAcesso(page: Page, email: string, senhaInicial: string): Promise<void> {
  const primeiraVez = !jaTrocaram.has(email);
  await irParaLogin(page);
  await entrarComCredencial(page, email, primeiraVez ? senhaInicial : E2E_NEW_PASSWORD);
  if (primeiraVez) await trocarSenhaObrigatoria(page, senhaInicial, E2E_NEW_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  jaTrocaram.add(email);
}

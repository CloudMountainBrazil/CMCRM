import type { Page } from "@playwright/test";

/**
 * Como a suíte chega à tela hospedada de login do Keycloak (doc 19 Fase 2).
 *
 * Antes desta fase cada spec descrevia o caminho por conta própria, e sempre da mesma forma:
 * `goto("/login")`, clicar no botão "Entrar", esperar a URL do Keycloak. Trinta e poucos
 * arquivos repetindo as mesmas três linhas — e, por consequência, trinta e poucos arquivos
 * dependendo de que existisse um botão ali. Foi o que fez o redirecionamento automático ser
 * revertido na Fase 11.4 Parte B do doc 12: a tela não podia mudar sem quebrar a suíte.
 *
 * Com o caminho descrito num lugar só, o app pode chegar ao Keycloak como quiser — hoje
 * redirecionando sozinho — que os specs continuam falando de intenção ("leve-me ao login")
 * em vez de mecanismo ("clique naquele botão"). Mesmo motivo, mesma forma e mesmo lugar de
 * `helpers/test-credentials.ts`, criado na Fase 3 do doc 18 pela senha duplicada em 33
 * arquivos.
 *
 * Import relativo (nunca alias de path — o pacote `e2e` não configura nenhum): specs na raiz
 * de `tests/` usam `./helpers/login.js`.
 */
const TELA_DE_LOGIN_DO_KEYCLOAK = /\/realms\/cmcrm\/protocol\/openid-connect\/auth/;

/**
 * Sai de onde estiver, passa por `/login` e para na tela de usuário do Keycloak.
 *
 * `waitUntil: "commit"` não é detalhe: o padrão do Playwright é esperar o evento `load` da
 * página de destino, e `/login` agora sai de lá sozinha. Quando o redirecionamento acontece
 * antes do `load`, o próprio `goto` falha com "Navigation to … is interrupted by another
 * navigation" — o que é uma descrição correta do que aconteceu e um erro errado, porque sair
 * dali é exatamente o que se quer. Com `commit`, basta que a navegação para `/login` comece;
 * quem confirma a chegada é a espera da linha seguinte.
 *
 * Isso apareceu como falha intermitente: 35 das 36 chamadas passaram na primeira execução
 * completa da suíte, e uma caiu — a corrida depende de quando o React monta e dispara o
 * redirecionamento.
 */
export async function irParaLoginDoKeycloak(page: Page): Promise<void> {
  /**
   * O `catch` cobre o caso em que a navegação já está em curso quando esta função é chamada —
   * tipicamente logo depois de um logout real, quando o produto acabou de pousar em `/login` e
   * essa página já está saindo dali sozinha. Nessa janela o `goto` concorre com uma navegação
   * que faz exatamente o que se quer, e falha ("interrupted by another navigation",
   * `net::ERR_ABORTED`) por chegar tarde ao lugar certo.
   *
   * Engolir o erro aqui não esconde defeito: quem decide se deu certo é a espera da linha
   * seguinte. Se a chegada ao Keycloak não acontecer — por qualquer motivo, inclusive um
   * `goto` que falhou de verdade — o erro que aparece é o dela, com a URL em que a página
   * ficou parada, que é a informação útil.
   */
  await page.goto("/login", { waitUntil: "commit" }).catch(() => undefined);
  await esperarTelaDeLoginDoKeycloak(page);
}

/**
 * Espera a tela do Keycloak quando quem levou até `/login` foi o próprio produto — depois de
 * um logout real, ou ao terminar a instalação inicial. Não navega: só reconhece a chegada.
 */
export async function esperarTelaDeLoginDoKeycloak(page: Page): Promise<void> {
  await page.waitForURL(TELA_DE_LOGIN_DO_KEYCLOAK, { timeout: 30_000 });
}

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

/** Sai de onde estiver, passa por `/login` e para na tela de usuário do Keycloak. */
export async function irParaLoginDoKeycloak(page: Page): Promise<void> {
  await page.goto("/login");
  await esperarTelaDeLoginDoKeycloak(page);
}

/**
 * Espera a tela do Keycloak quando quem levou até `/login` foi o próprio produto — depois de
 * um logout real, ou ao terminar a instalação inicial. Não navega: só reconhece a chegada.
 */
export async function esperarTelaDeLoginDoKeycloak(page: Page): Promise<void> {
  await page.waitForURL(TELA_DE_LOGIN_DO_KEYCLOAK, { timeout: 30_000 });
}

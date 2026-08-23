import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { entrarComCredencial, irParaLoginDoKeycloak } from "./helpers/login.js";
import { base32ToBytes, codigoTotpInedito } from "./helpers/totp.js";

/**
 * Fase 4 do doc 21 — prova de que a purga não levou nada de que a interface precisa.
 *
 * A purga removeu 318 das 320 organizações do banco e 3.723 dos 3.726 usuários do realm. O
 * risco desse tipo de operação não é o `DELETE` falhar: é ele funcionar e derrubar junto algo
 * que só a interface consumia — uma taxonomia, um perfil de permissão, um estágio de pipeline
 * que a tela lê sem ninguém lembrar. Este spec abre as telas com o tenant PRESERVADO e reprova
 * qualquer resposta de servidor com erro ou qualquer erro de console.
 *
 * Ele NÃO cria organização. É deliberado, e é o que o separa dos outros 49 specs: rodar a
 * suíte depois de uma purga refaria parte da sujeira que a purga acabou de tirar. Este roda
 * com o que já existe.
 */
const email = process.env.DEV_USER_EMAIL;
const password = process.env.DEV_USER_PASSWORD;
const otpSecret = process.env.DEV_USER_OTP_SECRET;
const OUT = "capturas-doc21-fase4";

/**
 * Erros de console que não dizem respeito ao estado do banco e apareceriam igual antes da
 * purga. O filtro é uma allowlist curta e explícita — engolir tudo tornaria a prova decorativa.
 */
const RUIDO_CONHECIDO = [/favicon/i, /Download the React DevTools/i, /\[vite\]/i];

test("as telas dos painéis abrem com o tenant preservado, depois da purga", async ({ page }) => {
  test.skip(!email || !password, "DEV_USER_EMAIL/DEV_USER_PASSWORD ausentes no ambiente do teste");
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });

  const errosDeConsole: string[] = [];
  const respostasComErro: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const texto = msg.text();
    if (RUIDO_CONHECIDO.some((padrao) => padrao.test(texto))) return;
    errosDeConsole.push(texto);
  });
  page.on("response", (res) => {
    // Só 5xx: um 401/404 pode ser fluxo normal de tela (rota opcional, recurso ausente); um 5xx
    // é sempre defeito, e é exatamente a forma que um dado faltando toma quando chega na API.
    if (res.status() >= 500) respostasComErro.push(`${res.status()} ${res.url()}`);
  });

  await irParaLoginDoKeycloak(page);
  await entrarComCredencial(page, email!, password!);
  const exigeSegundoFator = await page
    .locator("#otp")
    .waitFor({ state: "visible", timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (exigeSegundoFator) {
    expect(
      otpSecret,
      "a conta de referência exige TOTP e DEV_USER_OTP_SECRET não está no ambiente",
    ).toBeTruthy();
    await page.locator("#otp").fill(await codigoTotpInedito(base32ToBytes(otpSecret!)));
    await page.locator("#kc-login").click();
  }
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

  /**
   * O tenant preservado tem de aparecer no chrome do app: é a prova de que a sessão está no
   * CMCRM Dev e não num resíduo que sobreviveu por engano.
   */
  await expect(page.getByText("CMCRM Dev").first()).toBeVisible();

  const telas = [
    { rota: "/app/today", titulo: "Meu Dia", arquivo: "1-meu-dia" },
    { rota: "/app/reports?tab=visao-geral", titulo: null, arquivo: "2-relatorios-visao-geral" },
    { rota: "/app/reports?tab=qualidade-dados", titulo: null, arquivo: "3-relatorios-qualidade" },
    { rota: "/app/companies", titulo: null, arquivo: "4-empresas" },
    { rota: "/app/people", titulo: null, arquivo: "5-pessoas" },
    { rota: "/app/pipeline", titulo: null, arquivo: "6-pipeline" },
    { rota: "/app/communications", titulo: null, arquivo: "7-comunicacoes" },
    { rota: "/app/admin/ai/usage", titulo: null, arquivo: "8-consumo-ia" },
  ];

  for (const tela of telas) {
    await page.goto(tela.rota);
    /**
     * O `<h1>` é o sinal de que a tela MONTOU — não um `div` de esqueleto, não a tela de erro
     * do roteador. Aguardar rede ociosa não serviria: várias destas telas mantêm consulta viva.
     */
    const h1 = page.getByRole("heading", { level: 1 }).first();
    await expect(h1, `${tela.rota} não montou um <h1>`).toBeVisible({ timeout: 30_000 });
    if (tela.titulo) await expect(h1).toHaveText(tela.titulo);

    /**
     * O `<h1>` prova que a rota montou; NÃO prova que o dado chegou. A primeira versão deste
     * spec parava aí e passou — mas a captura de `/app/communications` saiu com a lista em
     * esqueleto e "Carregando…" no rodapé. Uma tela que quebrasse por dado removido pela purga
     * passaria por essa asserção do mesmo jeito, e é justamente essa a pergunta desta fase.
     *
     * Esperar os esqueletos sumirem é o sinal que o próprio app dá de que a consulta voltou.
     * O nome do tenant no chrome fecha o outro lado: ele só sai de "Carregando…" quando a
     * organização foi lida do banco, sob RLS.
     */
    await expect(page.locator(".skeleton-line")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText("CMCRM Dev").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Algo deu errado|Erro inesperado/i)).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/${tela.arquivo}.png`, fullPage: true });
  }

  expect(
    respostasComErro,
    `respostas 5xx durante a navegação:\n${respostasComErro.join("\n")}`,
  ).toEqual([]);
  expect(
    errosDeConsole,
    `erros de console durante a navegação:\n${errosDeConsole.join("\n")}`,
  ).toEqual([]);
});

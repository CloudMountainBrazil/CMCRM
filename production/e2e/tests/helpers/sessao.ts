import type { Page } from "@playwright/test";

/**
 * O access token da sessão do navegador — lido de UM lugar só.
 *
 * ## Por que este arquivo existe
 *
 * Até a F6 do doc 17, 44 specs traziam o mesmo bloco copiado: varrer o `sessionStorage` (às vezes
 * também o `localStorage`) atrás de uma chave começando com `oidc.user:`, e ler `access_token` de
 * dentro. Essa chave era do `oidc-client-ts`, que saiu junto com o Keycloak na F5 — a busca passou
 * a não encontrar nada e devolver `null`, e as 44 specs morriam no `expect(token).toBeTruthy()`
 * DEPOIS de um login que tinha funcionado. Nove variações do mesmo bloco, porque cada fase copiou
 * de um vizinho diferente e as cópias divergiram.
 *
 * É a mesma lição que a tela de login já tinha cobrado nesta fase: o que está escrito inline em
 * dezenas de arquivos apodrece sem ninguém ver, porque não existe UM lugar para corrigir. Com o
 * acesso concentrado aqui, a próxima troca de mecanismo de sessão é uma edição, não uma varredura.
 *
 * ## Por que a chave é literal aqui, e por que só aqui
 *
 * O certo seria importar a constante de `apps/web/src/auth/sessao.ts` — uma renomeação lá
 * quebraria o typecheck em vez de deixar 44 specs vermelhas em silêncio. Não dá, e as duas razões
 * foram medidas com `tsc --noEmit`, não presumidas:
 *
 *   1. `sessao.ts` declara `const CHAVE = "cmcrm.sessao"` SEM `export`
 *      (`error TS2459: Module declares 'CHAVE' locally, but it is not exported`);
 *   2. o `tsconfig.json` do e2e tem `rootDir: "."`, então qualquer caminho para fora do diretório
 *      é recusado — pelo próprio arquivo e por tudo que ele importa
 *      (`error TS6059: File '.../apps/web/src/api/base-url.ts' is not under 'rootDir'`).
 *      O pacote `web` também não é dependência de `e2e-production`, então nem por nome resolveria.
 *
 * Exportar a constante do produto só para o teste enxergá-la é mudar código de produção para
 * acomodar teste, e ainda esbarraria no `rootDir`. Então a literal fica — **neste arquivo e em
 * nenhum outro**. Se `CHAVE` mudar em `apps/web/src/auth/sessao.ts`, é aqui que se corrige.
 *
 * ## O formato, conferido no arquivo e não por simetria com o que havia antes
 *
 * `apps/web/src/auth/sessao.ts` grava com `window.sessionStorage.setItem(CHAVE, ...)` — só
 * `sessionStorage`, nunca `localStorage` —, e o JSON é PLANO: `{ access_token, refresh_token,
 * expira_em, usuario }`. O campo `access_token` conservou o nome que o `oidc-client-ts` usava (é
 * o que o próprio `sessao.ts` diz ter mantido de propósito), mas a chave e o aninhamento não são
 * os mesmos — por isso a varredura por prefixo, e a busca no `localStorage`, não sobreviveram.
 */
const CHAVE_DA_SESSAO = "cmcrm.sessao";

/**
 * O token corrente da sessão daquela página, ou `null` se não há sessão.
 *
 * Devolve `null` em vez de lançar porque nem toda chamada quer a mesma reação: a maioria dos
 * specs afirma `toBeTruthy()` logo depois (e a mensagem de falha fica no spec, junto do contexto
 * que a explica), e alguns querem justamente provar a AUSÊNCIA de sessão.
 */
export async function obterAccessToken(page: Page): Promise<string | null> {
  return page.evaluate((chave) => {
    const bruto = window.sessionStorage.getItem(chave);
    if (!bruto) return null;
    try {
      const dados = JSON.parse(bruto) as { access_token?: string };
      return dados.access_token ?? null;
    } catch {
      // Storage corrompido é "não há sessão" — lançar aqui trocaria a falha real do spec por
      // uma de parsing, que não diz nada sobre o que estava sendo testado.
      return null;
    }
  }, CHAVE_DA_SESSAO);
}

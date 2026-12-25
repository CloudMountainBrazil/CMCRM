/**
 * Credencial de teste compartilhada entre os specs de e2e (doc 18 §2 Fase 3 item 7).
 *
 * `"SenhaForte123!"` estava duplicada literalmente em 33 arquivos (36 ocorrências) — qualquer
 * mudança na política de senha do bootstrap (ex.: exigir caractere especial extra) exigiria
 * editar todos eles um a um. Centralizada aqui para um único ponto de mudança.
 *
 * Import relativo (nunca alias de path — o pacote `e2e` não configura nenhum): specs na raiz de
 * `tests/` usam `./helpers/test-credentials.js`.
 */
export const E2E_TEST_PASSWORD = "SenhaForte123!";

/** A senha que substitui a inicial no primeiro acesso (`primeiroAcesso`, em `login.ts`). */
export const E2E_NEW_PASSWORD = "SenhaTrocada456!";

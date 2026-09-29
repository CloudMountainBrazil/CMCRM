import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import { PageChromeProvider, usePageChromeValue } from "./PageChromeContext.js";

function ChromeSlot() {
  const { subtitle, actions } = usePageChromeValue();
  return (
    <div>
      <div>{subtitle}</div>
      <div>{actions}</div>
    </div>
  );
}

/**
 * Testa uma tela de lista/painel que publica subtítulo e ações via `usePageChrome` (ordem do
 * dono, 29/09/2026: o `PageHeader` saiu dessas telas, subtítulo e ações foram para a `Topbar`)
 * sem montar o shell inteiro — só o bastante para os dois existirem em algum nó do DOM, do
 * jeito que a `Topbar` de verdade os mostra. Sem isto, `screen.getByRole("button", ...)` não
 * encontra uma ação que a própria página não renderiza mais na sua própria árvore.
 */
export function renderWithPageChrome(ui: ReactElement) {
  return render(
    <PageChromeProvider>
      <ChromeSlot />
      {ui}
    </PageChromeProvider>,
  );
}

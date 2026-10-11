import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageHeader, deriveNavPageTitle } from "./AppShellLayout.js";
import { PageChromeProvider, usePageChrome } from "../shell/PageChromeContext.js";

/** Tela fictícia mínima: publica subtítulo e ações do jeito que qualquer página real faz. */
function TelaQuePublica({ actions }: { actions?: ReactNode }) {
  usePageChrome({
    subtitle: "12 oportunidades abertas",
    actions: actions ?? <button type="button">Nova oportunidade</button>,
  });
  return null;
}

/**
 * Fase 5 item (c): cobertura própria de `PageHeader` (`AppShellLayout.tsx`, exportada só para
 * este teste — continua instanciada uma única vez, dentro do MESMO `PageChromeProvider` que
 * serve as 25 rotas; exportar não muda onde ela vive). A FALHA MAIS PERIGOSA que esta suíte
 * tem de pegar: se o provider sair do caminho entre `PageHeader` e a tela que publica,
 * subtítulo e ações caem no `NOOP_STORE` (`PageChromeContext.tsx`) em SILÊNCIO — sem erro, sem
 * exceção, sem teste vermelho — e as 25 telas perdem os dois sem ninguém perceber. O terceiro
 * teste abaixo reproduz essa falha de propósito, com dois `PageChromeProvider` independentes.
 */
describe("PageHeader", () => {
  it("o título da tela aparece sempre, mesmo sem nenhum provider no ar", () => {
    render(<PageHeader pageTitle="Oportunidades" />);
    expect(screen.getByRole("heading", { level: 1, name: "Oportunidades" })).toBeInTheDocument();
  });

  it("subtítulo e ações publicados pela tela aparecem — mesmo PageChromeProvider para os dois", () => {
    render(
      <PageChromeProvider>
        <PageHeader pageTitle="Oportunidades" />
        <TelaQuePublica />
      </PageChromeProvider>,
    );
    expect(screen.getByText("12 oportunidades abertas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nova oportunidade" })).toBeInTheDocument();
  });

  it("REGRESSÃO: provider fora do caminho — subtítulo e ações somem em silêncio, sem erro", () => {
    render(
      <>
        <PageChromeProvider>
          <PageHeader pageTitle="Oportunidades" />
        </PageChromeProvider>
        <PageChromeProvider>
          <TelaQuePublica />
        </PageChromeProvider>
      </>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Oportunidades" })).toBeInTheDocument();
    expect(screen.queryByText("12 oportunidades abertas")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nova oportunidade" })).not.toBeInTheDocument();
  });

  it("título publicado pela tela prevalece sobre o rótulo de navegação", () => {
    function TelaQuePublicaTitulo() {
      usePageChrome({ title: "Usuários" });
      return null;
    }
    render(
      <PageChromeProvider>
        <PageHeader pageTitle="Administração" />
        <TelaQuePublicaTitulo />
      </PageChromeProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Usuários" })).toBeInTheDocument();
  });
});

/**
 * REGRESSÃO (defeito medido 11/10/2026, carga fria a 1850px): `/app/admin/users` e
 * `/app/admin/system-health` mostravam no `<h1>` o NOME DA ORGANIZAÇÃO — `nav.ts` só tem item
 * para `/app/admin/organization`, e o fallback antigo de `deriveNavPageTitle`, sem
 * correspondência, devolvia `organization?.name`. Num tenant limpo isso é invisível (mostra
 * "CloudMountain Tecnologia"); no tenant de dev, o nome sujo de teste tornou o defeito visível.
 */
describe("deriveNavPageTitle", () => {
  it("sem correspondência direta de menu, usa o rótulo do item PAI — nunca o nome da organização", () => {
    expect(deriveNavPageTitle("/app/admin/users")).toBe("Administração");
    expect(deriveNavPageTitle("/app/admin/system-health")).toBe("Administração");
  });

  it('sem item pai nenhum no caminho, cai para "CMCRM"', () => {
    expect(deriveNavPageTitle("/app/patterns")).toBe("CMCRM");
  });

  it("com correspondência direta de menu, usa o rótulo do item", () => {
    expect(deriveNavPageTitle("/app/opportunities")).toBe("Oportunidades");
  });
});

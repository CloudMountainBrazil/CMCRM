import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageHeader, PageViewport, deriveNavPageTitle } from "./AppShellLayout.js";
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

  /**
   * Defeito medido no navegador (1850px, 11/10/2026): em `/app/pipeline` o subtítulo precisa
   * de 825px e recebia só 672px, porque disputava a MESMA linha com as ações (`flex-shrink-0`
   * nelas jogava todo o aperto no bloco do título). jsdom não calcula layout — não dá para
   * medir o recorte real aqui —, então este teste prova o fato estrutural que garante a
   * largura disponível: a linha que contém as ações (`.flex`, a mesma do `<h1>`) não é mais
   * ancestral do subtítulo, que ganhou linha própria, fora da disputa.
   */
  it("subtítulo não compete com as ações pela mesma linha — usa a largura disponível antes de truncar", () => {
    render(
      <PageChromeProvider>
        <PageHeader pageTitle="Pipeline" />
        <TelaQuePublica actions={<button type="button">Nova oportunidade</button>} />
      </PageChromeProvider>,
    );
    const subtitulo = screen.getByText("12 oportunidades abertas");
    const acao = screen.getByRole("button", { name: "Nova oportunidade" });
    const linhaDasAcoes = acao.closest(".flex");
    expect(linhaDasAcoes).not.toBeNull();
    expect(linhaDasAcoes?.contains(subtitulo)).toBe(false);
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

  /**
   * Fase 5 da casca (feedbacks do dono, 12/10/2026): `AdminLayout.tsx` passou a desenhar o
   * próprio cartão de cabeçalho (cópia do PreSales) e publica `hideHeader: true` para não
   * duplicar o título — o `<h1>` do shell precisa sumir por completo, não só ficar vazio.
   */
  it("hideHeader: true apaga o h1 do shell", () => {
    function TelaQueEscondeOCabecalho() {
      usePageChrome({ hideHeader: true });
      return null;
    }
    render(
      <PageChromeProvider>
        <PageHeader pageTitle="Administração" />
        <TelaQueEscondeOCabecalho />
      </PageChromeProvider>,
    );
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("sem hideHeader, o h1 do shell continua aparecendo (comportamento de hoje)", () => {
    render(<PageHeader pageTitle="Oportunidades" />);
    expect(screen.getByRole("heading", { level: 1, name: "Oportunidades" })).toBeInTheDocument();
  });
});

/**
 * REGRESSÃO (defeito medido 11/10/2026, carga fria a 1850px): `/app/admin/users` e
 * `/app/admin/system-health` mostravam no `<h1>` o NOME DA ORGANIZAÇÃO — `nav.ts` só tem item
 * para `/app/admin/organization`, e o fallback antigo de `deriveNavPageTitle`, sem
 * correspondência, devolvia `organization?.name`. Num tenant limpo isso é invisível (mostra
 * "CloudMountain Tecnologia"); no tenant de dev, o nome sujo de teste tornou o defeito visível.
 */
/**
 * `PageViewport` (`AppShellLayout.tsx`): fundacao da fase 1 do plano de fidelidade
 * (feedbacks do dono, 12/10/2026) para o Calendario (fase seguinte) caber na tela sem
 * rolagem. Sem nenhuma pagina publicando `fills` ainda, o comportamento tem de ficar
 * IDENTICO ao de hoje para as 25 rotas existentes: so o container rola, PageHeader e
 * conteudo em fluxo normal.
 */
describe("PageViewport", () => {
  function TelaQuePublicaFills({ fills }: { fills?: boolean }) {
    usePageChrome({ fills });
    return <div>conteudo da rota</div>;
  }

  it("sem fills, o container e quem rola (rota normal, igual a hoje)", () => {
    render(
      <PageChromeProvider>
        <PageViewport pageTitle="Oportunidades">
          <TelaQuePublicaFills />
        </PageViewport>
      </PageChromeProvider>,
    );
    const container = screen.getByTestId("page-viewport");
    expect(container.className).toContain("overflow-y-auto");
    expect(screen.queryByTestId("page-viewport-content")).not.toBeInTheDocument();
  });

  it("com fills: true, o container nao rola e o conteudo ganha flex-1/min-h-0 proprio", () => {
    render(
      <PageChromeProvider>
        <PageViewport pageTitle="Calendario">
          <TelaQuePublicaFills fills />
        </PageViewport>
      </PageChromeProvider>,
    );
    const container = screen.getByTestId("page-viewport");
    expect(container.className).not.toContain("overflow-y-auto");
    const content = screen.getByTestId("page-viewport-content");
    expect(content.className).toContain("flex-1");
    expect(content.className).toContain("min-h-0");
    expect(content).toHaveTextContent("conteudo da rota");
  });
});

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

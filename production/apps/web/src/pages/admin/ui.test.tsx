import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Dialog, RowActionsMenu, RowActionsMenuItem, Tabs } from "./ui.js";

/**
 * jsdom não implementa `ResizeObserver` -- `Tabs` (sem `wrap`) usa esse hook pra saber se a
 * faixa tem mais abas fora da vista. Mesmo stub de `AppBar.test.tsx`/`TopNav.test.tsx`.
 */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

/**
 * U-CRMA-16 (achado CMCRM-016): nenhum shell de diálogo em pages/<x>/ui.tsx declarava
 * role="dialog"/aria-modal explícitos (o Radix só marca role="dialog" por padrão, nunca
 * aria-modal) — mesmo achado e mesma correção já feitos em CommandMenu.test.tsx.
 */
describe("Dialog (pages/admin/ui.tsx)", () => {
  it("abre marcado como diálogo modal", () => {
    render(
      <Dialog open={true} onOpenChange={() => {}} title="Novo perfil de acesso">
        <p>conteúdo</p>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });
});

/**
 * CMCRM-049 (reteste R2 F4, 390px): o padrão de `Tabs` é rolagem horizontal com máscara —
 * numa faixa estreita isso deixava a última aba visível só pela metade do ícone, sem rótulo,
 * cortada na borda da viewport (`AdminUsersPage.tsx`, aba "Política de senha"). `wrap` troca
 * a rolagem por quebra de linha: toda aba continua inteira (ícone + rótulo visíveis), sem
 * depender de rolagem pra aparecer.
 */
describe("Tabs (pages/admin/ui.tsx) — wrap (CMCRM-049)", () => {
  const items = [
    { value: "a", label: "Usuários", content: <p>conteúdo A</p> },
    { value: "b", label: "Perfis de acesso", content: <p>conteúdo B</p> },
    { value: "c", label: "Equipes", content: <p>conteúdo C</p> },
    { value: "d", label: "Política de senha", content: <p>conteúdo D</p> },
  ];

  it("wrap: todo rótulo de aba fica visível, sem classe de rolagem horizontal", () => {
    render(<Tabs ariaLabel="Abas de teste" defaultValue="a" wrap items={items} />);

    for (const item of items) {
      expect(screen.getByRole("tab", { name: item.label })).toBeVisible();
    }

    const list = screen.getByRole("tablist", { name: "Abas de teste" });
    expect(list.className).toContain("flex-wrap");
    expect(list.className).not.toContain("overflow-x-auto");
  });

  it("sem wrap (padrão): mantém a faixa com rolagem horizontal, comportamento inalterado", () => {
    render(<Tabs ariaLabel="Abas de teste" defaultValue="a" items={items} />);

    const list = screen.getByRole("tablist", { name: "Abas de teste" });
    expect(list.className).toContain("overflow-x-auto");
    expect(list.className).not.toContain("flex-wrap");
  });
});

/**
 * CMCRM-049 (QA F4, reteste R4, quarta rodada) — a rodada anterior já tinha trocado a pilha de
 * botões por um gatilho único abaixo de `sm`, mas o gatilho em si era um `Button` com o texto
 * "Ações", cortado em 390px (achado real: x=341–403, aparece "Aç"). O gatilho virou ícone
 * ("⋯") com largura fixa — não depende de nenhum texto, então não tem como cortar — e
 * `aria-label` carrega o que o rótulo visível carregava antes.
 */
describe("RowActionsMenu (pages/admin/ui.tsx, CMCRM-049 reteste R4)", () => {
  it("o gatilho é só ícone, com aria-label, largura fixa pequena — não depende do rótulo de texto", () => {
    render(
      <RowActionsMenu ariaLabel="Ações do usuário Ana Souza">
        <RowActionsMenuItem onSelect={() => {}}>Editar acesso</RowActionsMenuItem>
      </RowActionsMenu>,
    );

    const trigger = screen.getByRole("button", { name: "Ações do usuário Ana Souza" });
    // Nenhum texto visível de rótulo — só o ícone (decorativo, `aria-hidden`), então não há
    // string nenhuma cujo recorte em 390px pudesse repetir o achado desta rodada.
    expect(trigger).not.toHaveTextContent(/Ações do usuário/);
    expect(trigger.className).toContain("w-8");
    expect(trigger.className).toContain("h-8");
  });

  it("sem ariaLabel explícito, cai no genérico 'Ações' — nunca sem nome acessível", () => {
    render(
      <RowActionsMenu>
        <RowActionsMenuItem onSelect={() => {}}>Editar acesso</RowActionsMenuItem>
      </RowActionsMenu>,
    );

    expect(screen.getByRole("button", { name: "Ações" })).toBeInTheDocument();
  });
});

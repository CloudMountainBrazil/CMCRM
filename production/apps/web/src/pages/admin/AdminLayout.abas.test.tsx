import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { AdminGroupTabs } from "./AdminLayout.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("abas da Administração a 390 px", () => {
  it("mantém a aba aberta à vista quando a largura muda depois de montar", () => {
    let mudouDeTamanho = () => undefined as void;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(avisar: () => void) {
          mudouDeTamanho = avisar;
        }
        observe() {}
        disconnect() {}
      },
    );
    // Ao montar a faixa ainda é larga; depois encolhe para 390 e a aba fica fora.
    let larguraDaFaixa = 1000;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const faixa = this.tagName === "NAV";
      return (faixa ? { left: 0, right: larguraDaFaixa } : { left: 500, right: 620 }) as DOMRect;
    });
    const rolar = vi.fn();
    Element.prototype.scrollBy = rolar;
    const { getByRole } = render(
      <AdminGroupTabs
        pages={[
          { section: "comercial", tab: "Regras", path: "/a" },
          { section: "automacoes", tab: "Automações", path: "/b" },
        ]}
        activeSection="automacoes"
        onNavigate={() => undefined}
      />,
    );
    const faixa = getByRole("tablist");
    expect(rolar).not.toHaveBeenCalled();
    larguraDaFaixa = 390;
    act(() => mudouDeTamanho());
    expect(rolar).toHaveBeenCalledWith({ left: 230 });
    expect(rolar.mock.contexts[0]).toBe(faixa);
  });
});

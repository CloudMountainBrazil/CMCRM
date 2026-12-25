import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { AdminGroupTabs } from "./AdminLayout.js";

describe("abas da Administração a 390 px", () => {
  it("rola a faixa até a aba aberta", () => {
    const rolar = vi.fn();
    Element.prototype.scrollIntoView = rolar;
    render(
      <AdminGroupTabs
        pages={[
          { section: "comercial", tab: "Regras", path: "/a" },
          { section: "automacoes", tab: "Automações", path: "/b" },
        ]}
        activeSection="automacoes"
        onNavigate={() => undefined}
      />,
    );
    expect(rolar).toHaveBeenCalledTimes(1);
    expect((rolar.mock.contexts[0] as HTMLElement).textContent).toBe("Automações");
  });
});

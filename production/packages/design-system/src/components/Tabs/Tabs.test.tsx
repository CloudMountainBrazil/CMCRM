import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tabs } from "./Tabs";

const items = [
  { value: "geral", label: "Visão geral", content: <p>Conteúdo geral</p> },
  { value: "pessoas", label: "Pessoas", content: <p>Conteúdo de pessoas</p> },
];

describe("Tabs", () => {
  it("mostra o conteúdo da primeira aba por padrão", () => {
    render(<Tabs items={items} ariaLabel="Abas de teste" />);
    expect(screen.getByText("Conteúdo geral")).toBeTruthy();
  });

  it("troca o conteúdo ao clicar em outra aba", async () => {
    const user = userEvent.setup();
    render(<Tabs items={items} ariaLabel="Abas de teste" />);
    await user.click(screen.getByRole("tab", { name: "Pessoas" }));
    expect(screen.getByText("Conteúdo de pessoas")).toBeTruthy();
  });
});

describe("Tabs (ícone + rótulo)", () => {
  const iconItems = [
    {
      value: "geral",
      label: "Visão geral",
      icon: <span data-testid="icon-geral" />,
      content: <p>Conteúdo geral</p>,
    },
    {
      value: "pessoas",
      label: "Pessoas",
      icon: <span data-testid="icon-pessoas" />,
      content: <p>Conteúdo de pessoas</p>,
    },
  ];

  it("continua com role=tab real (acessibilidade preservada por trás da pílula)", () => {
    render(<Tabs items={iconItems} ariaLabel="Abas de teste" />);
    expect(screen.getByRole("tab", { name: /Visão geral/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Pessoas/ })).toBeTruthy();
  });

  it("mostra ícone e texto juntos, não só um dos dois", () => {
    render(<Tabs items={iconItems} ariaLabel="Abas de teste" />);
    expect(screen.getByTestId("icon-geral")).toBeTruthy();
    expect(screen.getByText("Visão geral")).toBeTruthy();
  });

  it("troca o conteúdo ao clicar em outra aba", async () => {
    const user = userEvent.setup();
    render(<Tabs items={iconItems} ariaLabel="Abas de teste" />);
    await user.click(screen.getByRole("tab", { name: /Pessoas/ }));
    expect(screen.getByText("Conteúdo de pessoas")).toBeTruthy();
  });

  /**
   * Defeito 3 (revisão a11y): o ícone vem cru do chamador (lucide-react não marca `aria-hidden`
   * sozinho) e o rótulo ao lado já anuncia o nome — sem a marca, o leitor de tela lê ruído.
   * Resolvido no componente, não nas 50 chamadas: este teste prova que o `Tabs` marca sozinho.
   */
  it("marca o ícone como decorativo (aria-hidden) sem exigir isso do chamador", () => {
    render(<Tabs items={iconItems} ariaLabel="Abas de teste" />);
    const icone = screen.getByTestId("icon-geral");
    expect(icone.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe("Tabs (modo controlado)", () => {
  it("a aba ativa segue o `value` do pai e a troca avisa quem controla (doc 14 Fase 5)", async () => {
    const user = userEvent.setup();
    function Controlled() {
      const [value, setValue] = useState("b");
      return (
        <Tabs
          ariaLabel="Controlado"
          value={value}
          onValueChange={setValue}
          items={[
            { value: "a", label: "Primeira", content: <p>conteudo A</p> },
            { value: "b", label: "Segunda", content: <p>conteudo B</p> },
          ]}
        />
      );
    }
    render(<Controlled />);
    // Sem modo controlado isto falharia: `defaultValue` só vale na montagem, e era por isso que
    // "Pipeline em risco" e "Qualidade dos dados" nunca abriam a aba certa.
    expect(screen.getByText("conteudo B")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Primeira" }));
    expect(screen.getByText("conteudo A")).toBeTruthy();
  });

  it("clicar dispara onValueChange com o value certo, e a aba só troca quando o pai muda `value`", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <Tabs
        ariaLabel="Controlado sem eco"
        value="a"
        onValueChange={onValueChange}
        items={[
          { value: "a", label: "Primeira", content: <p>conteudo A</p> },
          { value: "b", label: "Segunda", content: <p>conteudo B</p> },
        ]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: "Segunda" }));
    expect(onValueChange).toHaveBeenCalledWith("b");
    // O pai (neste teste) não atualizou `value` — o Radix Tabs.Root controlado não deve trocar
    // sozinho: sem isso a prova de "value/onValueChange intactos" viraria só coincidência.
    expect(screen.getByText("conteudo A")).toBeTruthy();
    expect(screen.queryByText("conteudo B")).toBeNull();
  });
});

describe("Tabs (fillHeight, prova estrutural da cadeia de altura)", () => {
  it("com fillHeight o Root carrega a classe de crescimento no pai (flex-1)", () => {
    render(<Tabs items={items} ariaLabel="Abas de teste" fillHeight />);
    const root = screen.getByRole("tablist").parentElement;
    // jsdom não calcula layout (por isso a caixa de 278px não apareceu nos testes antigos);
    // o que se prova aqui é a CLASSE que faz o Root crescer no pai, não o pixel resultante.
    expect(root?.className).toContain("flex-1");
  });

  it("sem fillHeight o Root NÃO carrega flex-1 — as outras 8 telas continuam intactas", () => {
    render(<Tabs items={items} ariaLabel="Abas de teste" />);
    const root = screen.getByRole("tablist").parentElement;
    expect(root?.className).not.toContain("flex-1");
  });
});

describe("Tabs (tira longa, prova estrutural de rolagem)", () => {
  it("monta as 12 abas no DOM, sem truncamento, com a lista em overflow-x-auto", () => {
    const manyItems = Array.from({ length: 12 }, (_, i) => ({
      value: `aba-${i}`,
      label: `Aba número ${i}`,
      content: <p>Conteúdo {i}</p>,
    }));
    render(<Tabs items={manyItems} ariaLabel="Abas longas" />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(12);
    manyItems.forEach((item) => {
      expect(screen.getByRole("tab", { name: item.label })).toBeTruthy();
    });

    const list = screen.getByRole("tablist");
    expect(list.className).toContain("overflow-x-auto");
    tabs.forEach((tab) => {
      expect(tab.className).toContain("flex-shrink-0");
      expect(tab.className).not.toContain("truncate");
    });
  });
});

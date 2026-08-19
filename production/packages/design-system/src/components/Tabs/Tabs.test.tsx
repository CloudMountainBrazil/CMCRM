import { describe, expect, it } from "vitest";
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

describe("Tabs (variant dock)", () => {
  const dockItems = [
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

  it("continua com role=tab real (acessibilidade preservada por trás da magnificação)", () => {
    render(<Tabs items={dockItems} ariaLabel="Abas de teste" variant="dock" />);
    expect(screen.getByRole("tab", { name: /Visão geral/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Pessoas/ })).toBeTruthy();
  });

  it("mostra ícone e texto juntos, não só um dos dois", () => {
    render(<Tabs items={dockItems} ariaLabel="Abas de teste" variant="dock" />);
    expect(screen.getByTestId("icon-geral")).toBeTruthy();
    expect(screen.getByText("Visão geral")).toBeTruthy();
  });

  it("troca o conteúdo ao clicar em outra aba, igual à variante underline", async () => {
    const user = userEvent.setup();
    render(<Tabs items={dockItems} ariaLabel="Abas de teste" variant="dock" />);
    await user.click(screen.getByRole("tab", { name: /Pessoas/ }));
    expect(screen.getByText("Conteúdo de pessoas")).toBeTruthy();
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
});

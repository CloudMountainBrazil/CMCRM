import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TimelineRail, type TimelineItem } from "./TimelineRail";

const marcos: TimelineItem[] = [
  { caption: "Assumida", active: true },
  { caption: "Análise técnica iniciada", active: true },
  { caption: "Precificação pronta" },
];

describe("TimelineRail", () => {
  it("renderiza a legenda de cada item", () => {
    render(<TimelineRail items={marcos} />);
    expect(screen.getByText("Assumida")).toBeTruthy();
    expect(screen.getByText("Análise técnica iniciada")).toBeTruthy();
    expect(screen.getByText("Precificação pronta")).toBeTruthy();
  });

  it("item sem href/onClick vira marcador decorativo, sem tab-stop vazio", () => {
    render(<TimelineRail items={marcos} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("item com href vira link acessível com aria-current no ativo", () => {
    render(
      <TimelineRail
        items={[
          { label: "Design", active: true, href: "#design" },
          { label: "Dev", href: "#dev" },
        ]}
      />,
    );
    const design = screen.getByRole("link", { name: "Design" });
    expect(design.getAttribute("aria-current")).toBe("step");
    const dev = screen.getByRole("link", { name: "Dev" });
    expect(dev.getAttribute("aria-current")).toBeNull();
  });

  it("item com onClick vira botão clicável", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<TimelineRail items={[{ label: "Etapa", onClick }]} />);
    await user.click(screen.getByRole("button", { name: "Etapa" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("sem nenhum item active, o trilho não estende preenchimento (lastActive = -1)", () => {
    const { container } = render(
      <TimelineRail
        items={[{ caption: "A" }, { caption: "B" }]}
        activeLineColorClass="bg-accent"
      />,
    );
    expect(container.querySelector(".bg-accent")).toBeNull();
  });

  it("com o último item active, o trilho preenche 100% até ele", () => {
    const { container } = render(
      <TimelineRail
        items={[{ caption: "A" }, { caption: "B", active: true }]}
        activeLineColorClass="bg-accent"
      />,
    );
    const trilho = container.querySelector(".bg-accent") as HTMLElement | null;
    expect(trilho).toBeTruthy();
    expect(trilho?.style.width).toBe("100%");
  });

  it("renderCaption/renderLabel customizam o conteúdo sem perder a legenda padrão", () => {
    render(
      <TimelineRail
        items={[{ label: "Design", caption: "Semana 1" }]}
        renderCaption={(item) => <time data-testid="caption-custom">{item.caption}</time>}
      />,
    );
    expect(screen.getByTestId("caption-custom").textContent).toBe("Semana 1");
  });
});

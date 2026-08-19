import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SectionCard } from "./SectionCard";

describe("SectionCard", () => {
  it("renderiza título, descrição, corpo e rodapé", () => {
    render(
      <SectionCard
        title="Pipeline"
        description="Oportunidades por etapa."
        footer={<button>Ver todas</button>}
      >
        <p>corpo</p>
      </SectionCard>,
    );
    expect(screen.getByText("Pipeline")).toBeTruthy();
    expect(screen.getByText("Oportunidades por etapa.")).toBeTruthy();
    expect(screen.getByText("corpo")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver todas" })).toBeTruthy();
  });

  it("usa h2 por padrão e respeita headingLevel", () => {
    const { unmount } = render(<SectionCard title="Bloco">x</SectionCard>);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Bloco");
    unmount();

    render(
      <SectionCard title="Sub-bloco" headingLevel={3}>
        x
      </SectionCard>,
    );
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Sub-bloco");
  });

  /**
   * O nível semântico muda a tag, NUNCA a escala visual — confundir as duas coisas é o que faz
   * um rótulo de bloco vencer o número que ele nomeia (ver o comentário do componente).
   */
  it("mantém a mesma escala tipográfica em qualquer headingLevel", () => {
    const { container: c2 } = render(<SectionCard title="A">x</SectionCard>);
    const classesH2 = c2.querySelector("h2")?.className;

    const { container: c4 } = render(
      <SectionCard title="A" headingLevel={4}>
        x
      </SectionCard>,
    );
    const classesH4 = c4.querySelector("h4")?.className;

    expect(classesH2).toBe(classesH4);
  });

  it("sem título, descrição ou ações não renderiza cabeçalho nenhum", () => {
    const { container } = render(<SectionCard>só corpo</SectionCard>);
    const section = container.querySelector("section");
    expect(section?.children.length).toBe(1);
  });

  it("aplica padding diferente por densidade", () => {
    const { container: conf } = render(<SectionCard>x</SectionCard>);
    const { container: comp } = render(<SectionCard density="compacta">x</SectionCard>);
    expect(conf.querySelector("section > div")?.className).not.toBe(
      comp.querySelector("section > div")?.className,
    );
  });
});

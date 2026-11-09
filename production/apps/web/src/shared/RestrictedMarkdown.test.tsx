import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { RestrictedMarkdown, RestrictedMarkdownInline } from "./RestrictedMarkdown.js";

describe("RestrictedMarkdown", () => {
  it("negrito e itálico viram <strong>/<em>, não asterisco visível", () => {
    const { container } = render(
      <RestrictedMarkdown text="Risco **alto** na conta, próximo passo *ligar hoje*." />,
    );
    expect(container.querySelector("strong")?.textContent).toBe("alto");
    expect(container.querySelector("em")?.textContent).toBe("ligar hoje");
    expect(container.textContent).not.toContain("**");
    expect(container.textContent).not.toContain("*ligar");
  });

  it("lista de markdown vira <ul>/<li>, um item por linha", () => {
    const { container } = render(
      <RestrictedMarkdown text={"- Ligar para o decisor\n- Enviar proposta revisada"} />,
    );
    const items = container.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toBe("Ligar para o decisor");
    expect(items[1]?.textContent).toBe("Enviar proposta revisada");
    expect(container.querySelector("ul")).not.toBeNull();
  });

  it("blocos separados por linha em branco viram parágrafos distintos", () => {
    const { container } = render(<RestrictedMarkdown text={"Primeiro ponto.\n\nSegundo ponto."} />);
    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.textContent).toBe("Primeiro ponto.");
    expect(paragraphs[1]?.textContent).toBe("Segundo ponto.");
  });

  it("HTML cru (<script>/<img>) sai como texto literal, nunca como elemento real", () => {
    const { container } = render(
      <RestrictedMarkdown text={'<script>alert(1)</script> e <img src=x onerror="alert(2)">'} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
    expect(container.textContent).toContain('<img src=x onerror="alert(2)">');
  });

  it("link e imagem em sintaxe markdown não viram <a>/<img>, ficam como texto", () => {
    const { container } = render(
      <RestrictedMarkdown text="Veja [o contrato](https://exemplo.com) e ![print](https://exemplo.com/x.png)" />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("[o contrato](https://exemplo.com)");
  });

  it("RestrictedMarkdownInline não cria parágrafo/lista — cabe dentro de um <li> da própria tela", () => {
    const { container } = render(
      <ul>
        <li>
          <RestrictedMarkdownInline text="Pipeline cresceu **12%** na semana" />
        </li>
      </ul>,
    );
    expect(container.querySelector("p")).toBeNull();
    expect(container.querySelector("ul ul")).toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("12%");
  });
});

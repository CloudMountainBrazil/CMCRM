import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InlineError } from "./InlineError.js";

describe("erro à vista", () => {
  it("rola até a mensagem quando ela aparece", () => {
    const rolar = vi.fn();
    Element.prototype.scrollIntoView = rolar;
    render(<InlineError message="Não foi possível salvar." />);
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });
});

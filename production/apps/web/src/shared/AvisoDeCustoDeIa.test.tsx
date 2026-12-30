import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getCustoDeIa = vi.fn();
vi.mock("../api/ai.js", () => ({ getCustoDeIa }));

const { AvisoDeCustoDeIa, useCustoDeIa, SEM_CUSTO_MAXIMO } = await import("./AvisoDeCustoDeIa.js");

function Tela() {
  const custo = useCustoDeIa("ficha");
  return (
    <>
      <button disabled={custo.bloqueado}>Preencher</button>
      <AvisoDeCustoDeIa custo={custo}>Lê os marcados.</AvisoDeCustoDeIa>
    </>
  );
}

describe("aviso de custo de IA", () => {
  beforeEach(() => {
    getCustoDeIa.mockReset();
  });

  it("mostra o custo máximo junto do botão", async () => {
    getCustoDeIa.mockResolvedValue({ disponivel: true, mensagem: "Pode custar até US$ 0,03." });
    render(<Tela />);
    await waitFor(() => expect(screen.getByText(/até US\$ 0,03/)).toBeTruthy());
    expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false);
  });

  it("sem teto não oferece a ação e diz por quê", async () => {
    getCustoDeIa.mockResolvedValue({ disponivel: false, mensagem: "CMSaaS sem custo máximo." });
    render(<Tela />);
    await waitFor(() => expect(screen.getByText(/CMSaaS sem custo máximo/)).toBeTruthy());
    expect(screen.getByRole("button").hasAttribute("disabled")).toBe(true);
  });

  it("falha ao perguntar também não oferece", async () => {
    getCustoDeIa.mockImplementation(async () => {
      throw new Error("rede");
    });
    const { result } = renderHook(() => useCustoDeIa("ficha"));
    await waitFor(() => expect(result.current.bloqueado).toBe(true));
    expect(result.current.aviso?.mensagem).toBe(SEM_CUSTO_MAXIMO);
  });
});

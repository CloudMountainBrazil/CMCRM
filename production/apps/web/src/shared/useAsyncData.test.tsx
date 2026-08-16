import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useAsyncData } from "./useAsyncData.js";

function Probe({ fetcher, dep }: { fetcher: () => Promise<string>; dep: number }) {
  const { data, loading, error, refetch } = useAsyncData(fetcher, [dep]);
  return (
    <div>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="data">{data ?? "null"}</span>
      <span data-testid="error">{error ? error.message : "null"}</span>
      <button onClick={refetch}>refetch</button>
    </div>
  );
}

describe("useAsyncData", () => {
  it("começa em loading e resolve para os dados do fetcher", async () => {
    const fetcher = vi.fn().mockResolvedValue("ok");
    render(<Probe fetcher={fetcher} dep={1} />);

    expect(screen.getByTestId("loading").textContent).toBe("true");

    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));
    expect(screen.getByTestId("data").textContent).toBe("ok");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("volta a loading=true quando a dependência muda, e refaz a busca", async () => {
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve("valor"));
    const { rerender } = render(<Probe fetcher={fetcher} dep={1} />);
    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

    rerender(<Probe fetcher={fetcher} dep={2} />);
    // Ajuste de estado durante o render (não dentro de efeito) — loading já volta a
    // "true" no MESMO ciclo de commit em que a dependência muda, sem frame intermediário
    // mostrando o dado antigo como se estivesse atualizado.
    expect(screen.getByTestId("loading").textContent).toBe("true");

    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("expõe o erro quando o fetcher rejeita, sem travar em loading", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("falhou"));
    render(<Probe fetcher={fetcher} dep={1} />);

    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));
    expect(screen.getByTestId("error").textContent).toBe("falhou");
  });

  it("refetch() dispara uma nova chamada ao fetcher com a mesma dependência", async () => {
    const fetcher = vi.fn().mockResolvedValue("v1");
    render(<Probe fetcher={fetcher} dep={1} />);
    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

    await act(async () => {
      screen.getByRole("button", { name: "refetch" }).click();
    });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});

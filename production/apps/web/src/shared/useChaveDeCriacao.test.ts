import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useChaveDeCriacao } from "./useChaveDeCriacao.js";

describe("LOTE24: a chave de cada criação", () => {
  const usar = async (criar: ReturnType<typeof useChaveDeCriacao>, falha = false) => {
    let usada = "";
    await criar(async (chave) => {
      usada = chave;
      if (falha) throw new Error("sem resposta");
    }).catch(() => {});
    return usada;
  };

  it("repete enquanto não grava; muda depois de gravar", async () => {
    const { result } = renderHook(() => useChaveDeCriacao());
    const perdida = await usar(result.current, true);
    expect(perdida).toMatch(/^[0-9a-f-]{32,36}$/);
    expect(await usar(result.current)).toBe(perdida);
    expect(await usar(result.current)).not.toBe(perdida);
  });

  it("dois envios antes da resposta levam a mesma chave", async () => {
    const { result } = renderHook(() => useChaveDeCriacao());
    const [a, b] = await Promise.all([usar(result.current), usar(result.current)]);
    expect(a).toBe(b);
  });

  it("abrir o formulário de novo é outra criação", async () => {
    const { result, rerender } = renderHook((aberto: boolean) => useChaveDeCriacao(aberto), {
      initialProps: true,
    });
    const antes = await usar(result.current, true);
    rerender(false);
    rerender(true);
    expect(await usar(result.current)).not.toBe(antes);
  });
});

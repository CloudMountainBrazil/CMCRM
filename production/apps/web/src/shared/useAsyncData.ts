import { useEffect, useRef, useState } from "react";

export interface AsyncDataResult<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

function shallowEqualDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

/**
 * Fase 2 (doc 18 §2 item 3): hook único para o padrão sistêmico "buscar ao montar/quando
 * dependências mudam", que disparava `react-hooks/set-state-in-effect` em 41 pontos do
 * app — cada tela chamava `setLoading(true)`/`setError(null)` SINCRONAMENTE como primeira
 * linha do efeito (a regra flagra exatamente isso: `setState` direto no corpo síncrono do
 * efeito, antes de qualquer ponto de suspensão — `setState` dentro de um `.then()`/
 * callback assíncrono não é flagrado, ver `cjs/eslint-plugin-react-hooks.development.js`
 * `validateNoSetStateInEffects`).
 *
 * Em vez de "resetar" `loading`/`error` dentro do efeito, o reset acontece **durante o
 * render**, quando `deps` muda — padrão documentado pelo próprio React para "ajustar
 * estado quando uma prop muda"
 * (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes):
 * chamar `setState` condicionalmente no corpo do componente (não dentro de `useEffect`)
 * faz o React re-renderizar antes de pintar a tela, sem flash visual. O efeito em si só
 * chama `setState` dentro do `.then()`/`.catch()` da promise — nunca síncrono no corpo.
 */
export function useAsyncData<T>(
  fetcher: () => Promise<T>,
  deps: readonly unknown[],
): AsyncDataResult<T> {
  const [result, setResult] = useState<{ data: T | null; error: Error | null }>({
    data: null,
    error: null,
  });
  const [loading, setLoading] = useState(true);
  const [prevDeps, setPrevDeps] = useState(deps);
  const [generation, setGeneration] = useState(0);

  if (!shallowEqualDeps(deps, prevDeps)) {
    setPrevDeps(deps);
    setLoading(true);
    setResult((current) => ({ data: current.data, error: null }));
  }

  const fetcherRef = useRef(fetcher);
  // Não escrever em `ref.current` durante o render (proibido pelas Rules of Hooks) — a
  // ref fica atualizada em um efeito próprio, que roda ANTES do efeito de fetch abaixo
  // (efeitos do mesmo componente executam na ordem declarada).
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    let cancelled = false;
    fetcherRef.current().then(
      (data) => {
        if (cancelled) return;
        setResult({ data, error: null });
        setLoading(false);
      },
      (error: unknown) => {
        if (cancelled) return;
        setResult((current) => ({
          data: current.data,
          error: error instanceof Error ? error : new Error(String(error)),
        }));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` é a API pública do hook (o chamador já lista as dependências reais); `generation` dispara refetch manual.
  }, [...deps, generation]);

  return {
    data: result.data,
    loading,
    error: result.error,
    refetch: () => {
      setLoading(true);
      setGeneration((g) => g + 1);
    },
  };
}

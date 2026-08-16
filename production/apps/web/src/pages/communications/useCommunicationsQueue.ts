import { useEffect, useState } from "react";
import { listCommunications, type CommunicationDto } from "../../api/communications.js";

const POLL_INTERVAL_MS = 15_000;

/**
 * Fase 5 (doc 10 §3): fila real de Comunicações, mesmo padrão de polling real de
 * `useMyDayTasks` (Fase 4, doc 06 §3.2 "estados de job consultados por API/SSE") — mensagem
 * inbound processada pelo Temporal aparece aqui sem reload, dentro de até 15s.
 *
 * Fase 12 ampliada (11/08/2026): `search` opcional (passthrough para `?search=` real no
 * backend) — usado só por `EmailQueueView.tsx`; `CommunicationsQueueView.tsx` (WhatsApp)
 * continua chamando sem argumento, comportamento 100% preservado.
 */
export function useCommunicationsQueue(params?: { search?: string }) {
  const search = params?.search ?? "";
  const [data, setData] = useState<CommunicationDto[] | null>(null);
  const [generation, setGeneration] = useState(0);
  const [prevSearch, setPrevSearch] = useState(search);

  // Fase 2 (doc 18 §2 item 3): ajuste de estado DURANTE o render (não dentro de um efeito)
  // quando `search` muda de verdade — mesmo padrão documentado do React para "resetar
  // estado quando uma prop muda". Substitui o `useEffect(() => setData(null), [search])`
  // original, que chamava `setState` sincronamente no corpo do efeito
  // (`react-hooks/set-state-in-effect`). Só reseta pra loading quando a BUSCA muda de
  // verdade — não a cada poll de 15s (evita regredir o comportamento silencioso original do
  // WhatsApp, que nunca usa `search`, e evita a lista de e-mail "piscar" pra skeleton a cada
  // poll enquanto o usuário lê).
  if (search !== prevSearch) {
    setPrevSearch(search);
    setData(null);
  }

  useEffect(() => {
    let cancelled = false;
    listCommunications(search ? { search } : undefined).then((result) => {
      if (!cancelled) setData(result);
    });
    return () => {
      cancelled = true;
    };
  }, [generation, search]);

  useEffect(() => {
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return { data, loading: data === null, refetch: () => setGeneration((g) => g + 1) };
}

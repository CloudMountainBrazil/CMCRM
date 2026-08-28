import { useEffect, useRef } from "react";
import { getActiveUser } from "../../auth/oidc.js";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL as string;

/**
 * F12 do doc 16 — o cliente do canal de push da aba PreSales (doc 06 §6.5 do CMCRM: SSE é o
 * padrão para status/notificação).
 *
 * ## Por que não `EventSource` nativo
 *
 * A autenticação deste app é Bearer token, guardado pelo `oidc-client` e lido por
 * `getActiveUser()` — não é cookie. `EventSource` do browser não aceita header customizado, e
 * levar o token pela URL como query param vazaria segredo em log de acesso, histórico do
 * navegador e `Referer` de qualquer link clicado a partir da página. Este hook lê o stream com
 * `fetch` + `ReadableStream`, que aceita o mesmo header `Authorization` que todo o resto do
 * cliente já usa (`api/client.ts`).
 *
 * ## Prova de entrega, não só resposta 200
 *
 * A cada CONEXÃO nova — a primeira e toda reconexão — `onConectar` dispara ANTES de qualquer
 * evento de dado chegar. É o que fecha a janela de "o que aconteceu enquanto o canal estava
 * caído": o assinante nunca tenta soletrar o histórico perdido a partir de eventos individuais,
 * ele refaz a leitura completa a cada reconexão. O heartbeat do servidor (20s) existe para que
 * uma conexão morta seja percebida rápido, e a reconexão usa backoff exponencial (2s → 4s → 8s,
 * teto 15s) para não martelar o servidor se ele estiver fora.
 */
export function usePresalesLiveUpdates(
  opportunityId: string | undefined,
  onConectar: () => void,
  onEvento: () => void,
): void {
  const onConectarRef = useRef(onConectar);
  const onEventoRef = useRef(onEvento);
  // As duas linhas abaixo NÃO podem mudar `.current` durante o render (react-hooks/refs) — só em
  // efeito, depois do commit.
  useEffect(() => {
    onConectarRef.current = onConectar;
    onEventoRef.current = onEvento;
  });

  useEffect(() => {
    if (!opportunityId) return;
    const controlador = new AbortController();
    const estado = { parado: false, tentativa: 0 };
    void manterConexaoViva(opportunityId, controlador, estado, onConectarRef, onEventoRef);
    return () => {
      estado.parado = true;
      controlador.abort();
    };
  }, [opportunityId]);
}

interface EstadoDoLaco {
  parado: boolean;
  tentativa: number;
}

async function manterConexaoViva(
  opportunityId: string,
  controlador: AbortController,
  estado: EstadoDoLaco,
  onConectarRef: { current: () => void },
  onEventoRef: { current: () => void },
): Promise<void> {
  while (!estado.parado) {
    try {
      await conectarUmaVez(opportunityId, controlador, onConectarRef, onEventoRef);
    } catch {
      if (controlador.signal.aborted) return;
      // Qualquer falha de rede/servidor cai aqui — o backoff abaixo cuida da retentativa. O
      // motivo específico não muda a ação, só engrossaria o log sem ajudar a decidir nada.
    }
    if (estado.parado) return;
    estado.tentativa += 1;
    const espera = Math.min(2000 * 2 ** (estado.tentativa - 1), 15_000);
    await new Promise((resolve) => setTimeout(resolve, espera));
  }
}

async function conectarUmaVez(
  opportunityId: string,
  controlador: AbortController,
  onConectarRef: { current: () => void },
  onEventoRef: { current: () => void },
): Promise<void> {
  const user = await getActiveUser();
  if (!user || controlador.signal.aborted) return;

  const resposta = await fetch(`${API_BASE_URL}/presales/opportunities/${opportunityId}/stream`, {
    headers: { Authorization: `Bearer ${user.access_token}`, Accept: "text/event-stream" },
    signal: controlador.signal,
  });
  if (!resposta.ok || !resposta.body) {
    throw new Error(`stream respondeu ${resposta.status}`);
  }

  onConectarRef.current();
  await processarEventos(resposta.body.getReader(), onEventoRef);
}

/** Extrai as mensagens `data: {...}` de um stream SSE, ignora `ping` (heartbeat). */
async function processarEventos(
  leitor: ReadableStreamDefaultReader<Uint8Array>,
  onEventoRef: { current: () => void },
): Promise<void> {
  const decodificador = new TextDecoder();
  let bufer = "";
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) return;
    bufer += decodificador.decode(value, { stream: true });
    const partes = bufer.split("\n\n");
    bufer = partes.pop() ?? "";
    for (const parte of partes) processarUmaMensagem(parte, onEventoRef);
  }
}

function processarUmaMensagem(mensagem: string, onEventoRef: { current: () => void }): void {
  const linhaDeDado = mensagem.split("\n").find((linha) => linha.startsWith("data:"));
  if (!linhaDeDado) return;
  try {
    const corpo = JSON.parse(linhaDeDado.slice(5).trim()) as { type?: string };
    if (corpo.type === "ping") return;
    onEventoRef.current();
  } catch {
    // Uma linha malformada não pode derrubar o canal inteiro — só esta mensagem se perde, e a
    // próxima reconexão (ou o próximo evento real) volta a sincronizar a tela.
  }
}

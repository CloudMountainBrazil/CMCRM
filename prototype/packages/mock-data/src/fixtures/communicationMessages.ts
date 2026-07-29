import type { ThreadMessage } from "../types";

/*
 * Fase 7 — histórico de mensagens por thread (doc 05 §8.4: bolhas, resumo/
 * sugestão de IA, nota interna, handoff, anexos), fiel a
 * `design/comunicacoes-v1.html`. `communications.ts` continua a fonte de
 * verdade sobre o que aparece nas filas/listagem (uma linha por thread);
 * este arquivo é só o conteúdo do painel de thread quando esse item é
 * aberto. Ver decisão nova registrada no doc 08 (Fase 7).
 */
export const communicationMessages: ThreadMessage[] = [
  // thread-atlas-proposta-v3 (Carlos Mendes — normal, com nota interna e anexo)
  {
    id: "msg-atlas-proposta-1",
    threadId: "thread-atlas-proposta-v3",
    kind: "message",
    direction: "inbound",
    authorLabel: "Carlos Mendes",
    body: "Olá Álvaro, revisamos a proposta v3 internamente. Precisamos ajustar o cronograma de entrega — é possível estender em 15 dias?",
    sentAt: "2026-07-28T13:40:00.000Z",
    deliveryStatus: "sent",
  },
  {
    id: "msg-atlas-proposta-2",
    threadId: "thread-atlas-proposta-v3",
    kind: "ai-note",
    authorLabel: "Assistente Comercial",
    aiLabel: "Resumo da IA",
    body: "Pedido: revisar prazo de entrega em +15 dias. Cliente ainda não confirmou aprovação de compras.",
    evidence: "Mensagem acima, recebida às 13:40",
    sentAt: "2026-07-28T13:41:00.000Z",
  },
  {
    id: "msg-atlas-proposta-3",
    threadId: "thread-atlas-proposta-v3",
    kind: "internal-note",
    authorLabel: "Álvaro Sakae",
    body: "Já alinhei com o time técnico, prazo de +15 dias é viável.",
    sentAt: "2026-07-28T13:43:00.000Z",
  },
  {
    id: "msg-atlas-proposta-4",
    threadId: "thread-atlas-proposta-v3",
    kind: "message",
    direction: "outbound",
    authorLabel: "Álvaro Sakae",
    body: "Vou verificar com nosso time técnico e retorno ainda hoje com uma posição.",
    sentAt: "2026-07-28T13:45:00.000Z",
    deliveryStatus: "sent",
  },

  // thread-atlas-reuniao-cftv (Juliana Silva — resolvido)
  {
    id: "msg-atlas-cftv-1",
    threadId: "thread-atlas-reuniao-cftv",
    kind: "message",
    direction: "outbound",
    authorLabel: "Álvaro Sakae",
    body: "Juliana, podemos confirmar a visita técnica para inventário de CFTV na quinta às 10h?",
    sentAt: "2026-07-24T09:50:00.000Z",
    deliveryStatus: "sent",
  },
  {
    id: "msg-atlas-cftv-2",
    threadId: "thread-atlas-reuniao-cftv",
    kind: "message",
    direction: "inbound",
    authorLabel: "Juliana Silva",
    body: "Confirmado para quinta-feira às 10h, aqui no site da Atlas.",
    sentAt: "2026-07-24T10:05:00.000Z",
    deliveryStatus: "sent",
  },

  // thread-whatsapp-desconhecido (lead novo, não associado — narrativa do Roteiro C)
  {
    id: "msg-whatsapp-desconhecido-1",
    threadId: "thread-whatsapp-desconhecido",
    kind: "message",
    direction: "inbound",
    authorLabel: "+55 11 96543-2210",
    body: "Boa tarde, vocês fazem orçamento para climatização de data center?",
    sentAt: "2026-07-28T14:03:00.000Z",
    deliveryStatus: "sent",
  },
  {
    id: "msg-whatsapp-desconhecido-2",
    threadId: "thread-whatsapp-desconhecido",
    kind: "ai-note",
    authorLabel: "Atendimento Inicial",
    aiLabel: "Agente atendendo",
    body: "Agradeci o contato e perguntei o porte do data center e prazo desejado para o orçamento.",
    evidence: "Resposta automática enviada às 14:03",
    sentAt: "2026-07-28T14:03:30.000Z",
  },
  {
    id: "msg-whatsapp-desconhecido-3",
    threadId: "thread-whatsapp-desconhecido",
    kind: "handoff",
    authorLabel: "Atendimento Inicial",
    body: "Transferido para atendimento humano. Motivo: pedido de orçamento fora do escopo automatizável do agente.",
    evidence: "Fila de destino: Pré-vendas",
    sentAt: "2026-07-28T14:04:00.000Z",
  },

  // thread-whatsapp-serra-azul (lead qualificado, já convertido)
  {
    id: "msg-whatsapp-serra-azul-1",
    threadId: "thread-whatsapp-serra-azul",
    kind: "message",
    direction: "inbound",
    authorLabel: "Serra Azul Energia",
    body: "Recebemos indicação de vocês para o projeto de diagnóstico energético. Podemos agendar?",
    sentAt: "2026-07-25T09:15:00.000Z",
    deliveryStatus: "sent",
  },
  {
    id: "msg-whatsapp-serra-azul-2",
    threadId: "thread-whatsapp-serra-azul",
    kind: "message",
    direction: "outbound",
    authorLabel: "Bruno Costa",
    body: "Podemos sim! Segue nosso calendário — qual data funciona melhor para vocês?",
    sentAt: "2026-07-25T10:05:00.000Z",
    deliveryStatus: "sent",
  },

  // thread-atlas-servicos-suporte (aguardando resposta há 5 dias, sem retorno ainda)
  {
    id: "msg-atlas-servicos-1",
    threadId: "thread-atlas-servicos-suporte",
    kind: "message",
    direction: "outbound",
    authorLabel: "Álvaro Sakae",
    body: "Enviamos a proposta de suporte anual conforme conversamos na semana passada. Fico à disposição para dúvidas.",
    sentAt: "2026-07-22T15:00:00.000Z",
    deliveryStatus: "sent",
    attachments: [{ id: "att-proposta-suporte", name: "proposta-suporte-anual.pdf", sizeLabel: "412 KB" }],
  },

  // thread-atlas-roberto-financeiro (handoff — demo fiel a comunicacoes-v1.html)
  {
    id: "msg-roberto-financeiro-1",
    threadId: "thread-atlas-roberto-financeiro",
    kind: "message",
    direction: "inbound",
    authorLabel: "Roberto Nunes",
    body: "Preciso entender uma cláusula contratual antes de aprovar o pagamento.",
    sentAt: "2026-07-28T14:01:00.000Z",
    deliveryStatus: "sent",
  },
  {
    id: "msg-roberto-financeiro-2",
    threadId: "thread-atlas-roberto-financeiro",
    kind: "handoff",
    authorLabel: "Atendimento Inicial",
    body: "Transferido para atendimento humano. Motivo: questão jurídica sensível fora do escopo do agente.",
    evidence: "Assumido por: fila de Pré-vendas",
    sentAt: "2026-07-28T14:02:00.000Z",
  },
];

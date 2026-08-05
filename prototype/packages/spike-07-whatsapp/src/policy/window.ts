const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Doc 09 §3 "política" — janela de atendimento de 24h da Meta, contada do último inbound. */
export function isWithinCustomerServiceWindow(lastInboundMessageAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - lastInboundMessageAt.getTime() < CUSTOMER_SERVICE_WINDOW_MS;
}

export interface OutboundMessagePolicyCheck {
  allowed: boolean;
  reason?: string;
}

/**
 * Doc 01 §12.1 + regras da Meta: fora da janela de 24h, só mensagem de template pré-aprovada
 * pode ser enviada; mensagem de sessão livre exige a janela aberta E opt-in real do contato —
 * opt-in nunca é assumido, mesmo para template.
 */
export function checkOutboundMessagePolicy(input: {
  messageType: "template" | "session";
  hasOptIn: boolean;
  lastInboundMessageAt: Date | null;
  now?: Date;
}): OutboundMessagePolicyCheck {
  if (!input.hasOptIn) {
    return { allowed: false, reason: "Contato sem opt-in registrado — nenhuma mensagem pode ser enviada, nem template." };
  }
  if (input.messageType === "template") {
    return { allowed: true };
  }
  if (!input.lastInboundMessageAt || !isWithinCustomerServiceWindow(input.lastInboundMessageAt, input.now)) {
    return { allowed: false, reason: "Janela de atendimento de 24h fechada — só mensagem de template é permitida." };
  }
  return { allowed: true };
}

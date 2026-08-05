import { checkOutboundMessagePolicy, isWithinCustomerServiceWindow } from "../src/policy/window.js";

// Lógica pura (doc 09 §3 "política") — roda hoje, sem nenhuma credencial de WhatsApp.
const now = new Date("2026-08-05T12:00:00Z");
const insideWindow = new Date("2026-08-05T00:00:00Z");
const outsideWindow = new Date("2026-08-03T00:00:00Z");

console.log("[prove-policy-window] janela de 24h aberta (12h atrás):", isWithinCustomerServiceWindow(insideWindow, now));
console.log("[prove-policy-window] janela de 24h fechada (2 dias atrás):", !isWithinCustomerServiceWindow(outsideWindow, now));

console.log(
  "[prove-policy-window] sem opt-in, template bloqueado:",
  checkOutboundMessagePolicy({ messageType: "template", hasOptIn: false, lastInboundMessageAt: null }),
);
console.log(
  "[prove-policy-window] com opt-in, template permitido mesmo fora da janela:",
  checkOutboundMessagePolicy({ messageType: "template", hasOptIn: true, lastInboundMessageAt: outsideWindow, now }),
);
console.log(
  "[prove-policy-window] com opt-in, sessão livre bloqueada fora da janela:",
  checkOutboundMessagePolicy({ messageType: "session", hasOptIn: true, lastInboundMessageAt: outsideWindow, now }),
);
console.log(
  "[prove-policy-window] com opt-in, sessão livre permitida dentro da janela:",
  checkOutboundMessagePolicy({ messageType: "session", hasOptIn: true, lastInboundMessageAt: insideWindow, now }),
);

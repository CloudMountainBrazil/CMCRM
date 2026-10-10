import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.js";
import { initSentry } from "./observability/sentry.js";

// Fase 6, item 5 (doc 10 §3): cedo o bastante para capturar qualquer exceção de render.
initSentry();

// Sem MSW, sem interceptação de rede — critério da Fase 0 (doc 10 §3): "nenhum mock de
// autenticação em lugar nenhum do código". Diferente de a tela navegável de validação do Gate E/src/main.tsx.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.js";

// Sem MSW, sem interceptação de rede — critério da Fase 0 (doc 10 §3): "nenhum mock de
// autenticação em lugar nenhum do código". Diferente de prototype/apps/web/src/main.tsx.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

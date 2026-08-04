import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";

async function enableMocking() {
  const { worker } = await import("mock-data/msw/browser");
  return worker.start({ onUnhandledRequest: "bypass", quiet: true });
}

void enableMocking()
  .catch((error: unknown) => {
    // O MSW exige contexto seguro em alguns navegadores. O protótipo deve
    // continuar navegável no acesso HTTP pela LAN mesmo quando ele falhar.
    console.warn("MSW indisponível; iniciando sem interceptação de rede.", error);
  })
  .finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  });

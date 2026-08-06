import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  // Fase 7 (doc 10 §3): `integrations.spec.ts` mata e reinicia de verdade o processo
  // compartilhado do worker do Temporal (prova real de "renovação sobrevive a um restart") —
  // rodar mais de um arquivo de spec ao mesmo tempo arriscaria outro teste (ex.
  // `documents-and-meetings.spec.ts`, que também depende do worker) cair na janela em que o
  // worker está de propósito fora do ar. Suíte pequena o bastante (10 specs) para serial não
  // custar tempo relevante — determinismo vale mais que paralelismo aqui.
  workers: 1,
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
});

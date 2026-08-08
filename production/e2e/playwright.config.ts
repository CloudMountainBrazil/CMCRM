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
    // Doc 12, Fase 0 (07/08/2026): produção passou a exigir HTTPS real (Keycloak+API via
    // 192.168.3.197, certificado autoassinado dev-cert.pem) para permitir acesso via LAN
    // durante testes manuais — não só localhost. `ignoreHTTPSErrors` é necessário porque
    // esse certificado é autoassinado (CN=cmcrm-dev) e não está em nenhuma cadeia de
    // confiança do sistema; aceitável aqui porque é ambiente de dev local, nunca produção
    // real. Chamadas diretas de API dentro dos specs usam `process.env.CMCRM_API_URL_BASE`
    // (mesmo padrão já usado por `sla-reassignment.spec.ts` desde a Fase 3) — exporte
    // CMCRM_API_URL_BASE=https://192.168.3.197:3000/api antes de `pnpm test`.
    baseURL: "https://192.168.3.197:5173",
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
});

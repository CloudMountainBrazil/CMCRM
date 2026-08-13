/**
 * Fase 4 do doc 14 — o `.env` do e2e passa a ser carregado **aqui**, uma vez, em vez de por um
 * `import "dotenv/config"` no topo de cada spec.
 *
 * Fecha a recomendação registrada no §4.3 item 14: 15 specs não carregavam o `.env` e só
 * funcionavam por efeito colateral da ordem de execução (outro spec importava `dotenv/config` no
 * mesmo processo e populava `CMCRM_API_URL_BASE` para os seguintes). A Fase 1 corrigiu os 15 um
 * a um; enquanto o carregamento dependesse de cada arquivo lembrar de fazê-lo, qualquer spec novo
 * reintroduziria o bug — inclusive os desta fase, que precisam de `ECONODATA_API_KEY`.
 *
 * `production/.env` entra junto porque é onde vive a credencial real da Econodata (D05 tira ela
 * do `.env` para o banco no runtime da aplicação; o e2e ainda precisa dela para CONFIGURAR a
 * integração pela API, que é justamente o que o teste prova).
 */
import { config as loadEnv } from "dotenv";
import { defineConfig } from "@playwright/test";

loadEnv();
loadEnv({ path: new URL("../.env", import.meta.url).pathname });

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

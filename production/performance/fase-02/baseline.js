import http from "k6/http";
import { check, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";

/**
 * Baseline de performance k6 (Fase 2, task #9). Alvo: servidor de BENCHMARK dedicado
 * (production/apps/api/test/perf/bootstrap-perf-server.ts), NUNCA banco/host de produção —
 * 127.0.0.1:3099 é o único host possível aqui (regra de segurança do programa).
 *
 * 3 cenários, um por endpoint real medido nesta fase:
 *   - GET /approvals                       (ApprovalsModule)
 *   - GET /analytics/pipeline-overview     (AnalyticsModule)
 *   - GET /report-definitions              (ReportDefinitionsModule)
 *
 * Carga MODERADA de propósito (regra de segurança do programa): 15 VUs constantes por 30s
 * por cenário — CMCRM é um CRM interno de equipe pequena, não escala de milhares de usuários
 * simultâneos. Cenários rodam em sequência (startTime escalonado) para isolar o p95 de cada
 * endpoint sem um dominar a CPU do outro.
 */
const BASE_URL = "http://127.0.0.1:3099";

const VUS = 15;
const DURATION = "30s";
const GAP = "5s"; // intervalo entre cenários para o processo estabilizar

const approvalsErrors = new Rate("approvals_errors");
const analyticsErrors = new Rate("analytics_errors");
const reportDefsErrors = new Rate("report_definitions_errors");
const approvalsDuration = new Trend("approvals_duration", true);
const analyticsDuration = new Trend("analytics_duration", true);
const reportDefsDuration = new Trend("report_definitions_duration", true);

export const options = {
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
  scenarios: {
    approvals: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      exec: "hitApprovals",
      startTime: "0s",
    },
    analytics_pipeline_overview: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      exec: "hitAnalytics",
      startTime: `${30 + 5}s`, // após approvals + gap
    },
    report_definitions: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      exec: "hitReportDefinitions",
      startTime: `${(30 + 5) * 2}s`, // após analytics + gap
    },
  },
  thresholds: {
    // Sugestão inicial ampla — RESUMO.md registra os números REAIS medidos e propõe o
    // budget final a partir deles (não é para travar esta primeira execução de baseline).
    "http_req_duration{scenario:approvals}": ["p(95)<800"],
    "http_req_duration{scenario:analytics_pipeline_overview}": ["p(95)<800"],
    "http_req_duration{scenario:report_definitions}": ["p(95)<800"],
    approvals_errors: ["rate<0.01"],
    analytics_errors: ["rate<0.01"],
    report_definitions_errors: ["rate<0.01"],
  },
};

export function hitApprovals() {
  const res = http.get(`${BASE_URL}/approvals`, { tags: { name: "approvals" } });
  const ok = check(res, { "status 200": (r) => r.status === 200 });
  approvalsErrors.add(!ok);
  approvalsDuration.add(res.timings.duration);
  sleep(0.2);
}

export function hitAnalytics() {
  const res = http.get(`${BASE_URL}/analytics/pipeline-overview`, {
    tags: { name: "analytics_pipeline_overview" },
  });
  const ok = check(res, { "status 200": (r) => r.status === 200 });
  analyticsErrors.add(!ok);
  analyticsDuration.add(res.timings.duration);
  sleep(0.2);
}

export function hitReportDefinitions() {
  const res = http.get(`${BASE_URL}/report-definitions`, {
    tags: { name: "report_definitions" },
  });
  const ok = check(res, { "status 200": (r) => r.status === 200 });
  reportDefsErrors.add(!ok);
  reportDefsDuration.add(res.timings.duration);
  sleep(0.2);
}

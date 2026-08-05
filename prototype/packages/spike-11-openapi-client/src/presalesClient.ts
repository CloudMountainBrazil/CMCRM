import createClient from "openapi-fetch";
import type { paths } from "./generated/presales-propostas.js";

// Cliente para a integração bidirecional Propostas <-> PreSales Compliance Platform (doc 07
// §1.2.1, decisão #10). ATENÇÃO: o endpoint de máquina que este cliente chama (/api/external/
// cmcrm/v1/*) ainda NÃO existe em home-comercial-01 — a spec foi desenhada, não extraída de
// código real (ver openapi/presales-propostas.v1.yaml, cabeçalho). Este cliente compila e está
// pronto para uso assim que o PreSales implementar o endpoint espelho. Ver ADR 0011 §4.

export interface PresalesClientOptions {
  baseUrl: string;
  apiKey: string;
}

export function createPresalesClient(opts: PresalesClientOptions) {
  return createClient<paths>({
    baseUrl: opts.baseUrl,
    headers: { Authorization: `Bearer ${opts.apiKey}` },
  });
}

export type PresalesClient = ReturnType<typeof createPresalesClient>;

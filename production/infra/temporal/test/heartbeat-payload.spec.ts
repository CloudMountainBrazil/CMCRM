import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { describe, expect, it, vi } from "vitest";
import { coletarLogsRecentes, MAX_LOGS_POR_HEARTBEAT, normalizarNivel } from "../src/platform/logs-collector.js";
import { agregarPorPacote, interpretarSaidaDoAudit } from "../src/platform/vulnerability-scan.js";
import { coletarSystemInfo } from "../src/platform/system-info.js";
import { montarPayloadDoHeartbeat } from "../src/platform/heartbeat-payload.js";
import { logger } from "../src/observability/logger.js";

/**
 * `montarPayloadDoHeartbeat` chama três coletas além da de logs (scan de vulnerabilidade, config
 * snapshot, checagem de serviços) e todas tocam banco ou processo real. O teste abaixo só quer
 * provar UMA coisa — que sem endereço de Loki a coleta de logs é pulada em silêncio — então as
 * outras três são substituídas por dublês inertes: sem isso, um `pnpm audit` de verdade ou um
 * `db` incompleto tornariam o teste lento ou frágil por um motivo que não é o dele.
 */
vi.mock("../src/platform/vulnerability-scan.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/platform/vulnerability-scan.js")>();
  return { ...real, rodarScanDeVulnerabilidade: vi.fn(async () => null) };
});
vi.mock("../src/platform/system-info.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/platform/system-info.js")>();
  return { ...real, coletarConfigSnapshot: vi.fn(async () => ({})) };
});
vi.mock("../src/platform/services-check.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/platform/services-check.js")>();
  return { ...real, coletarStatusDosServicos: vi.fn(async () => []) };
});
vi.mock("../src/platform/logs-collector.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/platform/logs-collector.js")>();
  // `vi.fn(real.coletarLogsRecentes)` delega para a implementação de verdade — os testes de
  // "coleta de logs a partir do Loki" abaixo continuam batendo em código real, só ganham de
  // brinde a possibilidade de conferir SE foram chamados.
  return { ...real, coletarLogsRecentes: vi.fn(real.coletarLogsRecentes) };
});

/**
 * Fase 3 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 1.
 *
 * As fixtures deste arquivo **não foram escritas à mão**: são a saída crua de `pnpm audit --json`
 * e de duas consultas reais ao Loki do `cmcrm-dev-01`, capturadas em 23/08/2026 e gravadas sem
 * edição. É a diferença entre provar o mapeamento e provar que ele bate com o que eu imaginei que
 * o comando devolvia — e o plano nomeia o formato do `pnpm audit` como o risco desta fase
 * justamente porque ele NÃO é o do `npm audit` que o PreSales trata.
 */

const AQUI = dirname(fileURLToPath(import.meta.url));
const fixture = (nome: string) => readFileSync(join(AQUI, "fixtures", nome), "utf8");

describe("pnpm audit: o formato real, não o do npm", () => {
  const bruta = fixture("pnpm-audit-real.json");
  const cru = JSON.parse(bruta) as {
    advisories: Record<string, { module_name: string; severity: string }>;
    metadata: { vulnerabilities: Record<string, number> };
  };

  it("a saída crua tem `advisories` por aviso, e NÃO `vulnerabilities` por pacote", () => {
    // Se esta asserção cair, o pnpm mudou de formato e o mapeamento inteiro precisa ser revisto —
    // que é exatamente o alarme que se quer.
    expect(Object.keys(cru)).toContain("advisories");
    expect(cru).not.toHaveProperty("vulnerabilities");
    expect(Object.keys(cru.advisories).length).toBe(33);
  });

  it("33 avisos reais colapsam em 3 pacotes — e é por isso que a agregação existe", () => {
    // Sem agregar, `axios` sozinho mandaria 25 findings com o mesmo `package_name`. Medido do lado
    // do CMSaaS: 25 upserts concorrentes na mesma chave única não falham (é
    // `INSERT ... ON CONFLICT DO UPDATE`) — a severidade que fica é a de quem escreveu por último,
    // que é arbitrário. Um `critical` viraria `low` na tela sem nenhum erro.
    const porPacoteNoCru = new Set(Object.values(cru.advisories).map((a) => a.module_name));
    expect(porPacoteNoCru).toEqual(new Set(["axios", "minimist", "lodash"]));

    const findings = agregarPorPacote(cru.advisories as never);
    expect(findings).toHaveLength(3);
    expect(new Set(findings.map((f) => f.package_name))).toEqual(porPacoteNoCru);
  });

  it("a severidade de um pacote é a MAIS ALTA dos avisos dele, conferida contra o cru", () => {
    const findings = agregarPorPacote(cru.advisories as never);
    const minimist = findings.find((f) => f.package_name === "minimist");

    // No cru, `minimist` tem dois avisos: um `moderate` e um `critical`. Ficar com o primeiro que
    // aparecesse deixaria a tela do CMSaaS classificando um crítico como moderado.
    const severidadesNoCru = Object.values(cru.advisories)
      .filter((a) => a.module_name === "minimist")
      .map((a) => a.severity);
    expect(severidadesNoCru.sort()).toEqual(["critical", "moderate"]);
    expect(minimist?.severity).toBe("critical");
  });

  it("o título diz quantos avisos o pacote acumula, para a agregação não virar perda silenciosa", () => {
    const findings = agregarPorPacote(cru.advisories as never);
    const axios = findings.find((f) => f.package_name === "axios");
    expect(axios?.title).toMatch(/\+24 outros avisos neste pacote/);
  });

  it("os contadores saem do `metadata` do cru, com `moderate` virando `medium` na fronteira", () => {
    const laudo = interpretarSaidaDoAudit(bruta);
    expect(laudo.critical_count).toBe(cru.metadata.vulnerabilities.critical);
    expect(laudo.high_count).toBe(cru.metadata.vulnerabilities.high);
    // O contrato do CMSaaS chama de `medium` o que o audit chama de `moderate`. É a única
    // tradução de nome na fronteira, e ela acontece só aqui.
    expect(laudo.medium_count).toBe(cru.metadata.vulnerabilities.moderate);
    expect(laudo.low_count).toBe(cru.metadata.vulnerabilities.low);
    expect(laudo.medium_count).toBe(17);
    expect(laudo.critical_count).toBe(1);
  });

  it("`fix_available` é derivado de `patched_versions`, que é tudo que o pnpm dá", () => {
    const laudo = interpretarSaidaDoAudit(bruta);
    const lodash = laudo.findings.find((f) => f.package_name === "lodash");
    // No cru: instalada 4.17.15, corrigida em >=4.17.21 — mesmo major, correção não quebra.
    expect(lodash?.fix_available).toBe(true);
    expect(lodash?.fix_is_breaking).toBe(false);
  });

  it("uma correção que exige subir de major é marcada como quebra", () => {
    const findings = agregarPorPacote({
      "1": {
        id: 1,
        module_name: "pacote-fake",
        severity: "high",
        title: "t",
        url: "u",
        patched_versions: ">=3.0.0",
        findings: [{ version: "2.4.1", paths: [".>pacote-fake"] }],
      },
    } as never);
    expect(findings[0]?.fix_is_breaking).toBe(true);
  });

  it("`patched_versions: <0.0.0` significa que não há correção", () => {
    const findings = agregarPorPacote({
      "1": {
        id: 1,
        module_name: "sem-conserto",
        severity: "high",
        patched_versions: "<0.0.0",
        findings: [{ version: "1.0.0", paths: [".>sem-conserto"] }],
      },
    } as never);
    expect(findings[0]?.fix_available).toBe(false);
  });

  it("um pacote transitivo reporta por quem entrou; um direto não inventa causa raiz", () => {
    const findings = agregarPorPacote({
      "1": {
        id: 1,
        module_name: "brace-expansion",
        severity: "low",
        patched_versions: ">=1.1.12",
        findings: [{ version: "1.1.11", paths: [".>glob>minimatch>brace-expansion"] }],
      },
      "2": {
        id: 2,
        module_name: "direto",
        severity: "low",
        patched_versions: ">=2.0.0",
        findings: [{ version: "1.0.0", paths: [".>direto"] }],
      },
    } as never);
    expect(findings.find((f) => f.package_name === "brace-expansion")?.root_cause).toBe("glob");
    expect(findings.find((f) => f.package_name === "direto")?.root_cause).toBeUndefined();
  });
});

describe("coleta de logs a partir do Loki", () => {
  const graves = fixture("loki-graves-real.json");
  const rotina = fixture("loki-rotina-real.json");

  function fetchDeFixture(): typeof fetch {
    let chamada = 0;
    return (async (url: string) => {
      chamada += 1;
      const query = new URL(url).searchParams.get("query") ?? "";
      const corpo = query.includes("level=~") ? graves : rotina;
      return { ok: true, status: 200, json: async () => JSON.parse(corpo) } as Response;
    }) as unknown as typeof fetch;
  }

  it("mapeia uma linha REAL do Loki para os quatro campos do contrato do CMSaaS", async () => {
    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl: fetchDeFixture() });
    expect(r.erro).toBeUndefined();
    expect(r.logs.length).toBeGreaterThan(0);

    const primeiro = r.logs[0]!;
    expect(primeiro.level).toBe("WARN");
    expect(primeiro.message).toContain("Unsupported route path");
    // `operation` sai do `context` que o NestJS anexa — o campo que diz o que estava acontecendo.
    expect(primeiro.operation).toBe("LegacyRouteConverter");
    expect(new Date(primeiro.timestamp).getFullYear()).toBeGreaterThan(2020);
  });

  it("NÃO deixa vazar `resources`: caminho do processo, PID e dono ficam na máquina", async () => {
    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl: fetchDeFixture() });
    const serializado = JSON.stringify(r.logs);

    // A linha crua do Loki carrega tudo isto. O envio é montado por lista de permissão, campo a
    // campo — um `{...attributes}` herdaria em silêncio qualquer campo que uma instrumentação
    // futura anexe, inclusive corpo de requisição.
    expect(fixture("loki-graves-real.json")).toContain("process.owner");
    expect(serializado).not.toContain("process.owner");
    expect(serializado).not.toContain("process.pid");
    expect(serializado).not.toContain("/home/sakae");
    expect(serializado).not.toContain("host.id");
  });

  it("o metadado que viaja é só o que foi escolhido", async () => {
    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl: fetchDeFixture() });
    for (const log of r.logs) {
      for (const chave of Object.keys(log.safe_metadata ?? {})) {
        expect(["service", "method", "route", "status_code", "duration_ms"]).toContain(chave);
      }
    }
  });

  it("níveis graves e rotina são DUAS consultas, e a grave não é truncada pela rotina", async () => {
    const consultas: string[] = [];
    const fetchImpl = (async (url: string) => {
      const query = new URL(url).searchParams.get("query") ?? "";
      consultas.push(query);
      const muitos = {
        status: "success",
        data: {
          resultType: "streams",
          result: [
            {
              stream: { service_name: "cmcrm-api", level: query.includes("!~") ? "INFO" : "ERROR" },
              values: Array.from({ length: 600 }, (_, i) => [
                `${1787521671384000000 + i}`,
                JSON.stringify({ body: `linha ${i}`, severity: query.includes("!~") ? "info" : "error" }),
              ]),
            },
          ],
        },
      };
      return { ok: true, status: 200, json: async () => muitos } as Response;
    }) as unknown as typeof fetch;

    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl });

    expect(consultas).toHaveLength(2);
    expect(consultas[0]).toContain("level=~");
    expect(consultas[1]).toContain("level!~");

    // O teto do contrato do CMSaaS é 500 e ele RECUSA o heartbeat inteiro acima disso (Zod
    // `.max()`, não truncamento). Quem cai no corte é rotina, nunca o grave: uma rajada de INFO
    // não pode empurrar um ERROR para fora e fazer a instalação parecer saudável.
    expect(r.logs).toHaveLength(MAX_LOGS_POR_HEARTBEAT);
    expect(r.logs.every((l) => l.level === "ERROR")).toBe(true);
  });

  it("Loki fora do ar NÃO derruba o heartbeat: devolve o motivo e segue com zero logs", async () => {
    const fetchImpl = (async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:3101");
    }) as unknown as typeof fetch;

    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl });
    expect(r.logs).toEqual([]);
    expect(r.erro).toContain("ECONNREFUSED");
  });

  it("uma linha que não é JSON continua sendo um log, em vez de sumir", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: "success",
        data: { resultType: "streams", result: [{ stream: { service_name: "x", level: "ERROR" }, values: [["1787521671384000000", "pânico do kernel"]] }] },
      }),
    })) as unknown as typeof fetch;

    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl });
    expect(r.logs[0]?.message).toBe("pânico do kernel");
    expect(r.logs[0]?.level).toBe("ERROR");
  });
});

describe("coleta de logs vira opt-in: sem endereço, sem tentativa e sem aviso", () => {
  // O antigo padrão (`LOKI_PADRAO`) apontava para o Loki do `cmcrm-dev-01`, mas o instalador do
  // cliente não sobe Loki nenhum: toda instalação batia nele, falhava e avisava a cada heartbeat,
  // para sempre. Esta prova fecha a lacuna: sem endereço configurado, `coletarLogsRecentes` nem é
  // chamada, e nenhum warn sai por causa disso.

  /** Só sabe responder ao `SELECT` de `lerEstado`: nenhuma linha, primeiro heartbeat da vida. */
  function dbSemHistorico(): Kysely<Database> {
    const consulta = {
      select: () => consulta,
      where: () => consulta,
      executeTakeFirst: async () => undefined,
    };
    return { selectFrom: () => consulta } as unknown as Kysely<Database>;
  }

  it("sem CMCRM_LOKI_URL e sem opts.lokiUrl, o payload sai sem logs e sem warn", async () => {
    delete process.env.CMCRM_LOKI_URL;
    const espiaWarn = vi.spyOn(logger, "warn");
    (coletarLogsRecentes as unknown as ReturnType<typeof vi.fn>).mockClear();

    try {
      const payload = await montarPayloadDoHeartbeat(dbSemHistorico());

      expect(coletarLogsRecentes).not.toHaveBeenCalled();
      expect(payload.body.logs).toEqual([]);
      expect(payload.logsEnviados).toBe(0);
      expect(payload.logsErro).toBeUndefined();
      expect(espiaWarn).not.toHaveBeenCalled();
    } finally {
      espiaWarn.mockRestore();
    }
  });
});

describe("system_info", () => {
  it("preenche os cinco campos que o heartbeat nunca mandou", () => {
    const info = coletarSystemInfo();
    // Antes desta fase só saíam `node_version`, `app_version` e `app_git_sha`, e a tela de
    // instalações do CMSaaS exibia traço no lugar dos outros.
    expect(info.os_platform).toMatch(/linux/i);
    expect(info.cpu_cores).toBeGreaterThan(0);
    expect(info.cpu_load_percent).toBeGreaterThanOrEqual(0);
    expect(info.cpu_load_percent).toBeLessThanOrEqual(100);
    expect(info.total_memory_mb).toBeGreaterThan(0);
    expect(info.memory_used_mb).toBeGreaterThan(0);
    expect(info.memory_used_mb).toBeLessThanOrEqual(info.total_memory_mb);
    expect(info.node_version).toBe(process.version);
  });

  // F12 — o disco. Escrito pela ótica do que NÃO pode sair, porque o defeito plausível aqui é
  // silencioso: uma conta errada de blocos não quebra o heartbeat, só enche o medidor da tela do
  // CMSaaS com um número que ninguém confere contra o `df`.
  it("não reporta disco impossível", () => {
    const info = coletarSystemInfo();

    // Ausente é resposta legítima (um filesystem que recuse `statfs`), mas AUSENTE é diferente de
    // ZERO: um total zerado viraria divisão por zero do outro lado.
    if (info.disk_total_mb === undefined) {
      expect(info.disk_used_mb).toBeUndefined();
      return;
    }

    expect(info.disk_total_mb).toBeGreaterThan(0);
    expect(info.disk_used_mb).toBeDefined();
    // Um "usado" negativo (bfree > blocks, que filesystem de rede chega a reportar) desenharia
    // barra invertida.
    expect(info.disk_used_mb!).toBeGreaterThanOrEqual(0);
    expect(info.disk_used_mb!).toBeLessThanOrEqual(info.disk_total_mb!);
    // Se a unidade escapar (bytes no lugar de MB), o número fura qualquer disco real que exista.
    expect(info.disk_total_mb!).toBeLessThan(1024 * 1024 * 100);
  });

  it("não deixa o disco derrubar o resto do heartbeat", () => {
    // A coleta inteira precisa continuar respondendo mesmo que a de disco não tenha resposta: o
    // que não pode acontecer é uma instalação sumir do painel por causa de uma métrica opcional.
    expect(() => coletarSystemInfo()).not.toThrow();
    const info = coletarSystemInfo();
    expect(info.total_memory_mb).toBeGreaterThan(0);
    expect(info.node_version).toBe(process.version);
  });
});

describe("o nível do pino chega como número, e isso trocava o sinal na tela", () => {
  // Achado da execução real desta fase: das 500 entradas do primeiro envio, 94 chegaram com
  // `level: "30"`. A Análise de Logs do CMSaaS pinta por nome (`FATAL`/`ERROR`/`WARN`/`INFO`/
  // `DEBUG`/`TRACE`) e o que não está no mapa cai no cinza de DEBUG — um `50`, que é ERROR,
  // apareceria como ruído de depuração.
  it("traduz a escala numérica do pino", () => {
    expect(normalizarNivel("30")).toBe("INFO");
    expect(normalizarNivel("40")).toBe("WARN");
    expect(normalizarNivel("50")).toBe("ERROR");
    expect(normalizarNivel("60")).toBe("FATAL");
    expect(normalizarNivel("10")).toBe("TRACE");
  });

  it("normaliza apelidos para o vocabulário da tela", () => {
    expect(normalizarNivel("warning")).toBe("WARN");
    expect(normalizarNivel("critical")).toBe("FATAL");
    expect(normalizarNivel("err")).toBe("ERROR");
    expect(normalizarNivel("info")).toBe("INFO");
  });

  it("uma linha com `level` numérico e sem `severity` sai com o nome certo", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: "success",
        data: {
          resultType: "streams",
          result: [
            {
              stream: { service_name: "cmcrm-temporal-worker", level: "50" },
              values: [["1787521671384000000", JSON.stringify({ msg: "falhou", level: 50, body: "falhou" })]],
            },
          ],
        },
      }),
    })) as unknown as typeof fetch;

    const r = await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl });
    expect(r.logs[0]?.level).toBe("ERROR");
    expect(r.logs[0]?.level).not.toBe("50");
  });

  it("o seletor de graves cobre os numéricos — senão um ERROR cai na consulta truncável", async () => {
    // Medido no Loki real: os valores do label `level` são ["30", "40", "INFO", "WARN"]. Com um
    // seletor só de nomes, `40` (WARN) e `50` (ERROR) cairiam na consulta de rotina, que tem teto
    // de 100 e É truncada — o grave seria coletado e descartado sem erro nenhum.
    const consultas: string[] = [];
    const fetchImpl = (async (url: string) => {
      consultas.push(new URL(url).searchParams.get("query") ?? "");
      return { ok: true, status: 200, json: async () => ({ status: "success", data: { resultType: "streams", result: [] } }) } as Response;
    }) as unknown as typeof fetch;

    await coletarLogsRecentes({ lokiUrl: "http://loki.invalido", fetchImpl });
    for (const numerico of ["40", "50", "60"]) {
      expect(consultas[0]).toContain(numerico);
      expect(consultas[1]).toContain(numerico);
    }
    expect(consultas[1]).toContain("level!~");
  });
});

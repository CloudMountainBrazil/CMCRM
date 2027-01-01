/** LOTE16: TODO tipo de evento, de objeto e de código que o sistema grava tem rótulo em português. */
import { describe, expect, it } from "vitest";
import { ACTION_LABEL, ENTITY_TABLE_LABEL } from "../pages/admin/AdminAuditTrailPage.js";
import { CODIGO_LABEL, nomeDaDemanda } from "./codigos.js";

const fontes = import.meta.glob<string>(
  [
    "../../../api/src/**/*.ts",
    "../../../../infra/temporal/src/**/*.ts",
    "../../../../packages/db/src/retention-catalog.ts",
    "!../../../**/*.{spec,test,e2e-spec}.ts",
    "!../../../../**/*.{spec,test,e2e-spec}.ts",
  ],
  { eager: true, import: "default", query: "?raw" },
);
const migracoes = import.meta.glob<string>("../../../../packages/db/migrations/*.ts", {
  eager: true,
  import: "default",
  query: "?raw",
});

const ESCREVE_NA_TRILHA =
  /insertInto\("audit_log"\)|insert into audit_log|inserirEvento|AuditEventService|CmiamAuditoria|auditar\(/;

function colher(codigos: string[], regex: RegExp): string[] {
  const achados = new Set<string>();
  for (const codigo of codigos) for (const m of codigo.matchAll(regex)) achados.add(m[1]!);
  return [...achados].sort();
}

const todas = Object.values(fontes);
const daTrilha = todas.filter((f) => ESCREVE_NA_TRILHA.test(f));
const arquivo = (nome: string) => {
  const achado = Object.entries(fontes).find(([caminho]) => caminho.endsWith(nome));
  expect(achado, `fonte ${nome} não encontrada`).toBeDefined();
  return achado![1];
};
/** Literais do array `const NOME = [...]` (ou `new Set([...])`). */
function literaisDaLista(codigo: string, nome: string): string[] {
  const corpo = new RegExp(`\\b${nome}\\b[^=]*=[^\\[]*\\[([\\s\\S]*?)\\]`).exec(codigo)?.[1] ?? "";
  const semComentario = corpo.replace(/\/\/[^\n]*/g, "");
  return [...semComentario.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!);
}

const semRotulo = (codigos: string[], mapa: Record<string, string>) =>
  codigos.filter((c) => !Object.hasOwn(mapa, c));

describe("todo tipo do código tem rótulo", () => {
  it("ações da trilha, inclusive as montadas em tempo de execução e as das migrações", () => {
    const acoes = [
      ...colher(daTrilha, /\baction: "([a-z_]+(?:\.[a-z_]+)*)"/g),
      ...colher(daTrilha, /"((?:auth|cmiam|privacy|platform|contingency)(?:\.[a-z_]+)+)"/g),
      ...colher(todas, /auditar\(org, "([a-z_]+)"/g).map((e) => `auth.cmiam.${e}`),
      ...literaisDaLista(arquivo("cmiam-security-feed.service.ts"), "TIPOS").map(
        (e) => `contingency.${e}`,
      ),
      ...colher(
        Object.values(migracoes),
        /'((?:(?:auth|cmiam|privacy|platform|contingency)(?:\.[a-z_]+)+)|owner_backfill)'/g,
      ),
    ];
    expect(acoes.length).toBeGreaterThan(60);
    expect(acoes).toContain("retention_purge");
    expect(acoes).toContain("contingency.refusal_set");
    expect(semRotulo(acoes, ACTION_LABEL)).toEqual([]);
  });

  it("tipos de objeto gravados por código e por prazo de guarda", () => {
    const tabelas = [
      ...colher(daTrilha, /\b(?:entity_table|entityTable)(?:: | = |\?\? )"([a-z_]+)"/g),
      ...colher([arquivo("retention-catalog.ts")], /\bkey: "([a-z_]+)"/g),
    ];
    expect(tabelas.length).toBeGreaterThan(25);
    // `retention_purge` grava o tipo de guarda como tipo de objeto.
    expect(semRotulo(tabelas, ENTITY_TABLE_LABEL)).toEqual([]);
  });

  it("avisos, prazos, gatilhos, eventos da demanda, comandos e ações de IA", () => {
    const codigos = [
      ...colher(todas, /\bkind: "([a-z0-9_-]+)"/g),
      ...colher(todas, /\btriggerEvent: "([a-z_.]+)"/g),
      ...colher(todas, /\bactionType: "([a-z_]+)"/g),
      ...colher([arquivo("retention-catalog.ts")], /\bkey: "([a-z_]+)"/g),
      ...literaisDaLista(arquivo("inbound-contract.ts"), "EVENTOS"),
      ...literaisDaLista(arquivo("heartbeat-inbox.ts"), "TIPOS_COM_EXECUTOR"),
    ];
    expect(codigos).toContain("presales_demand");
    expect(codigos).toContain("opportunity.created");
    expect(codigos).toContain("proposal_discarded");
    expect(codigos).toContain("apply_update");
    expect(semRotulo(codigos, CODIGO_LABEL)).toEqual([]);
  });

  it("nenhum rótulo é o próprio código", () => {
    for (const [codigo, rotulo] of Object.entries(CODIGO_LABEL)) expect(rotulo).not.toBe(codigo);
  });

  it("a referência da demanda vira o número dela", () => {
    expect(nomeDaDemanda("cmcrm-1-0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(
      "Demanda de CMPCP nº 1",
    );
    expect(nomeDaDemanda("qualquer outra coisa")).toBeNull();
  });
});

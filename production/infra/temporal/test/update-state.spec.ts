import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import {
  dispararAgendamentoVencido,
  executarApplyUpdate,
  registrarReleaseOferecida,
  gravarEstadoDeAtualizacao,
} from "../src/platform/update-state.js";
import { processarEntradaDoHeartbeat } from "../src/platform/heartbeat-inbox.js";
import type { HeartbeatResponse } from "../src/platform/cmsaas-client.js";

/**
 * Fase 5 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md` (ADR 0013 §2.8) — o Sistema de
 * Atualização do lado do worker, contra o Postgres de TESTE real (5546), não contra dublê.
 *
 * O que precisa ser provado aqui é sobre LINHAS: que `latest_release` deixou de ser descartado,
 * que uma release retratada limpa o estado em vez de deixar a última conhecida no lugar, e que um
 * `apply_update` gera uma linha de histórico que diz **não aplicado** com o motivo — nunca
 * "aplicado". Só o banco responde isso.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos demais specs de infra/temporal).",
  );
}
// A guarda vale para as DUAS conexões, e não só para a do app: quem limpa aqui é o papel migrator,
// e é a conexão dele que teria privilégio para apagar histórico real se apontasse para o banco de
// desenvolvimento (5545). O `.env.test` é carregado primeiro e vence o `.env` do worker (dotenv
// não sobrescreve o que já está definido — o mesmo achado de precedência registrado na Fase 1),
// mas depender de ordem de carregamento para não destruir dado é depender de sorte.
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando antes de qualquer DELETE.",
  );
}

let db: Kysely<Database>;
/** Limpeza pelo papel MIGRATOR: `cmcrm_app` não tem `delete` no histórico, de propósito (migration 0073). */
let dbMigrator: Kysely<Database>;

beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  dbMigrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

/** Ids de comando que este arquivo criou — ver o `afterEach`. */
const idsDeComando: string[] = [];

afterEach(async () => {
  // `platform_commands` é limpa SÓ pelo que este arquivo criou. Um `deleteFrom` sem `where`
  // apagaria o que `heartbeat-inbox.spec.ts` tivesse acabado de gravar — os arquivos rodam em
  // paralelo contra o mesmo banco, e as tabelas de plataforma não têm `organization_id` para
  // separá-los. Isso não é hipótese: foi o que aconteceu na primeira execução desta suíte.
  if (idsDeComando.length > 0) {
    await dbMigrator.deleteFrom("platform_commands").where("cmsaas_command_id", "in", idsDeComando).execute();
    idsDeComando.length = 0;
  }
  // Estas duas são exclusivas desta fase e `platform_update_state` é singleton por construção —
  // não há `where` que separe execuções, e nenhum outro spec as escreve.
  await dbMigrator.deleteFrom("platform_update_history").execute();
  await dbMigrator.deleteFrom("platform_update_state").execute();
});

const VERSAO_ATUAL = { version: "v0.4.0-0-gabc1234", gitSha: "abc1234def5678" };

function releaseOferecida(id: string, version = "v0.5.0") {
  return { id, version, channel: "stable", code_ref: version, published_at: "2026-08-24T10:00:00.000Z" };
}

async function estado() {
  return db.selectFrom("platform_update_state").selectAll().where("id", "=", "singleton").executeTakeFirst();
}

describe("registrarReleaseOferecida", () => {
  it("guarda o que o CMSaaS oferece — o campo que a Fase 2 verificava e descartava", async () => {
    const resultado = await registrarReleaseOferecida(db, releaseOferecida("rel_1"), VERSAO_ATUAL, {
      buscarNotas: async () => ({ ok: true, notes: "## v0.5.0\n\nmuda isto e aquilo", version: "v0.5.0" }),
    });

    expect(resultado.mudou).toBe(true);
    expect(resultado.notasBuscadas).toBe(true);
    const linha = await estado();
    expect(linha?.latest_release_id).toBe("rel_1");
    expect(linha?.latest_release_code_ref).toBe("v0.5.0");
    expect(linha?.latest_release_notes_md).toContain("muda isto e aquilo");
    // A versão ATUAL vem do worker, que é quem sabe calculá-la — a API não recalcula.
    expect(linha?.current_version).toBe(VERSAO_ATUAL.version);
    expect(linha?.current_git_sha).toBe(VERSAO_ATUAL.gitSha);
    expect(linha?.latest_release_seen_at).not.toBeNull();
  });

  it("a mesma release não refaz a busca de notas, mas ATUALIZA a hora da conferência", async () => {
    let buscas = 0;
    await registrarReleaseOferecida(db, releaseOferecida("rel_1"), VERSAO_ATUAL, {
      buscarNotas: async () => {
        buscas += 1;
        return { ok: true, notes: "notas", version: "v0.5.0" };
      },
    });
    const primeira = await estado();

    await new Promise((r) => setTimeout(r, 15));

    const segundo = await registrarReleaseOferecida(db, releaseOferecida("rel_1"), VERSAO_ATUAL, {
      buscarNotas: async () => {
        buscas += 1;
        return { ok: true, notes: "notas", version: "v0.5.0" };
      },
    });

    expect(buscas).toBe(1);
    expect(segundo.mudou).toBe(false);
    const depois = await estado();
    // É esta hora que a tela usa para dizer "conferido há N minutos" em vez de apresentar um dado
    // de até 30 minutos atrás como se fosse de agora.
    expect(new Date(depois!.latest_release_seen_at as unknown as string).getTime()).toBeGreaterThan(
      new Date(primeira!.latest_release_seen_at as unknown as string).getTime(),
    );
  });

  it("notas que falharam na primeira tentativa são buscadas de novo, mesmo sem a release mudar", async () => {
    let buscas = 0;
    await registrarReleaseOferecida(db, releaseOferecida("rel_1"), VERSAO_ATUAL, {
      buscarNotas: async () => {
        buscas += 1;
        return { ok: false };
      },
    });
    expect((await estado())?.latest_release_notes_md).toBeNull();

    await registrarReleaseOferecida(db, releaseOferecida("rel_1"), VERSAO_ATUAL, {
      buscarNotas: async () => {
        buscas += 1;
        return { ok: true, notes: "chegaram agora", version: "v0.5.0" };
      },
    });

    expect(buscas).toBe(2);
    expect((await estado())?.latest_release_notes_md).toBe("chegaram agora");
  });

  it("release retratada LIMPA o estado, em vez de deixar a última conhecida oferecida para sempre", async () => {
    await registrarReleaseOferecida(db, releaseOferecida("rel_1"), VERSAO_ATUAL, {
      buscarNotas: async () => ({ ok: true, notes: "notas", version: "v0.5.0" }),
    });
    expect((await estado())?.latest_release_id).toBe("rel_1");

    // O CMSaaS deixou de oferecer qualquer release (retratada, ou canal mudou).
    await registrarReleaseOferecida(db, null, VERSAO_ATUAL, { buscarNotas: async () => ({ ok: true, notes: "x" }) });

    const linha = await estado();
    expect(linha?.latest_release_id).toBeNull();
    expect(linha?.latest_release_version).toBeNull();
    expect(linha?.latest_release_notes_md).toBeNull();
    // A versão atual e a hora da conferência continuam — o que sumiu foi a oferta, não o resto.
    expect(linha?.current_version).toBe(VERSAO_ATUAL.version);
    expect(linha?.latest_release_seen_at).not.toBeNull();
  });
});

describe("executarApplyUpdate", () => {
  const gitFalso = async (args: string[]): Promise<string> => {
    if (args[0] === "rev-parse") return "abc1234\n";
    if (args[0] === "diff") return "production/apps/web/src/x.tsx\nproduction/packages/db/migrations/0074_y.ts\n";
    if (args[0] === "rev-list") return "7\n";
    return "";
  };

  it("registra a solicitação no histórico com o desfecho NÃO APLICADO e o plano por peça", async () => {
    const detalhe = await executarApplyUpdate(
      db,
      { release_id: "rel_1", code_ref: "v0.5.0" },
      VERSAO_ATUAL,
      { repoDir: "/irrelevante", aplicacaoHabilitada: false, executarGit: gitFalso },
    );

    expect(detalhe).toContain("NÃO aplicado");
    expect(detalhe).toContain("não existe servidor de produção");

    const linha = await db.selectFrom("platform_update_history").selectAll().executeTakeFirst();
    expect(linha?.origin).toBe("cmsaas_command");
    expect(linha?.outcome).toBe("nao_aplicado");
    expect(linha?.code_ref).toBe("v0.5.0");
    expect(linha?.version_before).toBe(VERSAO_ATUAL.version);
    // `aplicado` seria uma mentira lida daqui a um ano ao lado de um `completed` do CMSaaS.
    expect(linha?.outcome).not.toBe("aplicado");

    // `jsonb` volta do driver já desserializado — o `ColumnType` da coluna diz `unknown` na
    // leitura justamente porque o que sai não é a string que entrou.
    const plano = linha?.plan_json as {
      pecas: { chave: string; verbo: string }[];
      migrationsNovas: string[];
    };
    expect(plano.migrationsNovas).toEqual(["0074_y.ts"]);
    expect(plano.pecas.find((p) => p.chave === "temporal")?.verbo).toBe("drenar");
    expect(plano.pecas.find((p) => p.chave === "banco_de_teste")?.verbo).toBe("nao_tocar");
  });

  it("comando sem `code_ref` não vira plano nenhum — vira uma linha dizendo que faltava o alvo", async () => {
    const detalhe = await executarApplyUpdate(db, { release_id: "rel_1" }, VERSAO_ATUAL, {
      repoDir: "/irrelevante",
      aplicacaoHabilitada: false,
      executarGit: gitFalso,
    });

    expect(detalhe).toContain("sem `code_ref`");
    const linha = await db.selectFrom("platform_update_history").selectAll().executeTakeFirst();
    expect(linha?.outcome).toBe("nao_aplicado");
    expect(linha?.plan_json).toBeNull();
  });

  it("avisa quando o comando aponta para release diferente da que o CMSaaS oferecia", async () => {
    await gravarEstadoDeAtualizacao(db, {
      latest_release_id: "rel_oferecida",
      latest_release_version: "v0.5.0",
      latest_release_code_ref: "v0.5.0",
    });

    const detalhe = await executarApplyUpdate(db, { release_id: "rel_outra", code_ref: "v0.9.9" }, VERSAO_ATUAL, {
      repoDir: "/irrelevante",
      aplicacaoHabilitada: false,
      executarGit: gitFalso,
    });

    expect(detalhe).toContain("diferente da que o CMSaaS oferecia");
    expect(detalhe).toContain("v0.5.0");
  });
});

describe("apply_update pelo caminho do inbox (a ponta que o CMSaaS aciona)", () => {
  function resposta(commandId: string): HeartbeatResponse {
    return {
      success: true,
      commands: [{ id: commandId, type: "apply_update", payload: { release_id: "rel_1", code_ref: "v0.5.0" } }],
      commands_signature_v2: "irrelevante-o-verificador-e-injetado",
      latest_release: releaseOferecida("rel_1"),
    };
  }

  it("com executor injetado, EXECUTA — e o que ele executa é registrar, não aplicar", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsDeComando.push(commandId);
    let acked = false;

    await processarEntradaDoHeartbeat(db, resposta(commandId), {
      ackCommand: async () => {
        acked = true;
        return { ok: true };
      },
      verifyCommands: () => true,
      executores: {
        aplicarAtualizacao: (payload) =>
          executarApplyUpdate(db, payload, VERSAO_ATUAL, {
            repoDir: "/irrelevante",
            aplicacaoHabilitada: false,
            executarGit: async (args) => (args[0] === "rev-parse" ? "abc\n" : args[0] === "rev-list" ? "1\n" : "production/apps/web/x.tsx\n"),
          }),
      },
    });

    const comando = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();

    expect(acked).toBe(true);
    // LOTE11: registrar o pedido não é aplicar; o desfecho e o ack dizem isso.
    expect(comando?.outcome).toBe("nao_executado");
    // A distinção
    // importa: um `completed` na tela do CMSaaS não pode ser lido como "o CMCRM foi atualizado".
    expect(comando?.outcome_detail).toContain("NÃO aplicado");

    const historico = await db.selectFrom("platform_update_history").selectAll().execute();
    expect(historico).toHaveLength(1);
    expect(historico[0]?.outcome).toBe("nao_aplicado");
  });

  it("sem executor injetado (o reenvio da mesma rodada), volta a registrado_sem_executor e diz por quê", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsDeComando.push(commandId);

    await processarEntradaDoHeartbeat(db, resposta(commandId), {
      ackCommand: async () => ({ ok: true }),
      verifyCommands: () => true,
    });

    const comando = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(comando?.outcome).toBe("registrado_sem_executor");
    expect(comando?.outcome_detail).toContain("não existe servidor de produção");
    // Sem executor, nada entra no histórico de atualizações: registrar duas vezes o mesmo comando
    // (uma pelo executor, outra pelo caminho sem executor) faria a tela contar solicitações que
    // não existiram.
    expect(await db.selectFrom("platform_update_history").selectAll().execute()).toHaveLength(0);
  });
});

describe("dispararAgendamentoVencido", () => {
  const gitFalso = async (args: string[]): Promise<string> => {
    if (args[0] === "rev-parse") return "abc1234\n";
    if (args[0] === "diff") return "production/infra/temporal/src/worker.ts\n";
    if (args[0] === "rev-list") return "4\n";
    return "";
  };

  it("não dispara nada quando não há agendamento", async () => {
    const r = await dispararAgendamentoVencido(db, VERSAO_ATUAL, { repoDir: "/x", executarGit: gitFalso });
    expect(r.disparou).toBe(false);
    expect(await db.selectFrom("platform_update_history").selectAll().execute()).toHaveLength(0);
  });

  it("não dispara antes da hora — e o agendamento continua de pé", async () => {
    const daqui1h = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await gravarEstadoDeAtualizacao(db, {
      scheduled_release_id: "rel_1",
      scheduled_release_version: "v0.5.0",
      scheduled_code_ref: "v0.5.0",
      scheduled_for: daqui1h,
      scheduled_by_name: "Alguém",
    });

    const r = await dispararAgendamentoVencido(db, VERSAO_ATUAL, { repoDir: "/x", executarGit: gitFalso });

    expect(r.disparou).toBe(false);
    const linha = await estado();
    expect(linha?.scheduled_for).not.toBeNull();
    expect(await db.selectFrom("platform_update_history").selectAll().execute()).toHaveLength(0);
  });

  it("dispara quando a hora chegou, registra no histórico e LIMPA o agendamento", async () => {
    const jaPassou = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await gravarEstadoDeAtualizacao(db, {
      scheduled_release_id: "rel_1",
      scheduled_release_version: "v0.5.0",
      scheduled_code_ref: "v0.5.0",
      scheduled_for: jaPassou,
      scheduled_by_name: "Fulana de Tal",
    });

    const r = await dispararAgendamentoVencido(db, VERSAO_ATUAL, { repoDir: "/x", executarGit: gitFalso });

    expect(r.disparou).toBe(true);
    expect(r.detalhe).toContain("Fulana de Tal");
    expect(r.detalhe).toContain("NÃO aplicado");

    const linha = await estado();
    // Limpo, e limpo ANTES do registro: um agendamento vencido que sobrevivesse dispararia de novo
    // a cada heartbeat, uma linha de histórico a cada meia hora, para sempre.
    expect(linha?.scheduled_for).toBeNull();
    expect(linha?.scheduled_code_ref).toBeNull();

    const historico = await db.selectFrom("platform_update_history").selectAll().executeTakeFirst();
    expect(historico?.origin).toBe("agendamento");
    expect(historico?.outcome).toBe("nao_aplicado");
    expect(historico?.requested_by_name).toBe("Fulana de Tal");
    const plano = historico?.plan_json as { tocaTemporal: boolean; pecas: { chave: string; verbo: string }[] };
    // O plano é do momento do DISPARO, não do momento em que se agendou: o que muda entre as duas
    // horas é justamente o que o administrador precisa saber.
    expect(plano.tocaTemporal).toBe(true);
    expect(plano.pecas.find((p) => p.chave === "temporal")?.verbo).toBe("drenar");
  });

  it("um segundo heartbeat depois do disparo não repete o registro", async () => {
    await gravarEstadoDeAtualizacao(db, {
      scheduled_release_id: "rel_1",
      scheduled_code_ref: "v0.5.0",
      scheduled_for: new Date(Date.now() - 1000).toISOString(),
      scheduled_by_name: "Alguém",
    });

    await dispararAgendamentoVencido(db, VERSAO_ATUAL, { repoDir: "/x", executarGit: gitFalso });
    await dispararAgendamentoVencido(db, VERSAO_ATUAL, { repoDir: "/x", executarGit: gitFalso });

    expect(await db.selectFrom("platform_update_history").selectAll().execute()).toHaveLength(1);
  });
});

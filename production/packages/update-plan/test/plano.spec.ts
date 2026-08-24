import { describe, it, expect } from "vitest";
import { montarPlanoDeAtualizacao, refComparavel, type PecaDoPlano } from "../src/index.js";

/**
 * Fase 5 do doc 14, item 4 (D7). O que estes casos guardam não é "o plano tem cinco peças" — é o
 * VERBO de cada uma, que é onde D7 erra de um jeito silencioso: um plano que diz `restaurar` sobre
 * o Temporal roda sem erro nenhum e reenvia e-mail para cliente.
 */

function git(mapa: Record<string, string>) {
  return async (args: string[]): Promise<string> => {
    const chave = args.join(" ");
    for (const [prefixo, saida] of Object.entries(mapa)) {
      if (chave.startsWith(prefixo)) return saida;
    }
    throw new Error(`git ${chave}: não previsto neste caso`);
  };
}

const REV_PARSE_OK = { "rev-parse": "abc1234\n" };

function peca(pecas: PecaDoPlano[], chave: PecaDoPlano["chave"]): PecaDoPlano {
  const encontrada = pecas.find((p) => p.chave === chave);
  if (!encontrada) throw new Error(`peça ${chave} ausente do plano`);
  return encontrada;
}

describe("plano de atualização por peça (D7)", () => {
  it("o Temporal é sempre DRENADO, mesmo quando a atualização não toca em infra/temporal", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({
        ...REV_PARSE_OK,
        diff: "production/apps/web/src/App.tsx\n",
        "rev-list": "3\n",
      }),
    });

    const temporal = peca(plano.pecas, "temporal");
    expect(plano.tocaTemporal).toBe(false);
    expect(temporal.verbo).toBe("drenar");
    expect(temporal.afetadaPelaAtualizacao).toBe(true);
    // A proibição precisa estar escrita no plano que o administrador lê, não só no código.
    expect(temporal.motivo).toContain("NUNCA restaurar o histórico do Temporal");
  });

  it("nenhuma peça pode ter o verbo `restaurar` sobre o Temporal ou sobre o banco de teste", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({
        ...REV_PARSE_OK,
        diff: "production/infra/temporal/src/worker.ts\nproduction/packages/db/migrations/0074_x.ts\n",
        "rev-list": "9\n",
      }),
    });

    expect(peca(plano.pecas, "temporal").verbo).not.toBe("restaurar");
    expect(peca(plano.pecas, "banco_de_teste").verbo).toBe("nao_tocar");
    // Mesmo com o diff mexendo em infra/temporal, o verbo não muda: drenar continua sendo o certo.
    expect(peca(plano.pecas, "temporal").verbo).toBe("drenar");
  });

  it("o Keycloak fica FORA quando a atualização não o toca", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({
        ...REV_PARSE_OK,
        diff: "production/apps/api/src/main.ts\n",
        "rev-list": "1\n",
      }),
    });

    const keycloak = peca(plano.pecas, "keycloak");
    expect(plano.tocaKeycloak).toBe(false);
    expect(keycloak.verbo).toBe("nao_tocar");
    expect(keycloak.afetadaPelaAtualizacao).toBe(false);
    expect(keycloak.passos.join(" ")).toContain(
      "Em nenhuma hipótese restaurar o banco do Keycloak",
    );
  });

  it("o Keycloak entra como REAPLICAR quando a atualização o toca — e nunca como restaurar", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({
        ...REV_PARSE_OK,
        diff: "production/infra/keycloak/scripts/bootstrap-realm.ts\n",
        "rev-list": "2\n",
      }),
    });

    const keycloak = peca(plano.pecas, "keycloak");
    expect(plano.tocaKeycloak).toBe(true);
    expect(keycloak.verbo).toBe("reaplicar");
    expect(keycloak.motivo).toContain("TOTP");
  });

  it("migration nova acende o backup do banco da aplicação, e a lista sai do diff real", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({
        ...REV_PARSE_OK,
        diff:
          "production/packages/db/migrations/0073_platform_update_state.ts\n" +
          "production/packages/db/migrations/0074_outra.ts\n" +
          "production/apps/web/src/x.tsx\n",
        "rev-list": "12\n",
      }),
    });

    expect(plano.migrationsNovas).toEqual(["0073_platform_update_state.ts", "0074_outra.ts"]);
    const banco = peca(plano.pecas, "banco_da_aplicacao");
    expect(banco.verbo).toBe("restaurar");
    expect(banco.afetadaPelaAtualizacao).toBe(true);
    expect(banco.passos[0]).toContain("Backup ANTES de migrar");
    expect(banco.passos.join(" ")).toContain("0074_outra.ts");
  });

  it("sem migration nenhuma, o backup continua sendo passo — e o plano diz que o schema não muda", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({
        ...REV_PARSE_OK,
        diff: "production/apps/web/src/x.tsx\n",
        "rev-list": "1\n",
      }),
    });

    const banco = peca(plano.pecas, "banco_da_aplicacao");
    expect(plano.migrationsNovas).toEqual([]);
    expect(banco.afetadaPelaAtualizacao).toBe(false);
    expect(banco.passos.join(" ")).toContain("não acrescenta migration nenhuma");
    expect(banco.passos.join(" ")).toContain("Backup mesmo assim");
  });

  it("ref alvo inexistente vira IMPEDIMENTO, não um plano vazio que parece dizer `nada muda`", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v9.9.9-que-nao-existe",
      aplicacaoHabilitada: true,
      executarGit: async (args) => {
        if (args[0] === "rev-parse") throw new Error("fatal: Needed a single revision");
        return "";
      },
    });

    expect(plano.refAlvoExiste).toBe(false);
    expect(plano.arquivosAlterados).toBe(0);
    expect(plano.impedimentos.join(" ")).toContain("não existe neste checkout");
    // Com o diff não confiável, as peças assumem o PIOR caso — o Keycloak volta a entrar.
    expect(peca(plano.pecas, "keycloak").verbo).toBe("reaplicar");
  });

  it("sem executor de aplicação (D5), o impedimento é explícito e diz que a solicitação é registrada, não aplicada", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      executarGit: git({
        ...REV_PARSE_OK,
        diff: "production/apps/web/src/x.tsx\n",
        "rev-list": "1\n",
      }),
    });

    expect(plano.impedimentos.join(" ")).toContain("não tem executor de aplicação habilitado");
    expect(plano.impedimentos.join(" ")).toContain("NÃO aplicada");
  });

  it("as cinco peças estão sempre presentes: uma peça omitida é uma peça esquecida", async () => {
    const plano = await montarPlanoDeAtualizacao({
      repoDir: "/irrelevante",
      refAtual: "v0.4.0",
      refAlvo: "v0.5.0",
      aplicacaoHabilitada: true,
      executarGit: git({ ...REV_PARSE_OK, diff: "", "rev-list": "0\n" }),
    });

    expect(plano.pecas.map((p) => p.chave).sort()).toEqual(
      ["banco_da_aplicacao", "banco_de_teste", "codigo", "keycloak", "temporal"].sort(),
    );
  });
});

describe("refComparavel", () => {
  it("prefere o SHA, que o git sempre resolve", () => {
    expect(refComparavel("v0.4.0-3-gabc1234", "abc1234def")).toBe("abc1234def");
  });

  it("sem SHA, tira o sufixo -dirty, que não é uma ref que o git saiba resolver", () => {
    expect(refComparavel("v0.4.0-3-gabc1234-dirty", null)).toBe("v0.4.0-3-gabc1234");
  });

  it("sem nada, devolve nulo em vez de uma string que o git tentaria resolver", () => {
    expect(refComparavel(null, null)).toBeNull();
  });
});

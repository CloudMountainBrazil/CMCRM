import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  aplicarChaveDaLicenca,
  lerEstadoDoPar,
  pairKeyHintOf,
  registrarVerificacao,
  resolvePairKey,
} from "db";
import { closeTestDbConnections, getAppDb } from "../helpers/test-db.js";

/**
 * F2 do doc 16 (D39) — a camada de chave do par, contra banco de verdade.
 *
 * O que só o banco prova, e por isso não é teste de unidade: que a linha é singleton, que a chave
 * fica CIFRADA na coluna (e não em claro), e que a ausência do campo na licença apaga o que estava
 * guardado — que é o caminho pelo qual a revogação do par chega até aqui, sem comando nenhum.
 *
 * `platform_presales_pair` é singleton, como `platform_installation_status`: cada teste limpa a
 * própria linha para não vazar estado para outro arquivo de spec (mesmo cuidado registrado em
 * `platform-operations.spec.ts`).
 */
const CHAVE = "fleet_pair_TESTE_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OUTRA = "fleet_pair_TESTE_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

describe("a chave do par entregue pela licença (D39)", () => {
  const db = getAppDb();

  beforeAll(() => {
    // Mesmo padrão de `readai-webhook.spec.ts`: a cifra é a real (`integrations-security`), com uma
    // chave efêmera — o que se prova aqui é que a coluna guarda ciphertext, não qual chave o
    // ambiente de produção usa.
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  });

  afterEach(async () => {
    await db.deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
  });

  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("sem par, não há chave e não há como enviar", async () => {
    const r = await aplicarChaveDaLicenca(db, {});
    expect(r.estado).toBe("ausente");
    expect(await resolvePairKey(db)).toBeNull();
    expect((await lerEstadoDoPar(db)).hasKey).toBe(false);
  });

  it("a chave da licença é guardada CIFRADA, e volta inteira", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE, environment: "development" });
    expect(await resolvePairKey(db)).toBe(CHAVE);

    const linha = await db
      .selectFrom("platform_presales_pair")
      .select(["pair_key_encrypted", "pair_key_hint"])
      .where("id", "=", "singleton")
      .executeTakeFirstOrThrow();
    // A assinatura da licença protege o TRÂNSITO; ela não protege o repouso. Em claro, esta coluna
    // entregaria a porta de escrita do outro produto a qualquer consulta ao banco.
    expect(linha.pair_key_encrypted).not.toContain(CHAVE);
    expect(linha.pair_key_encrypted?.split(":")).toHaveLength(3);
    expect(linha.pair_key_hint).toBe(pairKeyHintOf(CHAVE));
  });

  it("a mesma chave de novo não conta como entrega nova", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE });
    const antes = await lerEstadoDoPar(db);
    const r = await aplicarChaveDaLicenca(db, { pair_key: CHAVE });
    expect(r.estado).toBe("mantida");
    expect((await lerEstadoDoPar(db)).keyReceivedAt).toBe(antes.keyReceivedAt);
  });

  it("chave nova (repareamento) descarta o retrato do par anterior", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE });
    await registrarVerificacao(db, {
      ok: true,
      installationId: "inst_antigo",
      customerId: "cust_x",
      environment: "production",
      queueEnabled: true,
    });
    expect((await lerEstadoDoPar(db)).queueEnabled).toBe(true);

    const r = await aplicarChaveDaLicenca(db, { pair_key: OUTRA });
    expect(r.estado).toBe("recebida");
    const estado = await lerEstadoDoPar(db);
    // Afirmar `queue_enabled` de um par que deixou de existir seria a tela mentindo sobre o outro
    // lado com dado de outro par.
    expect(estado.queueEnabled).toBeNull();
    expect(estado.presalesInstallationId).toBeNull();
    expect(await resolvePairKey(db)).toBe(OUTRA);
  });

  it("a AUSÊNCIA do campo apaga a chave — é assim que a revogação chega", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE });
    const r = await aplicarChaveDaLicenca(db, { environment: "development" });
    expect(r.estado).toBe("removida");
    expect(await resolvePairKey(db)).toBeNull();

    const estado = await lerEstadoDoPar(db);
    expect(estado.hasKey).toBe(false);
    // O hint e a data da remoção sobrevivem: "nunca teve par" e "tinha e foi revogado" pedem
    // mensagens diferentes na tela, e sem isso as duas seriam indistinguíveis.
    expect(estado.keyHint).toBe(pairKeyHintOf(CHAVE));
    expect(estado.keyRemovedAt).toBeTruthy();
  });

  it("o par cruzado é derivado dos DOIS ambientes atuais (D03)", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE, environment: "development" });
    await registrarVerificacao(db, {
      ok: true,
      installationId: "inst_presales_dev",
      customerId: "cust",
      environment: "production",
      queueEnabled: true,
    });
    expect((await lerEstadoDoPar(db)).crossEnvironment).toBe(true);

    await registrarVerificacao(db, {
      ok: true,
      installationId: "inst_presales_dev",
      customerId: "cust",
      environment: "development",
      queueEnabled: true,
    });
    expect((await lerEstadoDoPar(db)).crossEnvironment).toBe(false);
  });

  it("com um dos lados desconhecido, não afirma cruzamento", async () => {
    // Um aviso de risco baseado em metade da informação treina o operador a ignorá-lo.
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE });
    expect((await lerEstadoDoPar(db)).crossEnvironment).toBe(false);
  });

  it("uma verificação que falha NÃO apaga o último sucesso", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE, environment: "development" });
    await registrarVerificacao(db, {
      ok: true,
      installationId: "inst_presales_dev",
      customerId: "cust",
      environment: "development",
      queueEnabled: true,
    });
    await registrarVerificacao(db, { ok: false, erro: "connect ECONNREFUSED" });

    const estado = await lerEstadoDoPar(db);
    expect(estado.verifyError).toContain("ECONNREFUSED");
    // "verificado às 14h, fora do ar desde as 15h" é uma informação melhor do que "não sei".
    expect(estado.presalesInstallationId).toBe("inst_presales_dev");
    expect(estado.verifiedAt).toBeTruthy();
  });

  it("a linha é singleton: duas aplicações não criam duas linhas", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE });
    await aplicarChaveDaLicenca(db, { pair_key: OUTRA });
    const linhas = await db.selectFrom("platform_presales_pair").select(["id"]).execute();
    expect(linhas).toHaveLength(1);
  });

  it("U-INT-17 (QA F2, INT-006): /presales/status expõe o HOST do endereço configurado, nunca a URL inteira", async () => {
    const anterior = process.env.PRESALES_BASE_URL;
    process.env.PRESALES_BASE_URL = "https://presales-dev-01.fake-tailnet.ts.net:8443/base/";
    try {
      const estado = await lerEstadoDoPar(db);
      // Só o host (sem protocolo, porta ou caminho): é o que a tela usa para provar que o
      // endereço configurado é o nome Tailscale, sem publicar a URL de implantação inteira.
      expect(estado.baseUrlHost).toBe("presales-dev-01.fake-tailnet.ts.net:8443");
    } finally {
      if (anterior === undefined) delete process.env.PRESALES_BASE_URL;
      else process.env.PRESALES_BASE_URL = anterior;
    }
  });

  it("U-INT-17 (QA F2, INT-006): sem PRESALES_BASE_URL configurado, baseUrlHost é null", async () => {
    const anterior = process.env.PRESALES_BASE_URL;
    delete process.env.PRESALES_BASE_URL;
    try {
      const estado = await lerEstadoDoPar(db);
      expect(estado.baseUrlHost).toBeNull();
    } finally {
      if (anterior !== undefined) process.env.PRESALES_BASE_URL = anterior;
    }
  });
});

import { createHash, generateKeyPairSync, sign as edSign, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  KEYSET_CLOCK_SKEW_MS,
  avaliarKeyset,
  canonicalJsonDeep,
  chaveDoKeyset,
  chavePublicaDoKid,
  hashDoKeyset,
  raizesDeKeyset,
  restaurarEstadoDoKeyset,
  verifyCommandsSignature,
  verifyLicenseSignature,
  verifyMessagesSignature,
  versaoDoKeysetAplicado,
  type EstadoDoKeyset,
  type KeysetDeLicenca,
  type LicenseStatusPayload,
} from "../src/platform/cmsaas-client.js";

/**
 * D18 (contrato C1): keyset da chave de licença. TODAS as chaves daqui são de TESTE, geradas no
 * teste — as públicas reais da raiz e da reserva só nascem na cerimônia da Fase 3. A raiz assina
 * só o keyset; a DIÁRIA assina licença/comandos/mensagens; o `kid` vai DENTRO do payload assinado.
 */

interface Par {
  priv: KeyObject;
  spki: string;
}
function par(): Par {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    priv: privateKey,
    spki: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  };
}
function assinar(p: Par, dado: unknown): string {
  return edSign(null, Buffer.from(canonicalJsonDeep(dado), "utf8"), p.priv).toString("base64");
}

const AGORA = new Date("2026-12-10T12:00:00.000Z");
const iso = (deltaMs: number) => new Date(AGORA.getTime() + deltaMs).toISOString();
const MIN = 60_000;
const DIA = 86_400_000;

const raiz = par();
const reserva = par();
const legada = par();
const diaria = par();
const antiga = par();

function keyset(
  over: Partial<KeysetDeLicenca> = {},
  chaves?: KeysetDeLicenca["license_public_keys"],
): KeysetDeLicenca {
  return {
    type: "cmsaas.license_keyset",
    schema_version: 1,
    version: 1,
    issued_at: iso(-MIN),
    root_kid: "raiz-1",
    license_public_keys: chaves ?? [
      {
        kid: "kd-1",
        public_key_spki_b64: diaria.spki,
        status: "active",
        not_before: iso(-DIA),
        accept_until: null,
      },
      {
        kid: "kd-0",
        public_key_spki_b64: antiga.spki,
        status: "accepted",
        not_before: iso(-30 * DIA),
        accept_until: iso(10 * DIA),
      },
    ],
    ...over,
  };
}
const RAIZES = [raiz.spki, reserva.spki];
function aplicar(
  ks: unknown,
  sig: string | undefined,
  atual: { version: number; hash: string } | null = null,
  raizes = RAIZES,
) {
  return avaliarKeyset({ keyset: ks, signatureB64: sig, raizes, atual, agora: AGORA });
}
function estadoAplicado(ks: KeysetDeLicenca): EstadoDoKeyset {
  return { tipo: "aplicado", keyset: ks, hash: hashDoKeyset(ks) };
}

const licencaBase: LicenseStatusPayload = {
  installation_id: "inst-keyset-teste",
  customer_name: "Cliente de Teste",
  customer_city: null,
  customer_state: null,
  customer_logo_base64: null,
  status: "active",
  block_mode: null,
  modules: ["crm"],
  plan_name: null,
  contract_start_date: null,
  contract_end_date: null,
  issued_at: "2026-12-10T11:00:00.000Z",
  valid_until: "2027-12-10T11:00:00.000Z",
};

describe("vetores de ouro da canonicalização (canonicalJsonDeep)", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("./fixtures/canonical-json-golden.json", import.meta.url), "utf8"),
  ) as {
    vetores: Array<{ nome: string; entrada: unknown; esperado: string; sha256: string }>;
  };
  it("a fixture traz chave fora de ordem e unicode", () => {
    expect(fixture.vetores.length).toBeGreaterThanOrEqual(4);
    expect(fixture.vetores.some((v) => JSON.stringify(v.entrada).includes("é"))).toBe(true);
  });
  for (const v of fixture.vetores) {
    it(`bytes e sha256 idênticos: ${v.nome}`, () => {
      const bytes = canonicalJsonDeep(v.entrada);
      expect(bytes).toBe(v.esperado);
      expect(createHash("sha256").update(bytes, "utf8").digest("hex")).toBe(v.sha256);
    });
  }
});

describe("keyset: quem assina e como é aplicado", () => {
  it("a RAIZ assina → aplica; a RESERVA também", () => {
    const ks = keyset();
    for (const quem of [raiz, reserva]) {
      const d = aplicar(ks, assinar(quem, ks));
      expect(d.aplicar).toBe(true);
    }
  });
  it("chave DIÁRIA, legada ou desconhecida assinando o keyset é recusada", () => {
    const ks = keyset();
    for (const quem of [diaria, legada, par()]) {
      expect(aplicar(ks, assinar(quem, ks))).toEqual({
        aplicar: false,
        motivo: "assinatura_invalida",
      });
    }
  });
  it("sem raiz configurada (build antes da cerimônia): nenhum keyset, nem o assinado por 'raiz' alguma", () => {
    const ks = keyset();
    expect(aplicar(ks, assinar(raiz, ks), null, [])).toEqual({
      aplicar: false,
      motivo: "sem_raiz_configurada",
    });
  });
  it("sem assinatura / conteúdo adulterado depois de assinado", () => {
    const ks = keyset();
    expect(aplicar(ks, undefined)).toEqual({ aplicar: false, motivo: "sem_assinatura" });
    const sig = assinar(raiz, ks);
    const adulterado = keyset({}, [
      {
        kid: "kd-x",
        public_key_spki_b64: legada.spki,
        status: "active",
        not_before: iso(-DIA),
        accept_until: null,
      },
    ]);
    expect(aplicar(adulterado, sig)).toEqual({ aplicar: false, motivo: "assinatura_invalida" });
  });
  it("forma inválida mesmo com assinatura da raiz (tipo errado, versão fracionária, status/spki inválidos, kid repetido)", () => {
    const ruins: unknown[] = [
      keyset({ type: "outra.coisa" as never }),
      keyset({ version: 1.5 }),
      keyset({ version: 0 }),
      keyset({ license_public_keys: [] }),
      keyset({}, [
        {
          kid: "a",
          public_key_spki_b64: diaria.spki,
          status: "talvez" as never,
          not_before: iso(-DIA),
          accept_until: null,
        },
      ]),
      keyset({}, [
        {
          kid: "a",
          public_key_spki_b64: "lixo",
          status: "active",
          not_before: iso(-DIA),
          accept_until: null,
        },
      ]),
      keyset({}, [
        {
          kid: "a",
          public_key_spki_b64: diaria.spki,
          status: "active",
          not_before: iso(-DIA),
          accept_until: null,
        },
        {
          kid: "a",
          public_key_spki_b64: antiga.spki,
          status: "active",
          not_before: iso(-DIA),
          accept_until: null,
        },
      ]),
    ];
    for (const ruim of ruins) {
      expect(aplicar(ruim, assinar(raiz, ruim))).toEqual({
        aplicar: false,
        motivo: "formato_invalido",
      });
    }
  });
  it("papéis separados: keyset que lista uma RAIZ como chave de licença é recusado", () => {
    const ks = keyset({}, [
      {
        kid: "kd-r",
        public_key_spki_b64: reserva.spki,
        status: "active",
        not_before: iso(-DIA),
        accept_until: null,
      },
    ]);
    expect(aplicar(ks, assinar(raiz, ks))).toEqual({
      aplicar: false,
      motivo: "raiz_como_chave_de_licenca",
    });
  });
  it("relógio ±5 min: issued_at 4 min no futuro passa, 6 min não", () => {
    const perto = keyset({ issued_at: iso(4 * MIN) });
    const longe = keyset({ issued_at: iso(KEYSET_CLOCK_SKEW_MS + MIN) });
    expect(aplicar(perto, assinar(raiz, perto)).aplicar).toBe(true);
    expect(aplicar(longe, assinar(raiz, longe))).toEqual({
      aplicar: false,
      motivo: "relogio_futuro",
    });
  });
});

describe("keyset: sem downgrade", () => {
  const v3 = keyset({ version: 3 });
  const atual = { version: 3, hash: hashDoKeyset(v3) };
  it("versão MENOR é recusada", () => {
    const v2 = keyset({ version: 2 });
    expect(aplicar(v2, assinar(raiz, v2), atual)).toEqual({ aplicar: false, motivo: "downgrade" });
  });
  it("versão IGUAL: mesmo hash = já aplicado; hash diferente = recusado", () => {
    expect(aplicar(v3, assinar(raiz, v3), atual)).toEqual({
      aplicar: false,
      motivo: "ja_aplicado",
    });
    const outro = keyset({ version: 3, root_kid: "raiz-2" });
    expect(aplicar(outro, assinar(raiz, outro), atual)).toEqual({
      aplicar: false,
      motivo: "conteudo_divergente",
    });
  });
  it("versão MAIOR aplica", () => {
    const v4 = keyset({ version: 4 });
    expect(aplicar(v4, assinar(raiz, v4), atual).aplicar).toBe(true);
  });
});

describe("kid: a chave é escolhida pelo kid DENTRO do payload", () => {
  const ks = keyset();
  const estado = estadoAplicado(ks);
  const ctx = { estado, agora: AGORA, legada: legada.spki };
  const licencaCom = (kid: string | undefined, quem: Par) => {
    const p = kid === undefined ? { ...licencaBase } : { ...licencaBase, kid };
    return { p, sig: assinar(quem, p) };
  };

  it("licença da DIÁRIA ativa verifica; a mesma assinatura com o kid trocado não", () => {
    const { p, sig } = licencaCom("kd-1", diaria);
    expect(verifyLicenseSignature(p, sig, ctx)).toBe(true);
    expect(verifyLicenseSignature({ ...p, kid: "kd-0" }, sig, ctx)).toBe(false);
  });
  it("kid desconhecido, ou chave que o kid não é, é recusada", () => {
    const a = licencaCom("kd-nao-existe", diaria);
    expect(verifyLicenseSignature(a.p, a.sig, ctx)).toBe(false);
    const b = licencaCom("kd-1", antiga); // kid da diária, assinada por outra chave
    expect(verifyLicenseSignature(b.p, b.sig, ctx)).toBe(false);
  });
  it("com keyset aplicado, payload SEM kid é recusado, ainda que a chave legada tenha assinado", () => {
    const { p, sig } = licencaCom(undefined, legada);
    expect(verifyLicenseSignature(p, sig, ctx)).toBe(false);
  });
  it("antes do 1º keyset: a chave legada vale, com ou sem kid", () => {
    const antes = {
      estado: { tipo: "nenhum" } as EstadoDoKeyset,
      agora: AGORA,
      legada: legada.spki,
    };
    const sem = licencaCom(undefined, legada);
    const com = licencaCom("kd-qualquer", legada);
    expect(verifyLicenseSignature(sem.p, sem.sig, antes)).toBe(true);
    expect(verifyLicenseSignature(com.p, com.sig, antes)).toBe(true);
    const daDiaria = licencaCom("kd-1", diaria); // a diária ainda não é conhecida: o keyset não chegou
    expect(verifyLicenseSignature(daDiaria.p, daDiaria.sig, antes)).toBe(false);
  });
  it("keyset guardado que não verifica mais (invalido): ninguém verifica, nem a legada", () => {
    const inv = {
      estado: { tipo: "invalido" } as EstadoDoKeyset,
      agora: AGORA,
      legada: legada.spki,
    };
    const { p, sig } = licencaCom(undefined, legada);
    expect(verifyLicenseSignature(p, sig, inv)).toBe(false);
  });
  it("revoked: recusa NA HORA, mesmo com assinatura boa", () => {
    const antes = estadoAplicado(keyset());
    const { p, sig } = licencaCom("kd-1", diaria);
    expect(
      verifyLicenseSignature(p, sig, { estado: antes, agora: AGORA, legada: legada.spki }),
    ).toBe(true);
    const revogado = keyset({ version: 2 }, [
      {
        kid: "kd-1",
        public_key_spki_b64: diaria.spki,
        status: "revoked",
        not_before: iso(-DIA),
        accept_until: null,
      },
      {
        kid: "kd-2",
        public_key_spki_b64: antiga.spki,
        status: "active",
        not_before: iso(-MIN),
        accept_until: null,
      },
    ]);
    expect(
      verifyLicenseSignature(p, sig, {
        estado: estadoAplicado(revogado),
        agora: AGORA,
        legada: legada.spki,
      }),
    ).toBe(false);
  });
  it("accepted vale até accept_until (±5 min); depois, não", () => {
    const limite = new Date(AGORA.getTime() + 10 * DIA);
    const { p, sig } = licencaCom("kd-0", antiga);
    const em = (d: Date) =>
      verifyLicenseSignature(p, sig, { estado, agora: d, legada: legada.spki });
    expect(em(new Date(limite.getTime() - MIN))).toBe(true);
    expect(em(new Date(limite.getTime() + 4 * MIN))).toBe(true);
    expect(em(new Date(limite.getTime() + 6 * MIN))).toBe(false);
  });
  it("active só a partir de not_before (−5 min); accepted sem accept_until falha fechado", () => {
    const futuro = keyset({}, [
      {
        kid: "kd-f",
        public_key_spki_b64: diaria.spki,
        status: "active",
        not_before: iso(2 * 60 * MIN),
        accept_until: null,
      },
      {
        kid: "kd-s",
        public_key_spki_b64: antiga.spki,
        status: "accepted",
        not_before: iso(-DIA),
        accept_until: null,
      },
    ]);
    expect(chaveDoKeyset(futuro, "kd-f", AGORA)).toBeNull();
    expect(chaveDoKeyset(futuro, "kd-f", new Date(AGORA.getTime() + 2 * 60 * MIN - 4 * MIN))).toBe(
      diaria.spki,
    );
    expect(chaveDoKeyset(futuro, "kd-s", AGORA)).toBeNull();
  });
  const amarra = { installation_id: "inst-1", issued_at: iso(-MIN) };
  const licenca = amarra as unknown as LicenseStatusPayload;
  it("comandos e mensagens: o kid entra no envelope assinado; adulterar o kid quebra a assinatura", () => {
    const commands = [{ id: "c1", type: "force_log_collection" }];
    const sigC = assinar(diaria, {
      type: "cmsaas.commands",
      ...amarra,
      commands,
      latest_release: null,
      kid: "kd-1",
    });
    const conferirC = (commands_signing_kid?: string) =>
      verifyCommandsSignature(
        {
          success: true,
          license: licenca,
          commands,
          commands_signature_v3: sigC,
          commands_signing_kid,
        },
        ctx,
      );
    expect(conferirC("kd-1")).toBe(true);
    expect(conferirC("kd-0")).toBe(false);
    expect(conferirC(undefined)).toBe(false); // keyset aplicado exige kid
    const messages = [
      { id: "m1", audience: "all", body: "olá ☃", created_at: iso(-MIN), expires_at: null },
    ];
    const sigM = assinar(diaria, { type: "cmsaas.messages", ...amarra, messages, kid: "kd-1" });
    const conferirM = (body: string) =>
      verifyMessagesSignature(
        {
          success: true,
          license: licenca,
          messages: [{ ...messages[0]!, body }],
          messages_signature_v2: sigM,
          messages_signing_kid: "kd-1",
        },
        ctx,
      );
    expect(conferirM("olá ☃")).toBe(true);
    expect(conferirM("outro")).toBe(false);
  });
  it("sem keyset, comandos sem kid seguem verificando pela chave legada", () => {
    const commands = [{ id: "c1", type: "force_kb_sync" }];
    const sig = assinar(legada, {
      type: "cmsaas.commands",
      ...amarra,
      commands,
      latest_release: null,
    });
    expect(
      verifyCommandsSignature(
        { success: true, license: licenca, commands, commands_signature_v3: sig },
        { estado: { tipo: "nenhum" }, agora: AGORA, legada: legada.spki },
      ),
    ).toBe(true);
  });
});

describe("envelope offline: só com keyset APLICADO (SEGINFO M1)", () => {
  const ks = keyset();
  it("sem keyset (nenhum) ou inválido: nenhum kid abre o envelope — nem o da legada, que está nos backups", () => {
    expect(chavePublicaDoKid("kd-1", { tipo: "nenhum" }, AGORA)).toBeNull();
    expect(chavePublicaDoKid("kd-1", { tipo: "invalido" }, AGORA)).toBeNull();
    expect(chavePublicaDoKid("", { tipo: "nenhum" }, AGORA)).toBeNull();
  });
  it("com keyset aplicado: só a chave DIÁRIA listada, ativa; kid desconhecido não", () => {
    const estado = estadoAplicado(ks);
    expect(chavePublicaDoKid("kd-1", estado, AGORA)).toBe(diaria.spki);
    expect(chavePublicaDoKid("kd-nao-existe", estado, AGORA)).toBeNull();
  });
  it("a licença segue pela legada na transição (só o envelope fecha)", () => {
    const p = { ...licencaBase };
    expect(
      verifyLicenseSignature(p, assinar(legada, p), {
        estado: { tipo: "nenhum" },
        agora: AGORA,
        legada: legada.spki,
      }),
    ).toBe(true);
  });
});

describe("keyset persistido: reverificado ao subir", () => {
  const ks = keyset({ version: 7 });
  it("nada guardado → nenhum; guardado e assinado pela raiz → aplicado, com a versão", () => {
    expect(restaurarEstadoDoKeyset(null, RAIZES)).toEqual({ tipo: "nenhum" });
    const e = restaurarEstadoDoKeyset({ keyset: ks, signatureB64: assinar(raiz, ks) }, RAIZES);
    expect(e.tipo).toBe("aplicado");
    expect(versaoDoKeysetAplicado(e)).toBe(7);
    expect(versaoDoKeysetAplicado({ tipo: "nenhum" })).toBe(0);
    expect(versaoDoKeysetAplicado({ tipo: "invalido" })).toBe(0);
  });
  it("adulterado no banco, ou assinado por raiz que este build não conhece → invalido (não volta à legada)", () => {
    const sig = assinar(raiz, ks);
    expect(
      restaurarEstadoDoKeyset({ keyset: { ...ks, version: 8 }, signatureB64: sig }, RAIZES),
    ).toEqual({ tipo: "invalido" });
    expect(restaurarEstadoDoKeyset({ keyset: ks, signatureB64: sig }, [par().spki])).toEqual({
      tipo: "invalido",
    });
    expect(restaurarEstadoDoKeyset({ keyset: ks, signatureB64: null }, RAIZES)).toEqual({
      tipo: "invalido",
    });
  });
  it("keyset NULL com versão > 0 = inválido (já houve keyset; não volta à legada); versão 0/ausente = nenhum", () => {
    expect(
      restaurarEstadoDoKeyset({ keyset: null, signatureB64: null, version: 3 }, RAIZES),
    ).toEqual({ tipo: "invalido" });
    expect(
      restaurarEstadoDoKeyset({ keyset: null, signatureB64: null, version: 0 }, RAIZES),
    ).toEqual({ tipo: "nenhum" });
    expect(restaurarEstadoDoKeyset({ keyset: null, signatureB64: null }, RAIZES)).toEqual({
      tipo: "nenhum",
    });
  });
});

describe("literais das raízes: ponto de configuração do build", () => {
  const pasta: string[] = [];
  afterEach(() => {
    while (pasta.length) rmSync(pasta.pop()!, { recursive: true, force: true });
  });
  const FONTE = new URL("../src/platform/cmsaas-client.ts", import.meta.url);
  const DOCKERFILE = new URL("../../dedicated/Dockerfile.worker", import.meta.url);

  it("o módulo real nasce SEM raiz (as públicas reais são da cerimônia, F3): nada é aceito", () => {
    expect(raizesDeKeyset()).toEqual([]);
    const ks = keyset();
    expect(
      avaliarKeyset({
        keyset: ks,
        signatureB64: assinar(raiz, ks),
        raizes: raizesDeKeyset(),
        atual: null,
        agora: AGORA,
      }),
    ).toEqual({
      aplicar: false,
      motivo: "sem_raiz_configurada",
    });
  });
  it("cada alvo do Dockerfile.worker aparece EXATAMENTE 1 vez no fonte (o grep -c do build)", () => {
    const fonte = readFileSync(FONTE, "utf8");
    const alvos = [
      'const CMSAAS_LICENSE_PUBLIC_KEY = "MCowBQYDK2VwAyEAhHOq3vmwve6en5Zy8CcL5GQwceu5W1FXZlkJ3BQHaxs=";',
      'const CMSAAS_KEYSET_ROOT_PUBLIC_KEY = "";',
      'const CMSAAS_KEYSET_RESERVE_PUBLIC_KEY = "";',
    ];
    const docker = readFileSync(DOCKERFILE, "utf8");
    for (const alvo of alvos) {
      expect(fonte.split("\n").filter((l) => l.includes(alvo))).toHaveLength(1);
    }
    expect(docker).toContain("ARG CMSAAS_KEYSET_ROOT_PUBLIC_KEY=");
    expect(docker).toContain("ARG CMSAAS_KEYSET_RESERVE_PUBLIC_KEY=");
    expect(docker).toContain('ALVO_RAIZ="const $NOME = \\"\\";"');
  });
  it("a troca de build (a MESMA do Dockerfile) embute as duas raízes no módulo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "keyset-literal-"));
    pasta.push(dir);
    let fonte = readFileSync(FONTE, "utf8");
    fonte = fonte
      .replace(
        'const CMSAAS_KEYSET_ROOT_PUBLIC_KEY = "";',
        `const CMSAAS_KEYSET_ROOT_PUBLIC_KEY = "${raiz.spki}";`,
      )
      .replace(
        'const CMSAAS_KEYSET_RESERVE_PUBLIC_KEY = "";',
        `const CMSAAS_KEYSET_RESERVE_PUBLIC_KEY = "${reserva.spki}";`,
      );
    const alvo = join(dir, "cmsaas-client.ts");
    writeFileSync(alvo, fonte);
    const mod = (await import(
      pathToFileURL(alvo).href
    )) as typeof import("../src/platform/cmsaas-client.js");
    expect(mod.raizesDeKeyset()).toEqual([raiz.spki, reserva.spki]);
    const ks = keyset();
    expect(
      mod.avaliarKeyset({
        keyset: ks,
        signatureB64: assinar(reserva, ks),
        raizes: mod.raizesDeKeyset(),
        atual: null,
        agora: AGORA,
      }).aplicar,
    ).toBe(true);
  });
});

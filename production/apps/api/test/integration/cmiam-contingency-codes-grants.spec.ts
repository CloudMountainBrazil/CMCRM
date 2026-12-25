import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import path from "node:path";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  codeH,
  deriveVerifierH,
  newContingencyCode,
  sha256b64u,
  signJws,
  testing,
} from "@cmiam/product-sdk";
import { withTenant } from "db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamContingencyModule } from "../../src/modules/cmiam-contingency/cmiam-contingency.module.js";
import { ContingencyLimitKey } from "../../src/modules/cmiam-contingency/contingency-limit-key.js";
import { ContingencyPeppers } from "../../src/modules/cmiam-contingency/contingency-peppers.js";
import { CmiamReconciliationService } from "../../src/modules/cmiam-contingency/cmiam-reconciliation.service.js";
import {
  CMIAM_CONTINGENCY_GATE,
  type CmiamContingencyGate,
} from "../../src/modules/cmiam-contingency/contingency-gate.js";
import {
  CMIAM_CONTINGENCY_OPTIONS,
  lerOpcoesDoAmbiente,
} from "../../src/modules/cmiam-contingency/contingency-options.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { eraseUserAccount } from "../../src/modules/users-teams/erase-user.js";
import {
  closeTestDbConnections,
  limparContadoresDeLimite,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F4 do CMIaM, C6 — códigos de contingência CRM-..., liberação temporária (`grants` e `approve`) e a
 * invalidação por R06/R19/retorno ao normal. Controllers reais, banco de teste real, R17 e R06 pelo
 * HTTP assinado e o login por `POST /api/auth/login`. A retenção do evento tem o spec próprio em
 * `infra/temporal/test/contingency-event-retention.spec.ts`; o envio P06 com `code_id`, em
 * `cmiam-contingency-reconcile.spec.ts`.
 */
const migrator = getMigratorDb();
const SENHA = "Senha-De-Contingencia-2026#";
const FRASE = { statusCode: 401, message: "e-mail ou senha inválidos" };
/**
 * Razão máxima entre o MAIOR e o MENOR dos 1ºs quartis (Q1, índice floor(n/4)) dos tempos dos TRÊS casos de
 * recusa que devem ser indistinguíveis (F7-C14, M2). O par extremo pode mudar entre execuções: decorre de
 * max/min, não de escolha. Q1 aprovado não prova ausência de canal temporal.
 */
const RAZAO_MAXIMA = 1.25;
/**
 * Timeout LOCAL, dos testes de scrypt pesados do arquivo (o §5.7 (1)(2) tem constante própria, abaixo; o
 * texto a seguir é o histórico do F2e, quando os três dividiam este teto), pelo orçamento das derivações
 * (scrypt de 128 MiB, ~530 ms no .110 sem carga): (c) "consumo concorrente ... 6 contas" (~22 derivações),
 * §5.7 (1)(2) "as 6 falhas" (F2e: 25 amostras por caso = 150 logins mais 5 entradas e 2 de aquecimento,
 * ~160 derivações) e a TERCEIRA exceção, §5.7 (1) "SOZINHO" (20 logins, F2b). Medido antes do F2e, contra o
 * limite global de 30 s: (c) 12,4 s e (1)(2) 24,0 s (então com 5 amostras por caso). No quality-01 o scrypt
 * custou 616 ms (run 3561) e 922-1265 ms (run 3635, 2,4x). 120 s é teto operacional, NÃO prova de
 * desempenho; a causa da lentidão do quality-01 segue PENDENTE.
 * Não mexe nos parâmetros do scrypt, nos limiares de tempo nem no timeout global do vitest.
 */
const TIMEOUT_SCRYPT_PESADO = 120_000;
/**
 * Timeout LOCAL do teste §5.7 (1)(2) "as 6 falhas", e só dele (F2f, 28/11/2026, parecer do Codex, opção i).
 * ORÇAMENTO: o T4 mediu ~138 s só de amostragem (25 amostras por caso = 150 logins, ~160 derivações de
 * scrypt), fora a preparação (contas, reenvios R17) e as asserções por lote. Os 120 s do F2e ficavam
 * ABAIXO do custo observado: ao passar de 5 para 25 amostras o teto não foi revisto e ficou insuficiente
 * (F2e: "Test timed out in 120000ms"). 240 s é margem operacional sobre o custo medido, NÃO é SLA nem
 * prova de desempenho. Não reduz a amostra e não mexe no timeout global, no do arquivo nem no
 * TIMEOUT_SCRYPT_PESADO dos outros testes.
 */
const TIMEOUT_AMOSTRAGEM_5_7_1_2 = 240_000;
const BASE = "/api/external/cmiam";
const MATERIAL = `${BASE}/contingency/material`;
const GRANTS = "/api/auth/cmiam/contingency/grants";
const MOTIVO = "queda do login único, preciso entrar para fechar o mês";

class GateDeTeste implements CmiamContingencyGate {
  open = true;
  readonly refused = new Set<string>();
  async verifierOpen(): Promise<boolean> {
    return this.open;
  }
  async refusalActive(_org: string, userId: string): Promise<boolean> {
    return this.refused.has(userId);
  }
  async registerLogin(): Promise<string> {
    return randomUUID();
  }
}
const gate = new GateDeTeste();
const opcoes = { ...lerOpcoesDoAmbiente({}) };
let deslocamentoMs = 0;
opcoes.now = () => Date.now() + deslocamentoMs;

let app: NestFastifyApplication;
let pepperDir: string;
let org: SyntheticOrg;
let admin0: SyntheticUser;
const admin0External = randomUUID();
const keyByClass = new Map<string, ReturnType<typeof testing.generateEd25519>>();
let ipSeq = 0;
const novoIp = (): string => `10.66.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;
let ipMaquina = 0;

async function link(userId: string, externalId: string): Promise<void> {
  await migrator
    .insertInto("iam_account_link")
    .values({
      organization_id: org.id,
      account_link_id: randomUUID(),
      local_user_id: userId,
      external_id: externalId,
      status: "active",
      last_known_epoch: null,
    })
    .execute();
}

function mint(
  cls: string,
  call: { target: string; body: string; scope: string; human?: string | null },
): string {
  const iat = Math.floor(Date.now() / 1000);
  const kp = keyByClass.get(cls)!;
  const claims = {
    iss: "https://iam.teste.invalid",
    aud: "cmcrm",
    organization_id: org.id,
    iat,
    exp: iat + 60,
    jti: randomUUID(),
    contract_version: "1",
    scope: call.scope,
    license_state: "active",
    htm: "POST",
    htp: call.target,
    body_sha256: sha256b64u(Buffer.from(call.body)),
    actor_machine: { system: "cmiam", component: "teste", trigger: "admin_action" },
    actor_human: { external_id: call.human === undefined ? admin0External : call.human },
  };
  return `Bearer ${signJws({ alg: "EdDSA", typ: "cmiam-machine+jwt", kid: kp.kid }, claims, kp.privateKey)}`;
}

async function maquina(
  cls: string,
  scope: string,
  target: string,
  payload: Record<string, unknown>,
) {
  const body = JSON.stringify({ idempotency_key: `c6-${randomUUID()}`, ...payload });
  const res = await app.inject({
    method: "POST",
    url: target,
    remoteAddress: `10.88.0.${(++ipMaquina % 250) + 1}`,
    headers: {
      authorization: mint(cls, { target, body, scope }),
      "content-type": "application/json",
    },
    payload: body,
  });
  return { res, json: res.json() };
}
const r17 = (items: unknown[]) => maquina("contingency", "contingency.write", MATERIAL, { items });

interface CodigoDeTeste {
  codeId: string;
  /** O que a pessoa digita (exibido uma vez pelo CMIaM). */
  code: string;
  normalized: string;
}

function codigoDe(normalized?: string): CodigoDeTeste {
  if (!normalized) return newContingencyCode("cmcrm");
  return { codeId: randomUUID(), code: `CRM-${normalized.match(/.{4}/g)!.join("-")}`, normalized };
}

function entradaDeCodigo(externalId: string, c: CodigoDeTeste) {
  const h = codeH({ product: "cmcrm", externalId, codeId: c.codeId, normalizedCode: c.normalized });
  return { code_id: c.codeId, h: Buffer.from(h).toString("base64url") };
}

async function itemR17(
  user: SyntheticUser,
  externalId: string,
  epoch: number,
  extra: Record<string, unknown> = {},
) {
  const salt = randomBytes(16);
  const h = await deriveVerifierH({
    password: SENHA,
    product: "cmcrm",
    externalId,
    salt: new Uint8Array(salt),
  });
  const emitido = new Date();
  return {
    item_ref: randomUUID().slice(0, 8),
    external_id: externalId,
    local_user_id: user.id,
    identity_epoch: epoch,
    mfa_required: false,
    verifier: {
      alg: "scrypt-n17-r8-p1-v1",
      salt: salt.toString("base64url"),
      h: Buffer.from(h).toString("base64url"),
      issued_at: emitido.toISOString(),
      expires_at: new Date(emitido.getTime() + 80 * 86_400_000).toISOString(),
    },
    ...extra,
  };
}

interface Conta {
  user: SyntheticUser;
  externalId: string;
  codigos: CodigoDeTeste[];
}

/** Conta gerida com verificador (e, se pedido, MFA e códigos). */
async function contaGerida(
  label: string,
  opts: {
    role?: "member" | "org_admin";
    mfa?: boolean;
    codigos?: (string | undefined)[];
    epoch?: number;
  } = {},
): Promise<Conta> {
  const user = await createSyntheticUser(
    org,
    `${label}-${randomUUID().slice(0, 6)}@c6.test`.toLowerCase(),
    opts.role ?? "member",
  );
  const externalId = randomUUID();
  await link(user.id, externalId);
  const codigos = (opts.codigos ?? []).map((n) => codigoDe(n));
  const extra: Record<string, unknown> = { mfa_required: opts.mfa ?? false };
  if (codigos.length > 0)
    extra["contingency_codes"] = codigos.map((c) => entradaDeCodigo(externalId, c));
  const r = await r17([await itemR17(user, externalId, opts.epoch ?? 3, extra)]);
  expect(r.res.statusCode).toBe(200);
  expect(r.json.result.item_result[0].outcome).toBe("created");
  return { user, externalId, codigos };
}

/** Conta gerida SEM verificador (alvo de `no_credential`). */
async function contaSemCredencial(label: string): Promise<Conta> {
  const user = await createSyntheticUser(
    org,
    `${label}-${randomUUID().slice(0, 6)}@c6.test`.toLowerCase(),
  );
  const externalId = randomUUID();
  await link(user.id, externalId);
  return { user, externalId, codigos: [] };
}

/**
 * Espião de `peppers.byId` do teste M2, restaurado pelo `afterEach`. LIMITAÇÃO DECLARADA (F2b, 28/11/2026):
 * o timeout do vitest NÃO cancela o corpo do teste. Um corpo que estourou o tempo segue rodando e pode
 * chamar `login` depois, contaminando a contagem de leituras de pepper do M2 (6/7 em vez de 4, quality-pr
 * 3635). O `afterEach` só devolve o espião ao fim de cada teste; NÃO cancela o trabalho pendente e NÃO
 * garante isolamento. Um guard de época foi tentado e retirado (não isolou o corpo do teste: com timeout
 * forçado em 8 s deu 7, 5, 6, 7 contra 4). A contagem 4 não foi relaxada e nenhuma atividade tardia é
 * ocultada.
 */
let espiaPepper: { mockRestore(): void } | undefined;

/**
 * Registro do M2 (F7-C14) SEM credencial: só índices de conta, nomes de caso e tempos. Nunca e-mail, senha,
 * código, token nem corpo de resposta. Roda num `finally` do teste: sai com o que foi coletado mesmo se uma
 * amostra falhar antes da razão (vetor vazio é pulado) e nunca lança, para não mascarar a falha original.
 */
function registrarM2(r: {
  cabecalho: string;
  carga0: number[];
  amostras: Array<{
    seq: number;
    rodada: number;
    conta: number;
    posicao: number;
    caso: string;
    ms: number;
    status: number;
  }>;
  tempos: Map<string, number[]>;
  lentoMs: number;
}): void {
  const um = (n: number) => n.toFixed(1);
  console.info(
    `F7-C14 M2 cabeçalho: ${r.cabecalho} loadavg_inicio=${r.carga0.map(um).join("/")} loadavg_fim=${loadavg().map(um).join("/")}`,
  );
  for (const a of r.amostras)
    console.info(
      `F7-C14 M2 amostra seq=${a.seq} rodada=${a.rodada} conta=${a.conta} posicao=${a.posicao} caso="${a.caso}" ms=${um(a.ms)} status=${a.status}`,
    );
  for (const [nome, v] of r.tempos) {
    if (v.length === 0) {
      console.info(`F7-C14 M2 caso="${nome}" sem amostras`);
      continue;
    }
    const o = [...v].sort((x, y) => x - y);
    const q = (p: number) => o[Math.floor(o.length * p)]!;
    const lentas = o.filter((x) => x > r.lentoMs).length / o.length;
    console.info(
      `F7-C14 M2 caso="${nome}" ordenado=[${o.map(um).join(",")}] piso=${um(o[0]!)} q1=${um(q(0.25))} mediana=${um(q(0.5))} q3=${um(q(0.75))} max=${um(o[o.length - 1]!)} frac_acima_${r.lentoMs}ms=${lentas.toFixed(2)}`,
    );
  }
}

const login = (email: string, corpo: Record<string, unknown>) =>
  app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: novoIp(),
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ email, ...corpo }),
  });

/** Um token por conta durante o arquivo: o login tem teto por e-mail (10/min) e cada login paga um scrypt. */
const tokens = new Map<string, string>();
async function entrar(c: Conta): Promise<string> {
  const guardado = tokens.get(c.user.id);
  if (guardado) return guardado;
  const r = await login(c.user.email, { senha: SENHA });
  expect(r.statusCode).toBe(200);
  const token = r.json().accessToken as string;
  tokens.set(c.user.id, token);
  return token;
}

const post = (token: string, url: string, corpo: unknown) =>
  app.inject({
    method: "POST",
    url,
    remoteAddress: novoIp(),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    payload: JSON.stringify(corpo),
  });
const liberar = (token: string, alvo: Conta, grantType: string, reason = MOTIVO) =>
  post(token, GRANTS, { local_user_id: alvo.user.id, grant_type: grantType, reason });
const aprovar = (token: string, grantId: string, corpo: unknown = {}) =>
  post(token, `${GRANTS}/${grantId}/approve`, corpo);

const eventos = (kind: string, userId?: string) =>
  migrator
    .selectFrom("iam_contingency_event")
    .selectAll()
    .where("organization_id", "=", org.id)
    .where("kind", "=", kind)
    .$if(userId !== undefined, (q) => q.where("local_user_id", "=", userId!))
    .execute();
const sessaoMaisNova = (userId: string) =>
  migrator
    .selectFrom("user_sessions")
    .selectAll()
    .where("user_id", "=", userId)
    .orderBy("created_at", "desc")
    .executeTakeFirstOrThrow();
const codigosDe = (userId: string) =>
  migrator
    .selectFrom("iam_contingency_code")
    .selectAll()
    .where("local_user_id", "=", userId)
    .execute();
const liberacoesDe = (userId: string) =>
  migrator
    .selectFrom("iam_temporary_access")
    .selectAll()
    .where("local_user_id", "=", userId)
    .execute();

let adminA: Conta;
let adminB: Conta;
let adminC: Conta;

describe("F4 C6: códigos CRM-, liberação temporária e invalidação", () => {
  beforeEach(async () => {
    await limparContadoresDeLimite();
  });

  beforeAll(async () => {
    pepperDir = mkdtempSync(path.join(tmpdir(), "c6-pepper-"));
    const arquivo = path.join(pepperDir, "contingency-pepper");
    writeFileSync(arquivo, Buffer.alloc(32, 9), { mode: 0o600 });
    chmodSync(arquivo, 0o600);
    process.env.CMIAM_CONTINGENCY_PEPPER_FILE = arquivo;
    process.env.CMIAM_CONTINGENCY_PEPPER_ID = "p1";

    org = await createSyntheticOrg("c6-grants");
    await migrator
      .insertInto("iam_integration")
      .values({
        organization_id: org.id,
        integration_mode: "managed",
        issuer: "https://iam.teste.invalid",
      })
      .execute();
    for (const cls of ["read", "write", "admin", "contingency"]) {
      const kp = testing.generateEd25519(`maq-${cls}-${org.id.slice(0, 8)}`);
      keyByClass.set(cls, kp);
      await migrator
        .insertInto("iam_machine_key")
        .values({
          organization_id: org.id,
          kid: kp.kid,
          key_class: cls,
          public_key: kp.publicJwk.x,
          not_before: new Date(Date.now() - 3_600_000).toISOString(),
          not_after: new Date(Date.now() + 3_600_000).toISOString(),
          added_by: "teste",
        })
        .execute();
    }
    admin0 = await createSyntheticUser(org, `admin0-${org.id.slice(0, 6)}@c6.test`, "org_admin");
    await link(admin0.id, admin0External);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        CmiamContingencyModule,
        CmiamIntegrationModule,
      ],
    })
      .overrideProvider(CMIAM_CONTINGENCY_GATE)
      .useValue(gate)
      .overrideProvider(CMIAM_CONTINGENCY_OPTIONS)
      .useValue(opcoes)
      .overrideProvider(CMIAM_JWKS_INVALIDATION)
      .useValue({ invalidate: vi.fn() })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
      rawBody: true,
    });
    app.setGlobalPrefix("api");
    const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
    app.useGlobalFilters(new AllExceptionsFilter(logger as never));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    // Três administradores gerenciados, todos com verificador (material de administrador exige `admin_action`).
    adminA = await contaGerida("adminA", { role: "org_admin" });
    adminB = await contaGerida("adminB", { role: "org_admin", mfa: true });
    adminC = await contaGerida("adminC", { role: "org_admin" });
  });

  afterAll(async () => {
    await app.close();
    await migrator.deleteFrom("iam_contingency_limit").execute();
    await deleteSyntheticOrg(org.id);
    rmSync(pepperDir, { recursive: true, force: true });
    await closeTestDbConnections();
  });

  // Devolve o espião de pepper ao fim de QUALQUER teste (o `finally` de um corpo estourado só roda tarde).
  // Só restaura o espião: não cancela o corpo pendente (ver a limitação em `espiaPepper`).
  afterEach(() => {
    espiaPepper?.mockRestore();
    espiaPepper = undefined;
  });

  beforeEach(async () => {
    gate.open = true;
    gate.refused.clear();
    deslocamentoMs = 0;
    await migrator.deleteFrom("iam_contingency_limit").execute();
  });

  // ---------------------------------------------------------------------------------------
  // (b) códigos CRM-
  // ---------------------------------------------------------------------------------------

  it("R17 grava os códigos como HMAC (nunca o h), recusa esquema ruim, ignora época menor e o reenvio substitui", async () => {
    const c = await contaGerida("r17cod", {
      mfa: true,
      codigos: [undefined, undefined, undefined],
    });
    const linhas = await codigosDe(c.user.id);
    expect(linhas).toHaveLength(3);
    expect(new Set(linhas.map((l) => l.code_id))).toEqual(new Set(c.codigos.map((x) => x.codeId)));
    for (const l of linhas) {
      expect(l.code_mac).toHaveLength(32);
      expect(l.pepper_id).toBe("p1");
      expect(String(l.identity_epoch)).toBe("3");
      expect(l.used_at).toBeNull();
      // O h e o código nunca ficam no banco.
      const dump = JSON.stringify(l);
      for (const x of c.codigos) {
        expect(dump).not.toContain(x.normalized);
        expect(dump).not.toContain(entradaDeCodigo(c.externalId, x).h);
      }
    }

    // Esquema ruim recusa o lote inteiro (code_id que não é UUID).
    const ruim = await itemR17(c.user, c.externalId, 4, {
      contingency_codes: [{ code_id: "cc_01", h: Buffer.alloc(32).toString("base64url") }],
    });
    const recusa = await r17([ruim]);
    expect(recusa.res.statusCode).toBe(400);
    expect(await codigosDe(c.user.id)).toHaveLength(3);

    // Época MENOR que a guardada: ignorada, os códigos ficam.
    const novos = [codigoDe(), codigoDe()];
    const velho = await itemR17(c.user, c.externalId, 2, {
      mfa_required: true,
      contingency_codes: novos.map((n) => entradaDeCodigo(c.externalId, n)),
    });
    const atrasado = await r17([velho]);
    expect(atrasado.json.result.item_result[0].outcome).toBe("unchanged");
    expect(await codigosDe(c.user.id)).toHaveLength(3);

    // Regenerar (época maior): substitui TODOS.
    const regenerados = await itemR17(c.user, c.externalId, 5, {
      mfa_required: true,
      contingency_codes: novos.map((n) => entradaDeCodigo(c.externalId, n)),
    });
    const ok = await r17([regenerados]);
    expect(ok.json.result.item_result[0].outcome).toBe("updated");
    const depois = await codigosDe(c.user.id);
    expect(new Set(depois.map((l) => l.code_id))).toEqual(new Set(novos.map((n) => n.codeId)));
    expect(depois.every((l) => String(l.identity_epoch) === "5")).toBe(true);
  });

  it("aceite 1: PCP-... falha igual a código errado; O/I/l são aceitos; o consumo grava evento com code_id; reuso falha", async () => {
    const a = codigoDe("0123456789ABCDEF");
    const b = codigoDe();
    const c = await contaGerida("cod", { mfa: true });
    // Regenerar (época 4) entrega os dois códigos conhecidos (A e B) que dirigem o teste.
    const reenvio = await itemR17(c.user, c.externalId, 4, {
      mfa_required: true,
      contingency_codes: [entradaDeCodigo(c.externalId, a), entradaDeCodigo(c.externalId, b)],
    });
    expect((await r17([reenvio])).json.result.item_result[0].outcome).toBe("updated");

    // Sem código, a conta com MFA não entra; com senha errada também não.
    const semCodigo = await login(c.user.email, { senha: SENHA });
    expect(semCodigo.statusCode).toBe(401);
    expect(semCodigo.json()).toMatchObject(FRASE);

    // Código errado, e o MESMO código do outro produto: a mesma resposta, e nada é gasto.
    const errado = await login(c.user.email, {
      senha: SENHA,
      codigoContingencia: "CRM-0000-0000-0000-0000",
    });
    const outroProduto = await login(c.user.email, {
      senha: SENHA,
      codigoContingencia: `PCP-${a.normalized.match(/.{4}/g)!.join("-")}`,
    });
    expect(errado.statusCode).toBe(401);
    expect(outroProduto.statusCode).toBe(401);
    expect(outroProduto.json()).toEqual(errado.json());
    expect(outroProduto.json()).toMatchObject(FRASE);
    expect((await codigosDe(c.user.id)).filter((l) => l.used_at !== null)).toHaveLength(0);
    expect(await eventos("contingency_code_used", c.user.id)).toHaveLength(0);

    // O código A digitado com espaços, minúsculas, O no lugar de 0 e I/l no lugar de 1.
    const certo = await login(c.user.email, {
      senha: SENHA,
      codigoContingencia: "crm oi23 4567 89ab cdef",
    });
    expect(certo.statusCode).toBe(200);
    expect((await sessaoMaisNova(c.user.id)).auth_method).toBe("cmiam_contingency");
    const consumidos = (await codigosDe(c.user.id)).filter((l) => l.used_at !== null);
    expect(consumidos.map((l) => l.code_id)).toEqual([a.codeId]);
    const ev = await eventos("contingency_code_used", c.user.id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ code_id: a.codeId, outcome: "success", reconciled_at: null });
    expect(String(ev[0]!.identity_epoch)).toBe("4");
    expect(ev[0]!.contingency_event_id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    // Nem o código nem o h aparecem no evento.
    expect(JSON.stringify(ev[0])).not.toContain(a.normalized);

    // Reuso do mesmo código: recusado, e não há segundo evento.
    const reuso = await login(c.user.email, { senha: SENHA, codigoContingencia: a.code });
    expect(reuso.statusCode).toBe(401);
    expect(reuso.json()).toMatchObject(FRASE);
    expect(await eventos("contingency_code_used", c.user.id)).toHaveLength(1);

    // O outro código da MESMA conta ainda vale (consumo de um não gasta os demais).
    const segundo = await login(c.user.email, { senha: SENHA, codigoContingencia: b.code });
    expect(segundo.statusCode).toBe(200);
    expect(await eventos("contingency_code_used", c.user.id)).toHaveLength(2);
  });

  it("aceite 1: dois consumos de pessoas diferentes geram DOIS eventos, cada um com o seu code_id e o seu id", async () => {
    const p1 = await contaGerida("pessoa1", { mfa: true, codigos: [undefined] });
    const p2 = await contaGerida("pessoa2", { mfa: true, codigos: [undefined] });
    const antes = (await eventos("contingency_code_used")).length;
    expect(
      (await login(p1.user.email, { senha: SENHA, codigoContingencia: p1.codigos[0]!.code }))
        .statusCode,
    ).toBe(200);
    expect(
      (await login(p2.user.email, { senha: SENHA, codigoContingencia: p2.codigos[0]!.code }))
        .statusCode,
    ).toBe(200);
    const todos = await eventos("contingency_code_used");
    expect(todos.length - antes).toBe(2);
    const dele = (id: string) => todos.filter((e) => e.local_user_id === id);
    expect(dele(p1.user.id)[0]!.code_id).toBe(p1.codigos[0]!.codeId);
    expect(dele(p2.user.id)[0]!.code_id).toBe(p2.codigos[0]!.codeId);
    expect(dele(p1.user.id)[0]!.contingency_event_id).not.toBe(
      dele(p2.user.id)[0]!.contingency_event_id,
    );
    // O código da pessoa 1 não abre a conta da pessoa 2 (o `code_id` entra no h).
    const cruzado = await login(p2.user.email, {
      senha: SENHA,
      codigoContingencia: p1.codigos[0]!.code,
    });
    expect(cruzado.statusCode).toBe(401);
  });

  it("C-19: dois logins SIMULTÂNEOS com o mesmo código — só um entra, um evento", async () => {
    const c = await contaGerida("simul", { mfa: true, codigos: [undefined] });
    const [x, y] = await Promise.all([
      login(c.user.email, { senha: SENHA, codigoContingencia: c.codigos[0]!.code }),
      login(c.user.email, { senha: SENHA, codigoContingencia: c.codigos[0]!.code }),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([200, 401]);
    expect(await eventos("contingency_code_used", c.user.id)).toHaveLength(1);
    // F7-C14 (c): quem perde recebe a MESMA 401 de qualquer outra falha (nunca 40001 nem 500).
    expect([x, y].find((r) => r.statusCode === 401)!.json()).toMatchObject(FRASE);
  });

  it(
    "F7-C14 (c): consumo concorrente do mesmo code_id, repetido em 6 contas — uma passa e a outra é a mesma 401",
    async () => {
      for (let i = 0; i < 6; i++) {
        const c = await contaGerida(`conc-${i}`, { mfa: true, codigos: [undefined, undefined] });
        const corpo = { senha: SENHA, codigoContingencia: c.codigos[0]!.code };
        const rs = await Promise.all([
          login(c.user.email, corpo),
          login(c.user.email, corpo),
          login(c.user.email, corpo),
        ]);
        expect(rs.map((r) => r.statusCode).sort(), `rodada ${i}`).toEqual([200, 401, 401]);
        for (const r of rs.filter((x) => x.statusCode === 401))
          expect(r.json()).toMatchObject(FRASE);
        expect(await eventos("contingency_code_used", c.user.id)).toHaveLength(1);
        expect((await codigosDe(c.user.id)).filter((l) => l.used_at !== null)).toHaveLength(1);
      }
    },
    TIMEOUT_SCRYPT_PESADO,
  );

  // ---------------------------------------------------------------------------------------
  // (c) liberação temporária
  // ---------------------------------------------------------------------------------------

  it("no_credential: 201 com grant_code, entrada só com o código, sessão de 1 h SEM renovação, uso único, P06 grant_issued e grant_used", async () => {
    const alvo = await contaSemCredencial("semcred");
    const token = await entrar(adminA);

    const r = await liberar(token, alvo, "no_credential");
    expect(r.statusCode).toBe(201);
    const corpo = r.json();
    expect(corpo.grant_code).toMatch(/^LIB-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(corpo.grant_type).toBe("no_credential");
    const [linha] = await liberacoesDe(alvo.user.id);
    expect(linha).toMatchObject({
      id: corpo.grant_id,
      granted_by_local_user_id: adminA.user.id,
      target_is_admin: false,
    });
    expect(linha!.code_mac).toHaveLength(32);
    // O código nunca fica no banco nem na auditoria.
    expect(JSON.stringify(linha)).not.toContain(corpo.grant_code.replace(/-/g, "").slice(3));
    const emitidos = await eventos("grant_issued", alvo.user.id);
    expect(emitidos).toHaveLength(1);

    // Senha e código juntos de uma conta SEM verificador, ou código errado: recusa uniforme.
    expect(
      (await login(alvo.user.email, { codigoLiberacao: "LIB-0000-0000-0000-0000" })).statusCode,
    ).toBe(401);
    expect((await login(alvo.user.email, { senha: SENHA })).statusCode).toBe(401);

    const antes = Date.now();
    const entrou = await login(alvo.user.email, {
      codigoLiberacao: corpo.grant_code.toLowerCase(),
    });
    expect(entrou.statusCode).toBe(200);
    const sessao = await sessaoMaisNova(alvo.user.id);
    expect(sessao.auth_method).toBe("cmiam_grant");
    const duracao = new Date(sessao.expires_at).getTime() - antes;
    expect(duracao).toBeGreaterThan(59 * 60_000);
    expect(duracao).toBeLessThanOrEqual(60 * 60_000 + 5_000);
    const usados = await eventos("grant_used", alvo.user.id);
    expect(usados).toHaveLength(1);
    expect(sessao.contingency_event_id).toBe(usados[0]!.contingency_event_id);
    expect((await liberacoesDe(alvo.user.id))[0]!.used_at).not.toBeNull();

    // Sem renovar: o refresh da sessão nascida de liberação é recusado.
    const refresh = await app.inject({
      method: "POST",
      url: "/api/auth/refresh",
      remoteAddress: novoIp(),
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ refreshToken: entrou.json().refreshToken }),
    });
    expect(refresh.statusCode).toBe(401);
    expect((await sessaoMaisNova(alvo.user.id)).revoked_reason).toBe("liberacao-encerrada");

    // Uso único.
    expect((await login(alvo.user.email, { codigoLiberacao: corpo.grant_code })).statusCode).toBe(
      401,
    );
  });

  it("mfa_waiver: senha certa + grant_code entram sem código de MFA; sem o grant_code a conta com MFA não entra", async () => {
    const alvo = await contaGerida("waiver", { mfa: true });
    const token = await entrar(adminA);
    expect((await login(alvo.user.email, { senha: SENHA })).statusCode).toBe(401);

    const r = await liberar(token, alvo, "mfa_waiver");
    expect(r.statusCode).toBe(201);
    // O tipo conta: um `mfa_waiver` não vale como `no_credential` (sem senha).
    expect(
      (await login(alvo.user.email, { codigoLiberacao: r.json().grant_code })).statusCode,
    ).toBe(401);
    // Senha errada com o código certo: recusa, e o código NÃO é gasto.
    expect(
      (
        await login(alvo.user.email, {
          senha: "errada-errada-123",
          codigoLiberacao: r.json().grant_code,
        })
      ).statusCode,
    ).toBe(401);
    expect((await liberacoesDe(alvo.user.id))[0]!.used_at).toBeNull();
    const ok = await login(alvo.user.email, { senha: SENHA, codigoLiberacao: r.json().grant_code });
    expect(ok.statusCode).toBe(200);
    expect((await sessaoMaisNova(alvo.user.id)).auth_method).toBe("cmiam_grant");
  });

  it(
    "F7 §5.7 (1)(2): as 6 falhas dão a MESMA 401, com tempo equivalente, e só a senha certa gasta o código",
    async () => {
      // Uma conta por caso: o login tem teto de 10/min por e-mail, e cada caso entra 3 vezes.
      const prepara = async (rotulo: string) => {
        const conta = await contaGerida(rotulo, { mfa: true });
        const a = codigoDe();
        const usado = codigoDe();
        const reenvio = await itemR17(conta.user, conta.externalId, 4, {
          mfa_required: true,
          contingency_codes: [
            entradaDeCodigo(conta.externalId, a),
            entradaDeCodigo(conta.externalId, usado),
          ],
        });
        expect((await r17([reenvio])).json.result.item_result[0].outcome).toBe("updated");
        return { conta, a, usado };
      };
      const casos: Array<
        [string, (c: Awaited<ReturnType<typeof prepara>>) => Record<string, unknown>]
      > = [
        ["senha errada", (c) => ({ senha: "errada-errada-123", codigoContingencia: c.a.code })],
        ["código errado", () => ({ senha: SENHA, codigoContingencia: "CRM-0000-0000-0000-0000" })],
        [
          "prefixo do outro produto",
          (c) => ({
            senha: SENHA,
            codigoContingencia: `PCP-${c.a.normalized.match(/.{4}/g)!.join("-")}`,
          }),
        ],
        ["código já consumido", (c) => ({ senha: SENHA, codigoContingencia: c.usado.code })],
        [
          "grant_code inválido",
          () => ({ senha: SENHA, codigoLiberacao: "grant-que-nao-existe-1234" }),
        ],
        ["código ausente", () => ({ senha: SENHA })],
      ];
      // AMOSTRAGEM E ESTATÍSTICA (FIXADAS ANTES de rodar, F2e 28/11/2026, parecer do Codex):
      //  - 25 AMOSTRAS POR CASO = 5 LOTES x 5 RODADAS. Cada rodada faz 1 login de cada um dos 6 casos, e a
      //    ordem dos casos GIRA a cada rodada, sem reiniciar entre lotes: a rodada global g (0..24) começa
      //    no caso g mod 6. Assim a deriva da máquina cai nos casos em posições diferentes.
      //  - Contas RENOVADAS por lote: 1 conta por caso e por lote (5 logins + 1 de entrada no "consumido" =
      //    6 por e-mail, abaixo do teto de 10/min). O teste NÃO mede rate limit. Mais 1 conta de aquecimento.
      //  - Estatística: a MEDIANA das 25 amostras de cada caso; razão = maior mediana / menor mediana; limiar
      //    1,6 (o MESMO de antes; não é o 1,25 do M2). Sem retry e sem escolher lote: as 25 amostras de cada
      //    caso vão inteiras ao log, na ordem de coleta, passando ou não.
      //  - Isto NÃO é "garantia idêntica" à medição anterior: com mais amostras a janela observada muda
      //    (a de antes eram 5 por caso, em 1 lote), e uma razão de lote isolado pode passar de 1,6 sem que a
      //    mediana das 25 passe. O T4 (28/11) viu 1,604 num lote de 5 e 1,058 nas 25.
      //  - Não afirma corrigir a equalização nem ausência de canal temporal: a suspeita de que o caso
      //    "prefixo do outro produto" fosse sistematicamente mais rápido NÃO foi confirmada no T4.
      const LOTES = 5;
      const RODADAS_POR_LOTE = 5;
      // Aquece (JIT, pool, cache do banco): a primeira recusa do arquivo era a mais lenta por isso.
      const aquece = await prepara("f7-aquece");
      for (let i = 0; i < 2; i++) await login(aquece.conta.user.email, casos[0]![1](aquece));
      const tempos: Record<string, number[]> = Object.fromEntries(casos.map(([n]) => [n, []]));
      for (let lote = 0; lote < LOTES; lote++) {
        const preparadas: Array<Awaited<ReturnType<typeof prepara>>> = [];
        for (const [i, [nome]] of casos.entries()) {
          const c = await prepara(`f7-${lote}-${i}`);
          if (nome === "código já consumido") {
            const entrou = await login(c.conta.user.email, {
              senha: SENHA,
              codigoContingencia: c.usado.code,
            });
            expect(entrou.statusCode).toBe(200);
          }
          preparadas.push(c);
        }
        for (let rodada = 0; rodada < RODADAS_POR_LOTE; rodada++) {
          const g = lote * RODADAS_POR_LOTE + rodada;
          for (let k = 0; k < casos.length; k++) {
            const i = (g + k) % casos.length;
            const [nome, corpo] = casos[i]!;
            const c = preparadas[i]!;
            const t0 = performance.now();
            const r = await login(c.conta.user.email, corpo(c));
            tempos[nome]!.push(performance.now() - t0);
            expect(r.statusCode, nome).toBe(401);
            expect(r.json(), nome).toMatchObject(FRASE);
          }
        }
        // Nenhuma falha gastou o código `a`; só a entrada certa do caso "consumido" gastou o `usado`.
        for (const [i, [nome]] of casos.entries()) {
          const gastos = (await codigosDe(preparadas[i]!.conta.user.id))
            .filter((l) => l.used_at !== null)
            .map((l) => l.code_id);
          expect(gastos, nome).toEqual(
            nome === "código já consumido" ? [preparadas[i]!.usado.codeId] : [],
          );
        }
      }
      const mediana = (v: number[]) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)]!;
      const medianas = Object.fromEntries(
        Object.entries(tempos).map(([nome, v]) => [nome, mediana(v)]),
      );
      const valores = Object.values(medianas);
      const razao = Math.max(...valores) / Math.min(...valores);
      console.info(
        `F7 §5.7 (1)(2) ${LOTES} lotes x ${RODADAS_POR_LOTE} rodadas = ${LOTES * RODADAS_POR_LOTE} amostras por caso, ` +
          `intercaladas, em ordem de coleta (ms): ${JSON.stringify(
            Object.fromEntries(Object.entries(tempos).map(([n, v]) => [n, v.map(Math.round)])),
          )} medianas=${JSON.stringify(medianas)} razão=${razao.toFixed(3)} (limiar 1,6)`,
      );
      expect(razao, JSON.stringify(medianas)).toBeLessThan(1.6);
    },
    TIMEOUT_AMOSTRAGEM_5_7_1_2,
  );

  it(
    "F7 §5.7 (1): grant_code inválido SOZINHO (no_credential) também é a mesma 401, no tempo de uma senha errada",
    async () => {
      // AMOSTRAGEM E ESTATÍSTICA (definidas antes de medir, F2 28/11/2026):
      //  - 10 PARES (errada, semSenha), os dois tipos intercalados par a par; a ordem dentro do par alterna
      //    (par par: errada primeiro; par ímpar: semSenha primeiro), para a deriva da máquina cair igual nos dois.
      //  - 5 contas, 2 pares por conta (4 logins por conta, abaixo do teto de 10/min por e-mail).
      //  - Estatística: a MEDIANA dos 10 tempos de cada tipo; razão = maior mediana / menor mediana, limiar 1,6
      //    (o mesmo de antes). Antes eram 2 blocos sequenciais de 3, com o mínimo de cada bloco.
      //  - Sem retry e sem escolher a melhor execução: todos os tempos vão ao log abaixo, passando ou não.
      //  - Isto NÃO afirma resolver a falha de 1,776 do quality-pr 3635; a causa segue desconhecida (o M2 já
      //    intercala e também falhou). A razão deste teste se compara ao limiar 1,6 DELE, não ao 1,25 do M2.
      const PARES = 10;
      const contas: Conta[] = [];
      for (let k = 0; k < PARES / 2; k++)
        contas.push(await contaGerida(`f7-nocred-${k}`, { mfa: true }));
      const tempos: Record<"errada" | "semSenha", number[]> = { errada: [], semSenha: [] };
      const corpos = {
        errada: { senha: "errada-errada-123" },
        semSenha: { codigoLiberacao: "grant-que-nao-existe-1234" },
      } as const;
      const medir = async (tipo: "errada" | "semSenha", conta: Conta) => {
        const t0 = performance.now();
        const r = await login(conta.user.email, corpos[tipo]);
        tempos[tipo].push(performance.now() - t0);
        expect(r.statusCode, tipo).toBe(401);
        expect(r.json(), tipo).toMatchObject(FRASE);
      };
      for (let par = 0; par < PARES; par++) {
        const conta = contas[Math.floor(par / 2)]!;
        const ordem =
          par % 2 === 0 ? (["errada", "semSenha"] as const) : (["semSenha", "errada"] as const);
        for (const tipo of ordem) await medir(tipo, conta);
      }
      const mediana = (v: number[]) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)]!;
      const medianas = { errada: mediana(tempos.errada), semSenha: mediana(tempos.semSenha) };
      const razao =
        Math.max(medianas.errada, medianas.semSenha) / Math.min(medianas.errada, medianas.semSenha);
      console.info(
        `F7 §5.7 (1) ${PARES} pares intercalados (ms): errada=${JSON.stringify(tempos.errada.map(Math.round))} ` +
          `semSenha=${JSON.stringify(tempos.semSenha.map(Math.round))} medianas=${JSON.stringify(medianas)} razão=${razao.toFixed(3)}`,
      );
      expect(razao, JSON.stringify(medianas)).toBeLessThan(1.6);
    },
    TIMEOUT_SCRYPT_PESADO,
  ); // 3ª exceção do timeout local: 20 logins + 5 contas, o triplo do que o teste fazia.

  it("F7-C14 M2: senha errada faz o MESMO trabalho pós-scrypt de senha certa + código errado (leituras de pepper = MACs), sem consumir nada", async () => {
    const peppers = app.get(ContingencyPeppers);
    const original = peppers.byId.bind(peppers);
    let chamadas = 0;
    const espia = vi.spyOn(peppers, "byId").mockImplementation((id: string) => {
      chamadas++;
      return original(id);
    });
    espiaPepper = espia;
    const tela = (senha: string, texto: string) => ({
      senha,
      codigoContingencia: texto,
      codigoLiberacao: texto,
    });
    const medidas: Record<string, number> = {};
    try {
      const casos: Array<[string, (c: Conta) => Record<string, unknown>]> = [
        ["senha errada + código válido", (c) => tela("errada-errada-123", c.codigos[0]!.code)],
        [
          "senha errada + código errado",
          () => tela("errada-errada-123", "CRM-0000-0000-0000-0000"),
        ],
        ["senha certa + código errado", () => tela(SENHA, "CRM-0000-0000-0000-0000")],
        ["senha errada + LIB-", () => tela("errada-errada-123", "LIB-0000-0000-0000-0000")],
        ["senha certa + LIB-", () => tela(SENHA, "LIB-0000-0000-0000-0000")],
      ];
      for (const [nome, corpo] of casos) {
        const c = await contaGerida("m2c", {
          mfa: true,
          codigos: [undefined, undefined, undefined],
        });
        chamadas = 0;
        expect((await login(c.user.email, corpo(c))).statusCode, nome).toBe(401);
        medidas[nome] = chamadas;
        expect(
          (await codigosDe(c.user.id)).filter((l) => l.used_at !== null),
          nome,
        ).toEqual([]);
      }
    } finally {
      espia.mockRestore();
    }
    // 1 (o pepper do verificador) + 3 (um MAC por código livre) em TODOS os casos.
    expect(medidas).toEqual(Object.fromEntries(Object.keys(medidas).map((nome) => [nome, 4])));
  });

  /* Timeout LOCAL deste teste (formato real da tela), e só dele: 180 s. ORÇAMENTO ESTIMADO (não é SLA nem prova
   * de desempenho): 30 amostras por caso = 90 logins + 3 de aquecimento + 21 contas = ~114 derivações de scrypt;
   * a ~0,72-1,27 s por derivação (F2f no .110, CI 3656, quality-01 3635) dá ~82-145 s. Mesmo valor de antes; não
   * reaproveita o do §5.7 e não mexe no timeout global. */
  it("F7-C14 M2: senha certa + código errado e senha errada têm o mesmo tempo no formato real da tela (os dois campos com o mesmo texto)", async () => {
    // 30 amostras FIXAS por caso (definidas aqui, antes de medir; nada depende do resultado): 6 contas x 5
    // rodadas. Cada conta recebe exatamente 5 logins, todos do mesmo caso (teto de 10/min por e-mail). Os casos
    // se alternam a cada amostra, para a deriva da máquina cair igual sobre todos; a posição no trio (1ª, 2ª,
    // 3ª) é balanceada: cada caso ocupa cada posição 10 vezes de 30.
    // LIMITES (lidos no código em 141611a6, não executados): `login` sai de um IP NOVO a cada chamada
    // (`novoIp()`), então o contador do IP e o do par (identificador, IP) valem 1 e a espera por par nunca
    // arma. O que limita é o contador GLOBAL de falhas da organização (`opcoes.globalFailures`, 100): 90
    // medidas + 3 de aquecimento = 93 e o alerta (trabalho extra dentro do login medido) não pode disparar.
    // NÃO troque `novoIp()` por IP fixo: com IP fixo o IP (20) e o par (5 falhas) passam a limitar.
    // O alerta sai em `count === globalFailures + 1` (contingency-limits.ts:142): a 101ª falha. Sem ele, o
    // total tem de ser <= globalFailures, que é o `expect` abaixo. A margem (93 de 100) vale por ser um desenho
    // determinístico com o contador zerado pelo `beforeEach`, não por probabilidade: nada mais soma falhas na
    // organização durante este teste (o pressuposto é um escopo sem outro teste concorrente).
    const inicioTotal = performance.now();
    const CONTAS_POR_CASO = 6;
    const RODADAS = 5;
    const AMOSTRAS = CONTAS_POR_CASO * RODADAS;
    const INDICE_Q1 = Math.floor(AMOSTRAS / 4);
    const LENTO_MS = 700;
    const casos: Array<[string, (c: Conta) => Record<string, unknown>]> = [
      [
        "senha errada + código válido",
        (c) => ({
          senha: "errada-errada-123",
          codigoContingencia: c.codigos[0]!.code,
          codigoLiberacao: c.codigos[0]!.code,
        }),
      ],
      [
        "senha errada + código errado",
        () => ({
          senha: "errada-errada-123",
          codigoContingencia: "CRM-0000-0000-0000-0000",
          codigoLiberacao: "CRM-0000-0000-0000-0000",
        }),
      ],
      [
        "senha certa + código errado",
        () => ({
          senha: SENHA,
          codigoContingencia: "CRM-0000-0000-0000-0000",
          codigoLiberacao: "CRM-0000-0000-0000-0000",
        }),
      ],
    ];
    // Falhas de login que o teste soma no contador GLOBAL da organização (o `beforeEach` o zerou): as medidas
    // mais 1 de aquecimento por caso. Passando de `globalFailures` o alerta dispara DENTRO de um login medido.
    const FALHAS_TOTAIS = (AMOSTRAS + 1) * casos.length;
    expect(FALHAS_TOTAIS).toBeLessThanOrEqual(opcoes.globalFailures);
    const contas = new Map<string, Conta[]>();
    const aquecimento = new Map<string, Conta>();
    for (const [nome] of casos) {
      const lista: Conta[] = [];
      for (let i = 0; i < CONTAS_POR_CASO; i++)
        lista.push(
          await contaGerida(`m2-${lista.length}`, { mfa: true, codigos: [undefined, undefined] }),
        );
      contas.set(nome, lista);
      aquecimento.set(
        nome,
        await contaGerida("m2-aquece", { mfa: true, codigos: [undefined, undefined] }),
      );
    }
    const tempos = new Map<string, number[]>(casos.map(([nome]) => [nome, []]));
    const amostras: Array<{
      seq: number;
      rodada: number;
      conta: number;
      posicao: number;
      caso: string;
      ms: number;
      status: number;
    }> = [];
    // Aquece o JIT, o pool e a cache do banco antes de medir: 1 login por caso, em conta PRÓPRIA do
    // aquecimento (nenhuma conta medida passa de 5 logins) e fora das amostras.
    // O `finally` descarrega o que foi coletado se uma asserção do aquecimento ou do laço interromper o teste
    // (429, status ou corpo inesperado); a falha original segue falhando com a mesma mensagem. LIMITAÇÃO: se o
    // teste estourar o timeout, o corpo não é cancelado e o `finally` só roda quando o `await` em curso
    // terminar, possivelmente depois de o teste já ter sido dado como falho; nesse caso não há garantia de log.
    const carga0 = loadavg();
    let inicio: number;
    let fimAmostragem: number;
    try {
      for (const [nome, corpo] of casos) {
        const c = aquecimento.get(nome)!;
        expect((await login(c.user.email, corpo(c))).statusCode).toBe(401);
      }
      inicio = performance.now();
      for (let rodada = 0; rodada < RODADAS; rodada++) {
        for (let i = 0; i < CONTAS_POR_CASO; i++) {
          // A ordem gira a cada amostra: nenhum caso é sempre o primeiro (o primeiro após uma pausa é mais lento).
          for (let k = 0; k < casos.length; k++) {
            const [nome, corpo] = casos[(k + rodada + i) % casos.length]!;
            const c = contas.get(nome)![i]!;
            const t0 = performance.now();
            const r = await login(c.user.email, corpo(c));
            const ms = performance.now() - t0;
            tempos.get(nome)!.push(ms);
            amostras.push({
              seq: amostras.length,
              rodada,
              conta: i,
              posicao: k,
              caso: nome,
              ms,
              status: r.statusCode,
            });
            expect(r.statusCode, nome).toBe(401);
            expect(r.json(), nome).toMatchObject(FRASE);
          }
        }
      }
      // Fim do laço, logo após a última amostra e antes do registro (que imprime os logs e fica fora da duração).
      fimAmostragem = performance.now();
    } finally {
      // Registro SEM credencial (só índices, nomes de caso e tempos), também na falha antecipada. Nunca
      // e-mail, senha, código, token nem corpo de resposta; e nunca lança (não mascara a falha original).
      try {
        registrarM2({
          cabecalho: `amostras=${AMOSTRAS} contas_por_caso=${CONTAS_POR_CASO} rodadas=${RODADAS} indice_q1=${INDICE_Q1} limiar=${RAZAO_MAXIMA} coletadas=${amostras.length}`,
          carga0,
          amostras,
          tempos,
          lentoMs: LENTO_MS,
        });
      } catch {
        console.info(
          "F7-C14 M2 registro dos brutos falhou (a falha original do teste segue valendo)",
        );
      }
    }
    const duracaoAmostragemMs = fimAmostragem - inicio;
    // 1º quartil, não a mediana: no host de teste (carga ~12) o tempo é bimodal — ~540 ms normal e 800-1000 ms
    // nos picos de carga, que atingem ~40% das amostras e viravam a mediana (razão 1,44 sem diferença de caso).
    // Q1 aprovado não prova ausência de canal temporal.
    const ordenado = (v: number[]) => [...v].sort((x, y) => x - y);
    const quartil = (v: number[]) => ordenado(v)[Math.floor(v.length / 4)]!;
    const quartis = Object.fromEntries([...tempos].map(([nome, v]) => [nome, quartil(v)]));
    for (const v of tempos.values()) expect(v).toHaveLength(AMOSTRAS);
    const nomes = Object.keys(quartis);
    const maior = nomes.reduce((a, b) => (quartis[b]! > quartis[a]! ? b : a));
    const menor = nomes.reduce((a, b) => (quartis[b]! < quartis[a]! ? b : a));
    const razao = quartis[maior]! / quartis[menor]!;
    console.info(
      `F7-C14 M2 1º quartil (ms): ${JSON.stringify(quartis)} razão=${razao.toFixed(3)} maior_q1="${maior}" menor_q1="${menor}" duracao_amostragem_ms=${duracaoAmostragemMs.toFixed(0)} duracao_ate_resumo_ms=${(performance.now() - inicioTotal).toFixed(0)}`,
    );
    expect(razao, JSON.stringify(quartis)).toBeLessThan(RAZAO_MAXIMA);
    // Nenhum dos códigos foi gasto, nem pelo caso "senha errada + código válido".
    for (const lista of [...contas.values(), [...aquecimento.values()]])
      for (const c of lista)
        expect((await codigosDe(c.user.id)).filter((l) => l.used_at !== null)).toEqual([]);
  }, 180_000);

  it("F7-C14 B3: falha de código/liberação nunca grava o texto recebido em log, auditoria nem evento", async () => {
    const errado = codigoDe(); // bem formado, nunca registrado
    const textos = [
      errado.code,
      errado.normalized,
      "LIB-ZZZZ-YYYY-XXXX-WWWW",
      "lixo-marcador-b3-9137",
    ];
    const saidas: string[] = [];
    const espia = (escreve: typeof process.stdout.write) =>
      vi.spyOn(process.stdout, "write").mockImplementation(((
        trecho: unknown,
        ...resto: unknown[]
      ) => {
        saidas.push(String(trecho));
        return (escreve as (...a: unknown[]) => boolean).call(process.stdout, trecho, ...resto);
      }) as typeof process.stdout.write);
    const out = espia(process.stdout.write.bind(process.stdout));
    const err = vi.spyOn(process.stderr, "write").mockImplementation(((trecho: unknown) => {
      saidas.push(String(trecho));
      return true;
    }) as typeof process.stderr.write);
    try {
      for (const texto of textos) {
        // Uma conta por texto: o login tem teto de 10/min por e-mail.
        const conta = await contaGerida("b3", { mfa: true, codigos: [undefined] });
        for (const senha of [SENHA, "errada-errada-123"]) {
          const r = await login(conta.user.email, {
            senha,
            codigoContingencia: texto,
            codigoLiberacao: texto,
          });
          expect(r.statusCode).toBe(401);
        }
        const sozinho = await login(conta.user.email, { codigoLiberacao: texto });
        expect(sozinho.statusCode).toBe(401);
      }
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
    const tabelas = await Promise.all([
      migrator.selectFrom("audit_log").selectAll().where("organization_id", "=", org.id).execute(),
      migrator
        .selectFrom("iam_contingency_event")
        .selectAll()
        .where("organization_id", "=", org.id)
        .execute(),
      migrator.selectFrom("iam_contingency_limit").selectAll().execute(),
    ]);
    const tudo = JSON.stringify([saidas, tabelas]).toLowerCase();
    for (const texto of textos) expect(tudo, texto).not.toContain(texto.toLowerCase());
  });

  it("F7 §5.7 (3): toda falha, de qualquer dos 6 tipos, conta no par e no IP; a espera começa em 1 s e vai a 30 s", async () => {
    const conta = await contaGerida("f7-limite", { mfa: true });
    // Preparo do caso: limpa os contadores de ip e de par antes do cenário; a leitura abaixo usa a chave exata deste cenário.
    await migrator
      .deleteFrom("iam_contingency_limit")
      .where("scope", "in", ["ip", "identifier_ip"])
      .execute();
    const ip = novoIp();
    const tentar = (corpo: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: "/api/auth/login",
        remoteAddress: ip,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ email: conta.user.email, ...corpo }),
      });
    const falhas = [
      { senha: "errada-errada-123" },
      { senha: SENHA, codigoContingencia: "CRM-0000-0000-0000-0000" },
      { senha: SENHA, codigoContingencia: "PCP-0000-0000-0000-0000" },
      { senha: SENHA, codigoLiberacao: "grant-que-nao-existe-1234" },
      { senha: SENHA },
    ];
    for (const corpo of falhas) expect((await tentar(corpo)).statusCode).toBe(401);
    // A 5ª falha armou a espera: a próxima, do mesmo par, é recusada NA HORA com 429 e Retry-After de 1 s.
    await limparContadoresDeLimite(); // CRM-D: aqui se mede a espera do verificador, não a da conta
    const barrada = await tentar({ senha: SENHA });
    expect(barrada.statusCode).toBe(429);
    // A recusa diz quanto falta ("tente novamente em Ns"): de 1 s (1ª espera) a 30 s (teto).
    const espera = Number(/em (\d+)s/.exec(String(barrada.json().message))?.[1]);
    expect(espera).toBeGreaterThanOrEqual(1);
    expect(espera).toBeLessThanOrEqual(30);
    // O IP contou todas as tentativas (5 falhas + a barrada); o par tem 5 falhas. Lê as chaves EXATAS
    // deste cenário, derivadas como o produto as deriva (contingency-limits.ts:69 e contingency.service.ts:122):
    // `ip` = o próprio IP; `identifier_ip` = HMAC("par", e-mail normalizado como auth.service.ts:136, IP).
    // Exatamente UMA linha por chave: linha de outro IP ou par não entra, e duplicada ou ausente reprova.
    const chaveDoPar = app
      .get(ContingencyLimitKey, { strict: false })
      .hmac("par", conta.user.email.trim().toLowerCase(), ip);
    const linhasDe = (scope: string, key: string) =>
      migrator
        .selectFrom("iam_contingency_limit")
        .select(["count"])
        .where("scope", "=", scope)
        .where("key", "=", key)
        .execute();
    const linhasDoIp = await linhasDe("ip", ip);
    const linhasDoPar = await linhasDe("identifier_ip", chaveDoPar);
    expect(linhasDoIp).toHaveLength(1);
    expect(linhasDoPar).toHaveLength(1);
    expect(Number(linhasDoIp[0]!.count)).toBeGreaterThanOrEqual(6);
    expect(Number(linhasDoPar[0]!.count)).toBe(5);
    // Outro IP, mesma conta: não herda a espera do par (não é bloqueio da conta), mas a falha segue contada.
    expect((await login(conta.user.email, { senha: "errada-errada-123" })).statusCode).toBe(401);
  });

  it("aceite 2: alvo administrador → 202 sem código; o mesmo admin e o alvo são recusados; o 2º admin libera; a sessão da liberação não libera outra", async () => {
    const tokenA = await entrar(adminA);
    const r = await liberar(tokenA, adminB, "mfa_waiver");
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ status: "awaiting_approval" });
    expect(r.json().grant_code).toBeUndefined();
    const grantId = r.json().grant_id as string;
    let linha = (await liberacoesDe(adminB.user.id))[0]!;
    expect(linha.code_mac).toBeNull();
    expect(linha.target_is_admin).toBe(true);
    expect(await eventos("grant_issued", adminB.user.id)).toHaveLength(0);

    // A tela de usuários acha a pendência por aqui (2º administrador).
    const tokenDaTela = await entrar(adminC);
    const situacao = async () =>
      (
        await app.inject({
          method: "GET",
          url: GRANTS,
          headers: { authorization: `Bearer ${tokenDaTela}` },
        })
      ).json();
    expect(await situacao()).toMatchObject({
      open: true,
      pending: [{ id: grantId, localUserId: adminB.user.id, viewerCanApprove: true }],
    });

    // Pendente não serve para entrar.
    expect(
      (await login(adminB.user.email, { senha: SENHA, codigoLiberacao: "LIB-0000-0000-0000-0000" }))
        .statusCode,
    ).toBe(401);

    // Mesmo admin: recusado. O alvo aprovando a si mesmo: recusado. Corpo que não é `{}`: 400.
    const proprio = await aprovar(tokenA, grantId);
    expect(proprio.statusCode).toBe(403);
    expect(JSON.stringify(proprio.json())).toMatch(/SELF_APPROVAL_FORBIDDEN/);
    expect((await aprovar(await entrar(adminC), grantId, { x: 1 })).statusCode).toBe(400);

    // O segundo administrador aprova: 200 com o código; P06 grant_issued nasce AGORA.
    const tokenC = await entrar(adminC);
    const ok = await aprovar(tokenC, grantId);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().grant_code).toMatch(/^LIB-/);
    linha = (await liberacoesDe(adminB.user.id))[0]!;
    expect(linha.second_approver_local_user_id).toBe(adminC.user.id);
    expect(linha.code_mac).toHaveLength(32);
    expect(linha.approved_at).not.toBeNull();
    expect(await eventos("grant_issued", adminB.user.id)).toHaveLength(1);
    expect(await situacao()).toEqual({ open: true, pending: [] });
    // Aprovar de novo: não há pendência.
    expect((await aprovar(tokenC, grantId)).statusCode).toBe(409);

    // O alvo administrador entra com senha + grant_code; a sessão nasce de liberação.
    const entrou = await login(adminB.user.email, {
      senha: SENHA,
      codigoLiberacao: ok.json().grant_code,
    });
    expect(entrou.statusCode).toBe(200);
    expect((await sessaoMaisNova(adminB.user.id)).auth_method).toBe("cmiam_grant");
    // Condição 3: sessão nascida de liberação não libera nem aprova.
    const tokenB = entrou.json().accessToken as string;
    const alvo = await contaSemCredencial("encadeada");
    const encadeada = await liberar(tokenB, alvo, "no_credential");
    expect(encadeada.statusCode).toBe(403);
    expect(JSON.stringify(encadeada.json())).toMatch(/GRANT_SESSION_CANNOT_GRANT/);
    expect(await liberacoesDe(alvo.user.id)).toHaveLength(0);
  });

  it("aceite 2: o alvo administrador não aprova a própria liberação", async () => {
    const alvo = await contaGerida("alvoAdm", { role: "org_admin" });
    const tokenAlvo = await entrar(alvo);
    const r = await liberar(await entrar(adminA), alvo, "mfa_waiver");
    expect(r.statusCode).toBe(202);
    const recusa = await aprovar(tokenAlvo, r.json().grant_id);
    expect(recusa.statusCode).toBe(403);
    expect(JSON.stringify(recusa.json())).toMatch(/TARGET_APPROVAL_FORBIDDEN/);
    expect((await liberacoesDe(alvo.user.id))[0]!.code_mac).toBeNull();
  });

  it("condições do §9: fechada → 409; autoliberação, motivo curto, no_credential para administrador, alvo inativo, recusado e sem vínculo", async () => {
    const token = await entrar(adminA);
    const alvo = await contaSemCredencial("cond");

    gate.open = false;
    const fechada = await liberar(token, alvo, "no_credential");
    expect(fechada.statusCode).toBe(409);
    expect(JSON.stringify(fechada.json())).toMatch(/contingency_closed/);
    gate.open = true;

    expect((await liberar(token, adminA, "mfa_waiver")).statusCode).toBe(403); // ninguém libera a si mesmo
    expect((await liberar(token, alvo, "no_credential", "curto")).statusCode).toBe(400);
    expect((await liberar(token, alvo, "no_credential", "x".repeat(501))).statusCode).toBe(400);
    expect((await liberar(token, alvo, "qualquer")).statusCode).toBe(400);
    expect(
      (
        await post(token, GRANTS, {
          local_user_id: alvo.user.id,
          grant_type: "no_credential",
          reason: MOTIVO,
          extra: 1,
        })
      ).statusCode,
    ).toBe(400);
    expect((await liberar(token, adminC, "no_credential")).statusCode).toBe(422); // permissão igual: só mfa_waiver

    gate.refused.add(alvo.user.id);
    expect((await liberar(token, alvo, "no_credential")).statusCode).toBe(422);
    gate.refused.clear();

    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", alvo.user.id)
      .execute();
    expect((await liberar(token, alvo, "no_credential")).statusCode).toBe(422);
    await migrator
      .updateTable("users")
      .set({ status: "ativo" })
      .where("id", "=", alvo.user.id)
      .execute();

    await migrator
      .deleteFrom("iam_account_link")
      .where("local_user_id", "=", alvo.user.id)
      .execute();
    expect((await liberar(token, alvo, "no_credential")).statusCode).toBe(422);
    expect(await liberacoesDe(alvo.user.id)).toHaveLength(0);

    // Quem chama precisa ser administrador.
    const membro = await contaGerida("membro");
    expect((await liberar(await entrar(membro), alvo, "no_credential")).statusCode).toBe(403);
  });

  it("10 liberações por administrador por hora: a 11ª é 429, e a janela anda com o relógio", async () => {
    const quem = await contaGerida("limite", { role: "org_admin" });
    const token = await entrar(quem);
    const alvo = await contaSemCredencial("alvolim");
    for (let i = 0; i < 10; i++)
      expect((await liberar(token, alvo, "no_credential")).statusCode).toBe(201);
    const onze = await liberar(token, alvo, "no_credential");
    expect(onze.statusCode).toBe(429);
    expect(JSON.stringify(onze.json())).toMatch(/RATE_LIMITED|limite de liberações/);
    // Outro administrador não é afetado.
    expect((await liberar(await entrar(adminC), alvo, "no_credential")).statusCode).toBe(201);
    // Uma hora depois o teto zera.
    deslocamentoMs = 61 * 60_000;
    expect((await liberar(token, alvo, "no_credential")).statusCode).toBe(201);
  });

  it("o código e a aprovação pendente vencem juntos (15 min): vencido não entra e não se aprova", async () => {
    const alvo = await contaSemCredencial("venc");
    const tokenA = await entrar(adminA);
    const r = await liberar(tokenA, alvo, "no_credential");
    const pendente = await liberar(tokenA, adminB, "mfa_waiver");
    expect(r.statusCode).toBe(201);
    expect(pendente.statusCode).toBe(202);
    const quando = new Date(r.json().expires_at).getTime() - Date.now();
    expect(quando).toBeGreaterThan(14 * 60_000);
    expect(quando).toBeLessThanOrEqual(15 * 60_000 + 2_000);

    deslocamentoMs = 16 * 60_000;
    expect(
      (await login(alvo.user.email, { codigoLiberacao: r.json().grant_code })).statusCode,
    ).toBe(401);
    expect((await aprovar(await entrar(adminC), pendente.json().grant_id)).statusCode).toBe(409);
  });

  // ---------------------------------------------------------------------------------------
  // (d) invalidação
  // ---------------------------------------------------------------------------------------

  it("aceite 2: R06 invalida os códigos e as liberações da conta", async () => {
    const c = await contaGerida("r06", { mfa: true, codigos: [undefined, undefined] });
    const lib = await liberar(await entrar(adminA), c, "mfa_waiver");
    expect(lib.statusCode).toBe(201);
    expect(await codigosDe(c.user.id)).toHaveLength(2);

    const r06 = await maquina("write", "users.offboard", `${BASE}/users/${c.externalId}/offboard`, {
      reason_code: "termination",
      handover: { target_local_user_id: null },
    });
    expect(r06.res.statusCode).toBe(200);
    expect(await codigosDe(c.user.id)).toHaveLength(0);
    const [linha] = await liberacoesDe(c.user.id);
    expect(linha!.revoked_at).not.toBeNull();
    // O grant_code revogado não entra mais (e a conta está desligada de qualquer forma).
    expect(
      (await login(c.user.email, { senha: SENHA, codigoLiberacao: lib.json().grant_code }))
        .statusCode,
    ).toBe(401);
  });

  it("aceite 2: R19 (eraseUserAccount) apaga os códigos e as liberações da conta", async () => {
    const c = await contaGerida("r19", { mfa: true, codigos: [undefined] });
    const lib = await liberar(await entrar(adminA), c, "mfa_waiver");
    expect(lib.statusCode).toBe(201);
    await withTenant(getMigratorDb(), { organizationId: org.id }, (trx) =>
      eraseUserAccount(trx, {
        organizationId: org.id,
        userId: c.user.id,
        actorUserId: null,
        replacementManagerId: null,
      }),
    );
    expect(await codigosDe(c.user.id)).toHaveLength(0);
    expect(await liberacoesDe(c.user.id)).toHaveLength(0);
  });

  it("aceite 2: o retorno ao normal expira as liberações não usadas e derruba as sessões nascidas de liberação", async () => {
    const usada = await contaSemCredencial("retorno1");
    const naoUsada = await contaSemCredencial("retorno2");
    const token = await entrar(adminA);
    const g1 = await liberar(token, usada, "no_credential");
    const g2 = await liberar(token, naoUsada, "no_credential");
    expect(
      (await login(usada.user.email, { codigoLiberacao: g1.json().grant_code })).statusCode,
    ).toBe(200);
    const sessao = await sessaoMaisNova(usada.user.id);
    expect(sessao.revoked_at).toBeNull();

    const fonte = app.get(CmiamReconciliationService, { strict: false });
    const r = await fonte.encerrarLiberacoes(org.id);
    expect(r.sessoes).toBeGreaterThanOrEqual(1);
    expect(r.expiradas).toBeGreaterThanOrEqual(1);
    expect((await sessaoMaisNova(usada.user.id)).revoked_reason).toBe("liberacao-encerrada");
    expect((await liberacoesDe(naoUsada.user.id))[0]!.revoked_at).not.toBeNull();
    expect(
      (await login(naoUsada.user.email, { codigoLiberacao: g2.json().grant_code })).statusCode,
    ).toBe(401);
    // As sessões de CONTINGÊNCIA (verificador) não são tocadas por isto.
    expect((await sessaoMaisNova(adminA.user.id)).revoked_at).toBeNull();
  });
});

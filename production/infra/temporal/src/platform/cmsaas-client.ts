import { createHash, createHmac, createPublicKey, verify as cryptoVerify } from "node:crypto";

/**
 * Fase 12 (doc 10 §3): cliente real do hook de governança do CMSaaS (ADR 0011 §6) — reaproveita
 * o DESENHO provado no Gate E, Spike 11/12 (`o spike de cliente OpenAPI do Gate E/src/
 * cmsaasGovernanceClient.ts`, `X-Signature = HMAC-SHA256(apiKey, rawBody)`), mas escrito à mão
 * em vez de `openapi-fetch` + codegen: o contrato real que esta fase precisa (heartbeat +
 * ai-proxy, confirmado contra `saasmanager-01` em 06/08/2026) tem só 2 endpoints estáveis — a
 * máquina de codegen do spike (pensada para uma spec maior/em evolução) seria peso morto aqui.
 * Decisão registrada no doc 10 §6, não uma divergência silenciosa do ADR 0011.
 */

export interface LicenseStatusPayload {
  /** D18: id da chave DIÁRIA que assinou (resolvido pelo keyset). Ausente só em CMSaaS anterior ao keyset. */
  kid?: string;
  installation_id: string;
  customer_name: string;
  customer_city: string | null;
  customer_state: string | null;
  customer_logo_base64: string | null;
  status: "active" | "suspended";
  block_mode: "full_lockout" | "read_only" | null;
  modules: string[];
  plan_name: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  issued_at: string;
  valid_until: string;
}

export interface IaKbBillingCycle {
  cycle_start: string;
  cycle_end: string;
  markup_percent_at_close: string;
  real_cost_usd: string;
  billed_cost_usd: string;
  call_count: number;
  status: string;
  /**
   * Forma REAL gravada pelo CMSaaS em `ia_kb_billing` (a mesma que o card de billing lê): o que
   * o heartbeat de fato traz é o ciclo corrente, com estes campos. Opcionais porque as duas
   * formas convivem neste tipo desde a Fase 12.
   */
  next_due_date?: string;
  billing_due_day?: number;
  cycle_call_count?: number;
  cycle_billed_cost_usd?: number | string;
}

export interface HeartbeatCommand {
  id: string;
  type: string;
  payload?: unknown;
}

export interface HeartbeatLatestRelease {
  id: string;
  version: string;
  channel: string;
  code_ref: string;
  published_at: string | null;
}

export interface HeartbeatMessage {
  id: string;
  audience: string;
  body: string;
  created_at: string;
  expires_at: string | null;
}

export interface HeartbeatResponse {
  success: boolean;
  license?: LicenseStatusPayload;
  signature?: string;
  commands?: HeartbeatCommand[];
  /**
   * Assinatura LEGADA de `{commands, latest_release}`. O CMCRM **não a usa** — ela não assina o
   * conteúdo dos comandos (CDC14-F2-001, ver `verifyCommandsSignature` abaixo). Declarada só para
   * que o campo não pareça esquecido a quem ler a resposta real do CMSaaS.
   */
  commands_signature?: string;
  /** CDC14-F2-001: a assinatura que de fato cobre o conteúdo. É esta que o CMCRM exige. */
  commands_signature_v2?: string;
  /**
   * Fase 2, item 2: o campo que a interface antiga não conhecia. `message` (singular, mais abaixo)
   * é a mensagem de ERRO da resposta — nunca foi isto, e confundir os dois foi como as mensagens
   * do CMSaaS ficaram um ano sendo descartadas em silêncio.
   */
  messages?: HeartbeatMessage[];
  messages_signature?: string;
  latest_release?: HeartbeatLatestRelease | null;
  ia_kb_billing?: IaKbBillingCycle | null;
  /** O que este heartbeat mandou em `ai_task_config` e o CMSaaS NÃO gravou (Fase 1, item 6). */
  ai_task_config_descartadas?: Array<{ task_type: string; motivo: string }>;
  /** O que o CMSaaS fez com o `ai_task_catalog` declarado neste heartbeat (Fase 4, item 1). */
  ai_task_catalog_adotado?: { acrescentadas: string[]; removidas: string[]; atualizadas: string[] } | null;
  /** IAcache (D17): envelope cifrado e assinado (chave DIÁRIA do kid) — ver `abrirEnvelopeOffline`. Campo irmão, aditivo. */
  offline_config?: Record<string, unknown> | null;
  offline_config_signature?: string;
  /** D18: keyset das chaves de licença, assinado pela RAIZ (ou pela reserva) — ver `avaliarKeyset`. Campo irmão, aditivo. */
  license_keyset?: Record<string, unknown> | null;
  license_keyset_signature?: string;
  /**
   * D18: `kid` da chave DIÁRIA que assinou `commands`/`messages` (entra no envelope assinado como
   * `kid`). Nome do campo ASSUMIDO até o CMSaaS S1 fixá-lo — ver docs/08-PENDENCIAS.md.
   */
  kid?: string;
  message?: string;
}

// Chave pública Ed25519 do CMSaaS (`saasmanager-01`, `signing_keys.public_key`, `key_an91ehk76`)
// — metade PÚBLICA do par, não é segredo (mesmo padrão de `FLEET_MANAGER_PUBLIC_KEY` em
// `commercial-assistant-ai/server/utils/fleetLicense.ts`, confirmado real em 06/08/2026): baked
// no build, nunca obtida em runtime, para uma resposta de heartbeat comprometida não poder
// trocar a chave de verificação por uma do atacante.
//
// Prontidão comercial (19/09/2026), CORREÇÃO do que a entrega anterior deixou passar: esta
// constante tinha virado ARG de build lido de `process.env` no carregamento do módulo — e isso
// NÃO embutia nada de verdade. O worker roda por `tsx` (código interpretado, nunca um `dist/`
// compilado), e `ENV` de imagem é sobrescrevível em runtime por qualquer `-e
// CMSAAS_LICENSE_PUBLIC_KEY=...` no `docker run`/compose do host do cliente: a SEGUNDA barreira
// (a chave certa é o que impede um CMSaaS falso de fazer uma licença falsa verificar e liberar
// módulo à vontade — `CMSAAS_BASE_URL` já é configurável) continuava trocável por quem controla
// a instalação. A demonstração contra o CMSaaS demo (`192.168.3.138`) só provou o valor da
// barreira porque, por sorte, nada tinha injetado a chave do demo em lugar nenhum.
//
// Correção: **sem `process.env` para esta chave, em NENHUM caminho de execução.** O literal
// abaixo é fixado pelo `Dockerfile.worker`, que SUBSTITUI esta linha, byte a byte, no ARQUIVO
// FONTE durante o build (`sed`, com `grep -c` conferindo exatamente 1 ocorrência ANTES de
// trocar — falha o build se não achar, em vez de gerar imagem com a chave errada em silêncio;
// ver README-build.md). Sem variável de ambiente nenhuma na jogada, depois do build não existe
// forma de mudar este valor sem reconstruir a imagem com outro `--build-arg`. F3-1b6 (06/12/2026): o literal abaixo é a pública de DEV (.102), usada só por `pnpm worker` local e
// pela suíte de teste. Nenhuma imagem a herda por padrão: o `Dockerfile.worker` não tem padrão para o
// ARG e falha sem ele; `build.sh` só a usa com `CMCRM_BUILD_DEV=1` (host cmcrm-dev-01).
const CMSAAS_LICENSE_PUBLIC_KEY = "MCowBQYDK2VwAyEAhHOq3vmwve6en5Zy8CcL5GQwceu5W1FXZlkJ3BQHaxs=";

// ---------------------------------------------------------------------------------------------
// D18 (obra CMSaaS Fase 2, contrato C1) — keyset da chave de licença.
//
// Dois papéis, nunca misturados (desenho §4, decisões do dono 05/12/2026, §8):
//  - RAIZ (e a RAIZ DE RESERVA): privada FORA de qualquer servidor, assina SÓ o keyset. As
//    públicas são LITERAIS de build, no mesmo padrão do literal acima — trocadas por `sed` no
//    `Dockerfile.worker` (ARG `CMSAAS_KEYSET_ROOT_PUBLIC_KEY`/`CMSAAS_KEYSET_RESERVE_PUBLIC_KEY`),
//    sem `process.env`. A pública do literal acima NÃO é raiz: é a chave de licença LEGADA, e só
//    vale enquanto nenhum keyset foi aplicado.
//  - DIÁRIA: listada no keyset; assina licença, comandos, mensagens e envelopes. Nunca keyset.
//
// As públicas reais só existem depois da cerimônia da Fase 3 (runbook). Até lá os dois literais
// são "" = não configurado: NENHUM keyset é aceito (falha fechado) e a instalação segue pela chave
// legada, exatamente como antes. Inserir as públicas reais é item da F3, não código.
// ---------------------------------------------------------------------------------------------
const CMSAAS_KEYSET_ROOT_PUBLIC_KEY = "";
const CMSAAS_KEYSET_RESERVE_PUBLIC_KEY = "";

/** Tolerância de relógio (D18): ±5 min nas datas do keyset e das chaves. */
export const KEYSET_CLOCK_SKEW_MS = 5 * 60 * 1000;

export type StatusDeChaveDoKeyset = "active" | "accepted" | "revoked";

export interface ChaveDoKeyset {
  kid: string;
  public_key_spki_b64: string;
  status: StatusDeChaveDoKeyset;
  not_before: string;
  accept_until: string | null;
}

export interface KeysetDeLicenca {
  type: "cmsaas.license_keyset";
  schema_version: 1;
  version: number;
  issued_at: string;
  root_kid: string;
  license_public_keys: ChaveDoKeyset[];
}

/** O que a instalação PERSISTE do keyset aplicado (colunas `license_keyset*` de `platform_installation_status`). */
export interface KeysetPersistido {
  keyset: unknown;
  signatureB64: string | null;
  /** `license_keyset_version` guardada (0 = nunca houve). Versão > 0 com keyset NULL = inválido. */
  version?: number;
}

/** Confiança vigente: `nenhum` = nada aplicado (vale a chave legada); `invalido` = o guardado não verifica mais (falha fechado). */
export type EstadoDoKeyset =
  | { tipo: "nenhum" }
  | { tipo: "aplicado"; keyset: KeysetDeLicenca; hash: string }
  | { tipo: "invalido" };

export type MotivoDeRecusaDoKeyset =
  | "sem_raiz_configurada"
  | "sem_assinatura"
  | "assinatura_invalida"
  | "formato_invalido"
  | "raiz_como_chave_de_licenca"
  | "relogio_futuro"
  | "downgrade"
  | "conteudo_divergente";

export type DecisaoDoKeyset =
  | { aplicar: true; keyset: KeysetDeLicenca; hash: string; signatureB64: string }
  | { aplicar: false; motivo: MotivoDeRecusaDoKeyset | "ja_aplicado" };

const SPKI_ED25519_B64 = /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/;

function ed25519PublicaValida(spkiB64: string): boolean {
  try {
    const k = createPublicKey({ key: Buffer.from(spkiB64, "base64"), format: "der", type: "spki" });
    return k.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

function verificarEd25519(spkiB64: string, dados: string, signatureB64: string | undefined): boolean {
  if (!signatureB64) return false;
  try {
    const publicKey = createPublicKey({ key: Buffer.from(spkiB64, "base64"), format: "der", type: "spki" });
    if (publicKey.asymmetricKeyType !== "ed25519") return false;
    return cryptoVerify(null, Buffer.from(dados, "utf8"), publicKey, Buffer.from(signatureB64, "base64"));
  } catch {
    return false;
  }
}

/** As raízes configuradas no build (principal + reserva), sem as não configuradas. */
export function raizesDeKeyset(): string[] {
  return [CMSAAS_KEYSET_ROOT_PUBLIC_KEY, CMSAAS_KEYSET_RESERVE_PUBLIC_KEY].filter((r) => r.length > 0);
}

/** SHA-256 hex dos bytes canônicos — identifica o conteúdo do keyset (mesma versão, mesmo hash). */
export function hashDoKeyset(keyset: unknown): string {
  return createHash("sha256").update(canonicalJsonDeep(keyset), "utf8").digest("hex");
}

function dataValida(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

/** Forma de UMA chave do keyset; devolve o `kid` ou null. */
function formaDaChaveDoKeyset(c: unknown): string | null {
  if (c === null || typeof c !== "object" || Array.isArray(c)) return null;
  const ch = c as Record<string, unknown>;
  if (typeof ch.kid !== "string" || ch.kid.length === 0) return null;
  if (typeof ch.public_key_spki_b64 !== "string" || !SPKI_ED25519_B64.test(ch.public_key_spki_b64)) return null;
  if (!ed25519PublicaValida(ch.public_key_spki_b64)) return null;
  if (ch.status !== "active" && ch.status !== "accepted" && ch.status !== "revoked") return null;
  if (dataValida(ch.not_before) === null) return null;
  if (ch.accept_until !== null && dataValida(ch.accept_until) === null) return null;
  return ch.kid;
}

/** Valida a FORMA (só string/inteiro/booleano/null, campos exatos) — nunca confia no que o fio entregou. */
export function validarFormaDoKeyset(entrada: unknown): KeysetDeLicenca | null {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) return null;
  const k = entrada as Record<string, unknown>;
  if (k.type !== "cmsaas.license_keyset" || k.schema_version !== 1) return null;
  if (typeof k.version !== "number" || !Number.isSafeInteger(k.version) || k.version < 1) return null;
  if (dataValida(k.issued_at) === null) return null;
  if (typeof k.root_kid !== "string" || k.root_kid.length === 0) return null;
  if (!Array.isArray(k.license_public_keys) || k.license_public_keys.length === 0) return null;
  const vistos = new Set<string>();
  for (const c of k.license_public_keys as unknown[]) {
    const kid = formaDaChaveDoKeyset(c);
    if (kid === null || vistos.has(kid)) return null;
    vistos.add(kid);
  }
  return entrada as KeysetDeLicenca;
}

/**
 * Decide se um keyset recebido pode ser APLICADO. Ordem fixa e falha fechado em cada passo:
 * raiz configurada → assinatura da raiz/reserva sobre `canonicalJsonDeep` → forma → nenhuma chave
 * de licença igual a uma raiz (papéis separados) → relógio → versão (sem downgrade; igual exige o
 * mesmo hash). Pura: `raizes`, `atual` e `agora` entram por parâmetro (os testes usam chaves de teste).
 */
export function avaliarKeyset(entrada: {
  keyset: unknown;
  signatureB64: string | undefined;
  raizes: string[];
  atual: { version: number; hash: string } | null;
  agora?: Date;
}): DecisaoDoKeyset {
  const agoraMs = (entrada.agora ?? new Date()).getTime();
  if (entrada.raizes.length === 0) return { aplicar: false, motivo: "sem_raiz_configurada" };
  if (!entrada.signatureB64) return { aplicar: false, motivo: "sem_assinatura" };
  let bytes: string;
  try {
    bytes = canonicalJsonDeep(entrada.keyset);
  } catch {
    return { aplicar: false, motivo: "formato_invalido" };
  }
  if (!entrada.raizes.some((r) => verificarEd25519(r, bytes, entrada.signatureB64))) {
    return { aplicar: false, motivo: "assinatura_invalida" };
  }
  const keyset = validarFormaDoKeyset(entrada.keyset);
  if (!keyset) return { aplicar: false, motivo: "formato_invalido" };
  if (keyset.license_public_keys.some((c) => entrada.raizes.includes(c.public_key_spki_b64))) {
    return { aplicar: false, motivo: "raiz_como_chave_de_licenca" };
  }
  if (Date.parse(keyset.issued_at) > agoraMs + KEYSET_CLOCK_SKEW_MS) return { aplicar: false, motivo: "relogio_futuro" };
  const hash = hashDoKeyset(keyset);
  if (entrada.atual) {
    if (keyset.version < entrada.atual.version) return { aplicar: false, motivo: "downgrade" };
    if (keyset.version === entrada.atual.version) {
      return { aplicar: false, motivo: hash === entrada.atual.hash ? "ja_aplicado" : "conteudo_divergente" };
    }
  }
  return { aplicar: true, keyset, hash, signatureB64: entrada.signatureB64 };
}

/**
 * A chave pública (SPKI) que um `kid` pode usar AGORA, ou null. `revoked` nunca; `accepted` só até
 * `accept_until`; `active` só a partir de `not_before`; ±5 min de relógio nas duas bordas.
 */
export function chaveDoKeyset(keyset: KeysetDeLicenca, kid: string, agora: Date = new Date()): string | null {
  const agoraMs = agora.getTime();
  const c = keyset.license_public_keys.find((x) => x.kid === kid);
  if (!c || c.status === "revoked") return null;
  if (agoraMs < Date.parse(c.not_before) - KEYSET_CLOCK_SKEW_MS) return null;
  if (c.status === "accepted") {
    if (c.accept_until === null) return null; // `accepted` sem prazo não existe: falha fechado
    if (agoraMs > Date.parse(c.accept_until) + KEYSET_CLOCK_SKEW_MS) return null;
  } else if (c.accept_until !== null && agoraMs > Date.parse(c.accept_until) + KEYSET_CLOCK_SKEW_MS) {
    return null;
  }
  return c.public_key_spki_b64;
}

/**
 * Reconstrói o estado a partir do que foi persistido. Reverifica a assinatura contra as raízes
 * deste build: um keyset adulterado no banco (ou assinado por raiz que este build não conhece) vira
 * `invalido` — falha FECHADO, e NÃO volta à chave legada (isso reabriria o que o keyset fechou).
 */
export function restaurarEstadoDoKeyset(
  persistido: KeysetPersistido | null | undefined,
  raizes: string[] = raizesDeKeyset(),
): EstadoDoKeyset {
  if (!persistido) return { tipo: "nenhum" };
  if (persistido.keyset === null || persistido.keyset === undefined) {
    // Versão > 0 com keyset NULL: já houve keyset e ele sumiu/foi apagado — não é "nunca houve" (isso
    // devolveria a confiança à chave legada). Falha fechado.
    return (persistido.version ?? 0) > 0 ? { tipo: "invalido" } : { tipo: "nenhum" };
  }
  const d = avaliarKeyset({
    keyset: persistido.keyset,
    signatureB64: persistido.signatureB64 ?? undefined,
    raizes,
    atual: null,
    // O `issued_at` já foi conferido contra o relógio quando foi aplicado; aqui não se reavalia.
    agora: new Date(8.64e15),
  });
  return d.aplicar ? { tipo: "aplicado", keyset: d.keyset, hash: d.hash } : { tipo: "invalido" };
}

let estadoDoKeyset: EstadoDoKeyset = { tipo: "nenhum" };

export function definirEstadoDoKeyset(estado: EstadoDoKeyset): void {
  estadoDoKeyset = estado;
}

export function estadoAtualDoKeyset(): EstadoDoKeyset {
  return estadoDoKeyset;
}

/** `applied_keyset_version` do pedido do heartbeat: 0 quando nada (válido) está aplicado. */
export function versaoDoKeysetAplicado(estado: EstadoDoKeyset = estadoDoKeyset): number {
  return estado.tipo === "aplicado" ? estado.keyset.version : 0;
}

/** Chave que verifica um dado assinado cujo `kid` (dentro do payload) é `kid`; ver `escolherChavePublica`. */
export function escolherChavePublica(
  kid: unknown,
  estado: EstadoDoKeyset = estadoDoKeyset,
  agora: Date = new Date(),
  legada: string = CMSAAS_LICENSE_PUBLIC_KEY,
): string | null {
  if (estado.tipo === "invalido") return null;
  // Antes do 1º keyset só a chave legada existe — com ou sem `kid` (um CMSaaS já com kid, ainda sem
  // keyset entregue, não pode derrubar a licença: a confiança é a mesma de hoje).
  if (estado.tipo === "nenhum") return legada;
  // Com keyset: payload sem kid é recusado; com kid, só a chave que o keyset lista e permite agora.
  if (typeof kid !== "string" || kid.length === 0) return null;
  return chaveDoKeyset(estado.keyset, kid, agora);
}

/** Contexto injetável (testes): estado do keyset e relógio. Em produção, o estado do módulo e `new Date()`. */
export interface ContextoDeVerificacao {
  estado?: EstadoDoKeyset;
  agora?: Date;
  /** Só testes: a chave legada de teste no lugar do literal do build (a privada real nunca está aqui). */
  legada?: string;
}

function verificarComKid(dados: unknown, signatureBase64: string | undefined, ctx?: ContextoDeVerificacao): boolean {
  if (!signatureBase64 || dados === null || typeof dados !== "object") return false;
  try {
    const kid = (dados as Record<string, unknown>).kid;
    const spki = escolherChavePublica(kid, ctx?.estado, ctx?.agora, ctx?.legada);
    if (!spki) return false;
    return verificarEd25519(spki, canonicalJsonDeep(dados), signatureBase64);
  } catch {
    return false;
  }
}

/** Licença: o `kid` vem DENTRO do payload assinado; canonicalização profunda (a mesma do CMSaaS). */
export function verifyLicenseSignature(
  payload: LicenseStatusPayload,
  signatureBase64: string,
  ctx?: ContextoDeVerificacao,
): boolean {
  return verificarComKid(payload, signatureBase64, ctx);
}

export type MotivoDeFalhaDaLicenca =
  | "sem_assinatura"
  | "payload_invalido"
  | "keyset_invalido"
  | "kid_ausente"
  | "kid_nao_listado"
  | "kid_fora_de_vigencia"
  | "assinatura_nao_confere";

export interface FalhaDaLicenca {
  motivo: MotivoDeFalhaDaLicenca;
  /** `kid` declarado no payload assinado (só o id; nunca chave nem payload). */
  kid_assinatura: string | null;
  /** `kid`s que a instalação aceitaria agora (só ids): do keyset, ou "legada" sem keyset. */
  kid_esperado: string;
}

/**
 * Diagnóstico de uma licença que NÃO verificou: o porquê, sem expor chave nem payload. Só deve ser
 * chamada depois de `verifyLicenseSignature` devolver false; replica a escolha da chave de
 * `verificarComKid` para separar as causas que o booleano esconde.
 */
export function diagnosticarFalhaDaLicenca(
  payload: unknown,
  signatureBase64: string | undefined,
  ctx?: ContextoDeVerificacao,
): FalhaDaLicenca {
  const estado = ctx?.estado ?? estadoDoKeyset;
  const agora = ctx?.agora ?? new Date();
  const kidBruto = payload !== null && typeof payload === "object" ? (payload as Record<string, unknown>).kid : undefined;
  const kid_assinatura = typeof kidBruto === "string" && kidBruto.length > 0 ? kidBruto : null;
  const vigentes = estado.tipo === "aplicado"
    ? estado.keyset.license_public_keys.filter((c) => chaveDoKeyset(estado.keyset, c.kid, agora) !== null).map((c) => c.kid)
    : [];
  const kid_esperado = estado.tipo === "nenhum" ? "legada" : estado.tipo === "invalido" ? "(keyset invalido)" : vigentes.join(",") || "(nenhum vigente)";
  const falha = (motivo: MotivoDeFalhaDaLicenca): FalhaDaLicenca => ({ motivo, kid_assinatura, kid_esperado });
  if (!signatureBase64) return falha("sem_assinatura");
  if (payload === null || typeof payload !== "object") return falha("payload_invalido");
  if (estado.tipo === "invalido") return falha("keyset_invalido");
  if (estado.tipo === "aplicado") {
    if (!kid_assinatura) return falha("kid_ausente");
    if (!estado.keyset.license_public_keys.some((c) => c.kid === kid_assinatura)) return falha("kid_nao_listado");
    if (!vigentes.includes(kid_assinatura)) return falha("kid_fora_de_vigencia");
  }
  return falha("assinatura_nao_confere");
}

/**
 * `verifyLicenseSignature` + um `warn` quando falha (uma linha: motivo e ids de kid). O valor
 * devolvido é o mesmo do booleano; sucesso não loga nada. Sem isso a falha era silenciosa e
 * `license_verified=false` não dizia por quê.
 */
export function verificarLicencaComLog(
  payload: LicenseStatusPayload,
  signatureBase64: string,
  log: { warn: (obj: Record<string, unknown>, msg: string) => void },
  ctx?: ContextoDeVerificacao,
): boolean {
  const ok = verifyLicenseSignature(payload, signatureBase64, ctx);
  if (!ok) {
    const f = diagnosticarFalhaDaLicenca(payload, signatureBase64, ctx);
    log.warn(
      { motivo: f.motivo, kid_esperado: f.kid_esperado, kid_assinatura: f.kid_assinatura },
      `licença: verificação falhou (${f.motivo}) — license_verified=false`,
    );
  }
  return ok;
}

// ---------------------------------------------------------------------------------------------
// Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 1 (ADR 0013 §2.2).
//
// `canonicalJson` acima serve para a LICENÇA e só para ela: `LicenseStatusPayload` é um objeto
// plano, e `JSON.stringify(payload, Object.keys(payload).sort())` funciona nesse caso porque não
// há objeto aninhado para o replacer array destruir.
//
// Para `{commands, latest_release}` a mesma receita é um defeito, e um defeito grave — CDC14-F2-001,
// medido em 23/08/2026: o segundo argumento de `JSON.stringify` é um REPLACER ARRAY, aplicado
// recursivamente, então todo objeto dentro de `commands` e o próprio `latest_release` viravam `{}`.
// O envelope assinado pela v1 é sempre a mesma string, seja qual for o comando:
//
//     {"commands":[{}],"latest_release":{}}
//
// O `code_ref` de um `apply_update` — que manda a instalação fazer checkout de uma referência git
// arbitrária — podia ser trocado sem invalidar a assinatura. O CMCRM, que nasce verificando nesta
// fase, **não implementa a v1**: implementar seria escrever código que parece verificar e não
// verifica, que é pior do que não verificar (a Fase 1 já registrou que `tsc` limpo não é prova).
// Exige `commands_signature_v2`, criada do lado do CMSaaS na mesma fase.
// ---------------------------------------------------------------------------------------------

function canonicalizeDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeDeep);
  if (value !== null && typeof value === "object") {
    const ordenado: Record<string, unknown> = {};
    for (const chave of Object.keys(value as Record<string, unknown>).sort()) {
      ordenado[chave] = canonicalizeDeep((value as Record<string, unknown>)[chave]);
    }
    return ordenado;
  }
  return value;
}

/** Precisa bater byte a byte com `canonicalJsonDeep` do CMSaaS (`server/utils/licenseSigning.ts`). */
export function canonicalJsonDeep(value: unknown): string {
  return JSON.stringify(canonicalizeDeep(value));
}

/**
 * IAcache (D17)/keyset (D18): a chave pública que verifica o `kid` do envelope offline — SÓ a
 * chave DIÁRIA listada no keyset, nunca a raiz (o keyset recusa listar uma raiz). Sem keyset
 * APLICADO (nenhum ou inválido), ninguém: o envelope offline nunca abre com a chave legada.
 */
export function chavePublicaDoKid(kid: string, estado: EstadoDoKeyset = estadoDoKeyset, agora: Date = new Date()): string | null {
  // M1 (SEGINFO): a chave LEGADA está replicada no treino e nos backups — não pode abrir o envelope
  // que carrega a chave do provedor. Sem keyset APLICADO (nenhum ou inválido) não há envelope: falha
  // fechado. Licença e comandos seguem pela legada na transição (`escolherChavePublica`).
  if (estado.tipo !== "aplicado") return null;
  return escolherChavePublica(kid, estado, agora);
}

function verifyEnvelope(envelope: unknown, signatureBase64: string | undefined, ctx?: ContextoDeVerificacao): boolean {
  return verificarComKid(envelope, signatureBase64, ctx);
}

/**
 * Falha FECHADA: sem `commands_signature_v2` válida, nenhum comando é registrado, executado ou
 * confirmado nesta rodada. Mas **não há reenvio**: no CMSaaS (`fleet-manager`,
 * `server/routes/heartbeat.ts`), o heartbeat busca só comandos com `status: "pending"` (~linha
 * 762) e marca `status: "delivered"` no instante do ENVIO, não da confirmação (~linha 906). Um
 * comando entregue numa rodada em que esta assinatura falha não é "pending" na próxima — ele some
 * para sempre, em silêncio: sem ack, sem reenvio, sem registro local. A recuperação depende de
 * intervenção manual, não do protocolo (ver docs/08-PENDENCIAS.md).
 *
 * ASSIMETRIA conhecida com `verifyMessagesSignature`, abaixo: lá a entrega também é única — e por
 * isso a mensagem é sempre persistida com o veredito junto, nunca descartada por falha de
 * assinatura. Comando tem a mesma propriedade de entrega única e faz o oposto: falha de
 * assinatura descarta em vez de persistir. Alinhar comando ao padrão já usado para mensagem
 * (persistir com veredito, nunca executar o não verificado) é decisão do dono, não deste código.
 */
export function verifyCommandsSignature(
  commands: HeartbeatCommand[],
  latestRelease: HeartbeatLatestRelease | null,
  signatureBase64: string | undefined,
  kid?: string,
  ctx?: ContextoDeVerificacao,
): boolean {
  // D18: o `kid` entra no envelope assinado (dentro do payload), só quando o CMSaaS o mandou.
  return verifyEnvelope(kid ? { commands, latest_release: latestRelease, kid } : { commands, latest_release: latestRelease }, signatureBase64, ctx);
}

/**
 * Mensagem é texto de origem remota exibido a todo usuário sob o nome da fornecedora — phishing
 * com credibilidade emprestada, e por isso passou a ser assinada nesta fase (item 4, S3).
 *
 * A consequência de falhar aqui é DIFERENTE da de um comando, e o desenho reflete isso: o CMSaaS
 * grava a entrega no instante em que coloca a mensagem no corpo da resposta, então **a entrega é
 * única** e recusar significa destruir o dado para sempre. Quem chama isto persiste a mensagem de
 * qualquer jeito e usa o resultado para decidir se ela pode ser MOSTRADA — verificada vira aviso
 * no shell; não verificada fica só no histórico da Subscrição, marcada, para o administrador.
 */
export function verifyMessagesSignature(
  messages: HeartbeatMessage[],
  signatureBase64: string | undefined,
  kid?: string,
  ctx?: ContextoDeVerificacao,
): boolean {
  return verifyEnvelope(kid ? { messages, kid } : { messages }, signatureBase64, ctx);
}

export interface CmsaasClientOptions {
  baseUrl: string;
  apiKey: string;
}

/** `X-Signature` real (`server/middleware/apiKeyAuth.ts requireHmacSignature`) — HMAC-SHA256 sobre os bytes EXATOS do corpo, usando a própria API key como segredo. */
export function signHeartbeatBody(apiKey: string, rawBody: string): string {
  return createHmac("sha256", apiKey).update(rawBody).digest("hex");
}

export interface HeartbeatRequest {
  /** B-F4-004 — intervalo do Schedule, em segundos, no TOPO do corpo (onde o CMSaaS lê). Mesmo valor de system_info.heartbeat_interval_s. */
  heartbeat_interval_s?: number;
  system_info?: {
    os_platform?: string;
    cpu_cores?: number;
    cpu_load_percent?: number;
    total_memory_mb?: number;
    memory_used_mb?: number;
    disk_total_mb?: number;
    disk_used_mb?: number;
    node_version?: string;
    app_version?: string;
    app_git_sha?: string;
    /** INT-018 — intervalo real (segundos) do Schedule que dispara este heartbeat; o CMSaaS aceita 60..86400 e descarta fora da faixa. */
    heartbeat_interval_s?: number;
  };
  /**
   * Fase 3 (ADR 0013 §2.1). O contrato do CMSaaS aceita estes três campos desde sempre
   * (`HeartbeatSchema` em `server/routes/heartbeat.ts`) e o CMCRM nunca mandou nenhum — é a razão
   * de a Análise de Logs e a de Vulnerabilidades dele exibirem zero para este produto enquanto
   * exibem 280 e 4.279 para o PreSales.
   *
   * Os tetos são do lado de lá e recusam o heartbeat INTEIRO quando estourados (Zod `.max()`, não
   * truncamento): 500 logs, 2000 findings. Quem monta o payload respeita os dois.
   */
  logs?: Record<string, unknown>[];
  vulnerabilities?: {
    report: Record<string, unknown>;
    critical_count: number;
    high_count: number;
    medium_count: number;
    low_count: number;
    findings: {
      package_name: string;
      severity: string;
      title?: string;
      url?: string;
      root_cause?: string;
      fix_available?: boolean;
      fix_is_breaking?: boolean;
    }[];
  };
  /**
   * Status dos serviços essenciais desta instalação. O CMSaaS aceita desde 31/08/2026 e mostra
   * num cartão no detalhe da instalação, ao lado de CPU, memória e disco.
   *
   * Lista aberta e não objeto com campo por serviço: o conjunto varia por produto — o CMSaaS tem
   * banco e cache, o PreSales soma storage, este aqui soma orquestração — e o lado de lá guarda
   * como JSONB justamente para não precisar migrar quando um produto gerido muda de arquitetura.
   *
   * `status` é fechado em quatro valores lá (Zod enum) e o heartbeat INTEIRO é recusado com outro
   * valor. `unknown` existe para "não consegui verificar", que não é o mesmo que "está fora".
   */
  services?: {
    key: string;
    label: string;
    status: "operational" | "degraded" | "down" | "unknown";
    latency_ms?: number;
    detail?: string;
  }[];
  config_snapshot?: Record<string, unknown>;
  /**
   * IAcache (D17): pública X25519 desta instalação (SPKI DER, base64), coberta pelo `X-Signature`.
   * O CMSaaS fixa a 1ª que vê; os envelopes `offline_config` só abrem com a privada correspondente.
   */
  iacache_public_key?: string;
  /** IAcache (D17): versão do `offline_config` APLICADO (0 = nenhuma) — o CMSaaS reemite quando é menor que a última emitida. */
  applied_offline_config_version?: number;
  /** D18: versão do keyset de licença APLICADO (0 = nenhum) — o CMSaaS reenvia o keyset quando é menor que a corrente. */
  applied_keyset_version?: number;
  /**
   * Fase 4 (ADR 0013 §2.6, D11 item 1) — o CATÁLOGO de tarefas de IA que este produto executa,
   * declarado por ele mesmo. Substitui a cópia de 6 entradas (duas com o nome errado) que o
   * CMSaaS mantinha escrita à mão. É a lista COMPLETA — o CMSaaS SUBSTITUI o catálogo dele por
   * esta, não acrescenta; uma tarefa que deixou de existir aqui precisa sumir de lá também.
   *
   * Diferente de `ai_task_config` (mais adiante): aquele é a ESCOLHA de UMA instalação (que
   * modelo usa em cada tarefa); isto é a AFIRMAÇÃO do PRODUTO sobre o que ele sabe executar.
   */
  ai_task_catalog?: Array<{
    key: string;
    label: string;
    capability: "vision" | "web_search" | "text" | "audio" | "embedding";
    requires_module?: string | null;
  }>;
  /**
   * U-INT-03-cmcrm (QA E2E 08/11/2026, INT-025) — contrato aditivo acordado entre as trilhas
   * CMCRM e CMSaaS para o heartbeat deixar de ser de mão única para licença: até aqui a
   * instalação só recebia ordem (`license`/`signature` na resposta) e nunca declarava o que
   * de fato tinha APLICADO. Campo OPCIONAL — uma instalação antiga que não manda isto continua
   * aceita (sem 400) do lado do CMSaaS; o CMSaaS guarda o último valor por instalação e a tela
   * confronta ORDENADO × APLICADO.
   *
   * `verified`/`status` espelham o que `deriveLicenseStatus`
   * (`apps/api/platform-operations.service.ts`) já deriva para a tela de Subscrição — mesma
   * fonte (D-LICENCA-FONTE, dono, 08/11/2026): nunca "active" se vencida ou não verificada.
   * `block_mode`/`modules`/`valid_until` são o que está EM VIGOR (do último heartbeat cuja
   * assinatura verificou), não o literal gravado cru.
   */
  applied_license?: {
    verified: boolean;
    status: "active" | "suspended" | "expired" | "unverified";
    block_mode: "read_only" | "full_lockout" | null;
    modules: string[];
    valid_until: string | null;
    /**
     * ISO 8601 da última verificação bem-sucedida (migration 0095,
     * `platform_installation_status.license_verified_at`) — `null` só quando esta instalação
     * nunca verificou a licença com sucesso. Não é `last_heartbeat_at`: aquela coluna avança em
     * toda tentativa, verificada ou não, e reportaria aqui uma verificação mais recente do que
     * a real.
     */
    verified_at: string | null;
  };
}

/** `POST /heartbeat` real (client-initiated, instalação → CMSaaS, ADR 0011 §5) — sem retry aqui (a Activity que chama isto já tem `proxyActivities` retry, doc 10 §3). */
export async function submitHeartbeat(opts: CmsaasClientOptions, body: HeartbeatRequest): Promise<{ status: number; data: HeartbeatResponse }> {
  const rawBody = JSON.stringify(body);
  const signature = signHeartbeatBody(opts.apiKey, rawBody);
  const response = await fetch(`${opts.baseUrl}/api/heartbeat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      "X-Signature": signature,
    },
    body: rawBody,
  });
  const data = (await response.json()) as HeartbeatResponse;
  return { status: response.status, data };
}

/**
 * `POST /heartbeat/commands/:id/ack` — rota que existe no CMSaaS desde a Fase 7 dele e **nunca
 * foi chamada** por esta instalação. É o que falta para um comando sair de `delivered` e chegar a
 * `completed`; sem isso o CMSaaS reentrega para sempre e a tela dele mostra um comando eternamente
 * pendente. Sem `X-Signature`: segue o mesmo raciocínio que o próprio CMSaaS documenta na rota
 * (só exigida em `/heartbeat`), mas DEIXOU de ser um GET-like sem corpo — contrato 2/2 da
 * idempotência (ordem do dono, 10/10/2026): o corpo leva `status` ("completed"/"failed") e
 * `reason` (o `outcome_detail`, truncado em 500), para o CMSaaS parar de reentregar E guardar
 * por que o comando terminou como terminou.
 */
export async function ackCommand(
  opts: CmsaasClientOptions,
  commandId: string,
  body: { status: "completed" | "failed"; reason?: string },
): Promise<{ status: number; ok: boolean; message?: string }> {
  try {
    const response = await fetch(`${opts.baseUrl}/api/heartbeat/commands/${encodeURIComponent(commandId)}/ack`, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string };
    return { status: response.status, ok: response.status === 200 && data.success === true, message: data.message };
  } catch (error) {
    // Mesma disciplina de `callAiProxyGenerateText`: falha de rede vira resultado estruturado, não
    // exceção crua. Um ack perdido não é perda de dado — o CMSaaS reenvia o comando, e o registro
    // local (`platform_commands`) já guardou o que aconteceu.
    return { status: 0, ok: false, message: `falha de rede ao confirmar o comando: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** `GET /heartbeat/license-status` — poll leve do CMSaaS (sem corpo, sem HMAC). Usado pela ação "Testar conexão" da Subscrição: prova a credencial e a rota sem pagar o custo de um heartbeat inteiro. */
export async function checkCmsaasConnection(opts: CmsaasClientOptions): Promise<{ status: number; ok: boolean; message?: string }> {
  try {
    const response = await fetch(`${opts.baseUrl}/api/heartbeat/license-status`, {
      method: "GET",
      headers: { Authorization: `Bearer ${opts.apiKey}` },
    });
    const data = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string };
    return { status: response.status, ok: response.status === 200 && data.success === true, message: data.message };
  } catch (error) {
    return { status: 0, ok: false, message: `falha de rede ao falar com o CMSaaS: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * `GET /heartbeat/releases/:id` — as notas completas da release que o CMSaaS está oferecendo a
 * esta instalação. Não vêm no heartbeat de propósito (o corpo dele é deliberadamente leve e roda
 * a cada 1800s); são buscadas quando a release oferecida MUDA, e guardadas com o resto do estado.
 *
 * Existe para a tela de Atualizações não pedir que o administrador aceite uma atualização às
 * cegas: "existe a versão v0.5.0" sem dizer o que ela muda é um botão, não uma decisão.
 *
 * Falha de rede não é erro fatal aqui — a tela mostra a versão nova sem as notas, e tenta de novo
 * no heartbeat seguinte. Perder as notas é perder contexto; derrubar o heartbeat por causa delas
 * seria perder a licença.
 */
export async function fetchReleaseNotes(
  opts: CmsaasClientOptions,
  releaseId: string,
): Promise<{ ok: boolean; notes?: string; version?: string; name?: string | null; message?: string }> {
  try {
    const response = await fetch(`${opts.baseUrl}/api/heartbeat/releases/${encodeURIComponent(releaseId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${opts.apiKey}` },
    });
    if (response.status !== 200) {
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      return { ok: false, message: data.message ?? `HTTP ${response.status}` };
    }
    const data = (await response.json()) as { release_notes_md?: string; version?: string; name?: string | null };
    return { ok: true, notes: data.release_notes_md, version: data.version, name: data.name ?? null };
  } catch (error) {
    return { ok: false, message: `falha de rede ao buscar as notas da release: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export interface AiProxyCallInput {
  task_type: string;
  prompt: string;
}

export interface AiProxyResult {
  success: true;
  text: string;
  input_tokens: number;
  output_tokens: number;
  billed_cost_usd: number;
}

export interface AiProxyProviderError {
  success: false;
  code: string;
  message: string;
}

/**
 * `POST /ai-proxy/generate-text` real — governança de custo/token centralizada no CMSaaS (ADR
 * 0011 §6, add-on `ia_kb`). Sem `X-Signature` (só exigida em `/heartbeat`, ADR 0011 §5).
 *
 * Achado real da Fase 14 (doc 10 §3, revisão de segurança): diferente de `submitHeartbeat`
 * (roda num Schedule de fundo, deixa a exceção propagar de propósito para o retry do
 * `proxyActivities` do Temporal cuidar), esta função é chamada via `client.execute` (não
 * `client.start`) a partir de uma ação SÍNCRONA e interativa — o admin clica "Testar chamada
 * de IA governada" e espera o resultado na hora (`BillingTemporalClientService`). Uma falha
 * de rede/TLS crua aqui (ex. o achado real desta fase: worker reiniciado sem
 * `NODE_EXTRA_CA_CERTS`, já corrigido na origem em `infra/temporal/package.json`) propagava
 * como exceção não tratada da Activity → Temporal reportava "Workflow execution failed", uma
 * mensagem genérica sem a causa real, exatamente o que a regra geral desta fase proíbe
 * (nunca deixar exceção de SDK/rede vazar sem tratamento). Try/catch aqui é defesa em
 * profundidade: mesmo com a causa raiz já corrigida, qualquer futura instabilidade de rede
 * até `saasmanager-01` agora vira um resultado estruturado (`success:false` com a mensagem
 * real), não mais um erro opaco.
 */
export async function callAiProxyGenerateText(
  opts: CmsaasClientOptions,
  input: AiProxyCallInput,
): Promise<{ status: number; data: AiProxyResult | AiProxyProviderError | { success: false; message: string } }> {
  let response: Response;
  try {
    response = await fetch(`${opts.baseUrl}/api/ai-proxy/generate-text`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify(input),
    });
  } catch (error) {
    return { status: 0, data: { success: false, message: `falha de rede ao chamar o CMSaaS: ${error instanceof Error ? error.message : String(error)}` } };
  }
  const data = (await response.json()) as AiProxyResult | AiProxyProviderError | { success: false; message: string };
  return { status: response.status, data };
}

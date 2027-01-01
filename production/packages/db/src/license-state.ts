/**
 * Estados da licença: ponto ÚNICO de decisão, lido pela API e pelo worker. A tabela que estas duas
 * funções cumprem é `LICENCA-ESTADOS.md` (casos E01…E48, um teste por linha).
 *
 * - `bloqueioEmVigor`: o que está gravado bloqueia? Vencer, perder contato, mexer no relógio ou
 *   girar a chave não soltam — só a licença aceita que o solte.
 * - `decidirLicenca`: a licença assinada que chegou entra?
 */
export type BlockMode = "read_only" | "full_lockout";
type Instante = Date | string | null;

/** Quanto a data de uma licença "de agora" pode diferir do relógio daqui. */
export const TOLERANCIA_DO_CMSAAS_MS = 15 * 60 * 1000;
/** Data mais à frente que isto não entra: recusaria como repetidas todas as corretas depois. */
export const FUTURO_MAXIMO_MS = 24 * 60 * 60 * 1000;

/** Diferença de relógio entre quem grava e quem lê que não conta como "data no futuro". */
const FOLGA_DO_RELOGIO_MS = 60 * 1000;

/**
 * Data gravada AQUI (chave da API ou último aceite) depois de agora: o relógio daqui estava
 * adiantado quando ela foi gravada, e ela não serve para ordenar nada.
 */
export function dataLocalNoFuturo(gravada: Instante, agora: Date): boolean {
  return gravada !== null && new Date(gravada).getTime() > agora.getTime() + FOLGA_DO_RELOGIO_MS;
}

export function bloqueioEmVigor(
  linha:
    { block_mode: string | null; block_awaiting_confirmation_since: Instante } | null | undefined,
): BlockMode | null {
  // Bloqueio herdado de base antiga, já vencido quando ela foi atualizada: espera a primeira licença.
  if (!linha || linha.block_awaiting_confirmation_since) return null;
  return linha.block_mode === "read_only" || linha.block_mode === "full_lockout"
    ? linha.block_mode
    : null;
}

const CAMPOS_DE_OUTRO_ENVELOPE = [
  "type",
  "commands",
  "latest_release",
  "messages",
  "ia_kb_billing",
  "release_notes",
];
const ehData = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));

/** A assinatura prova a origem, não o TIPO: um envelope de comandos ou faturamento não é licença. */
export function formatoDeLicenca(payload: unknown): boolean {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return false;
  const p = payload as Record<string, unknown>;
  if (CAMPOS_DE_OUTRO_ENVELOPE.some((campo) => campo in p)) return false;
  return (
    typeof p.installation_id === "string" &&
    p.installation_id.length > 0 &&
    typeof p.status === "string" &&
    "block_mode" in p &&
    (p.block_mode === null || p.block_mode === "read_only" || p.block_mode === "full_lockout") &&
    Array.isArray(p.modules) &&
    ehData(p.issued_at) &&
    ehData(p.valid_until)
  );
}

/**
 * Anti-replay. O CMSaaS assina um `issued_at` novo a cada pedido (medido no DEV em 31/12/2026):
 * igual ou menor que o gravado é resposta já vista. Nada gravado (ou ilegível): aceita.
 */
export function licencaEhReplay(emitidaAgora: string, gravada: Instante | undefined): boolean {
  if (gravada === null || gravada === undefined) return false;
  const gravadaMs = new Date(gravada).getTime();
  if (Number.isNaN(gravadaMs)) return false;
  const agoraMs = Date.parse(emitidaAgora);
  if (Number.isNaN(agoraMs)) return true;
  return agoraMs <= gravadaMs;
}

export type RecusaDaLicenca =
  | "repetida"
  /** Outra rodada aceitou uma mais nova enquanto esta estava no ar: não é falha. */
  | "atrasada"
  /** A chave foi gravada depois que o pedido saiu: a resposta é da chave anterior. */
  | "chave_trocada"
  | "outra_instalacao"
  | "data_no_futuro"
  | "data_gravada_no_futuro";

export interface EntradaDaDecisao {
  emitidaEm: string;
  instalacao: string;
  gravada: {
    installation_id: string | null;
    license_issued_at: Instante;
    license_verified_at: Instante;
  };
  /** Quando a chave da API foi gravada pela tela (null = nunca). */
  chaveGravadaEm: Instante;
  /** Marcado ANTES de ler a chave usada no pedido; o reenvio usa a mesma chave e o mesmo instante. */
  chaveLidaEm: Date;
  pedidoEnviadoEm: Date;
  agora: Date;
}

const ms = (v: Instante) => (v === null ? null : new Date(v).getTime());

export function decidirLicenca(e: EntradaDaDecisao): RecusaDaLicenca | null {
  const agora = e.agora.getTime();
  const enviado = e.pedidoEnviadoEm.getTime();
  const chave = ms(e.chaveGravadaEm);
  const verificada = dataLocalNoFuturo(e.gravada.license_verified_at, e.agora)
    ? null
    : ms(e.gravada.license_verified_at);
  // Sem aceite confiável vale a data da licença aceita, que é do relógio do CMSaaS.
  const aceite = verificada ?? ms(e.gravada.license_issued_at);
  if (
    chave !== null &&
    chave > e.chaveLidaEm.getTime() &&
    !dataLocalNoFuturo(e.chaveGravadaEm, e.agora)
  ) {
    return "chave_trocada";
  }
  // Chave gravada depois do último aceite: o administrador apontou para a licença dela.
  const chaveNova = chave !== null && (aceite === null || chave > aceite);
  if (!chaveNova && e.gravada.installation_id && e.gravada.installation_id !== e.instalacao) {
    return "outra_instalacao";
  }
  const emitida = Date.parse(e.emitidaEm);
  if (emitida > agora + FUTURO_MAXIMO_MS) return "data_no_futuro";
  if (!licencaEhReplay(e.emitidaEm, e.gravada.license_issued_at)) return null;
  const gravadaNoFuturo = (ms(e.gravada.license_issued_at) ?? 0) > agora + TOLERANCIA_DO_CMSAAS_MS;
  if (gravadaNoFuturo && chaveNova && Math.abs(emitida - agora) <= TOLERANCIA_DO_CMSAAS_MS) {
    return null;
  }
  const gravada = ms(e.gravada.license_issued_at) ?? 0;
  if (verificada !== null && verificada > enviado && emitida < gravada) return "atrasada";
  return gravadaNoFuturo ? "data_gravada_no_futuro" : "repetida";
}

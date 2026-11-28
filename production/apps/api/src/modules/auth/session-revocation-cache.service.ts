import { Inject, Injectable } from "@nestjs/common";
import { SessionTokenService } from "./session-token.service.js";

/**
 * CMCRM-040 (QA E2E 08/11/2026) — cache em memória, por processo, de revogação de sessão.
 *
 * `JwtAuthGuard` passou a checar `user_sessions.revoked_at` por `sid` em TODA requisição
 * autenticada da API. Consultar o Postgres a cada request é o preço dessa correção; este cache
 * é quem evita pagá-lo em toda requisição, sem reabrir a janela que a correção fecha:
 *
 *   - **revogado**: até o access token mais longo que essa sessão pode ter emitido expirar
 *     (`validade do access token` + `MARGEM_REVOGADO_MS`, contados desde a revogação). `revoked_at`
 *     nunca volta a ser nulo (não há "reativar sessão" neste produto), então até lá a resposta é
 *     definitiva; depois, o JWT cai sozinho por `exp` antes de chegar ao guard, e lembrar mais
 *     nada tem utilidade. Expulsa, a entrada volta a ser decidida pelo banco (`revoked_at`).
 *   - **válido**: por só alguns segundos (`TTL_VALIDO_MS`) — não dá pra confiar nisso por mais
 *     tempo, porque QUALQUER sessão pode ser revogada entre uma requisição e a próxima.
 *
 * AUD-CMCRM-001 (28/11/2026): o Map antes nunca esquecia nada — cada `sid` ficava até o processo
 * reiniciar. Agora:
 *   1. entrada vencida (válida: 5 s; revogada: validade do token + margem) sai na leitura E numa
 *      varredura feita na escrita (a cada `ESCRITAS_ENTRE_VARREDURAS` escritas ou
 *      `INTERVALO_VARREDURA_MS`), que recolhe também o `sid` que nunca mais é lido;
 *   2. acima de `TETO_ENTRADAS` a varredura expulsa as VÁLIDAS mais antigas primeiro e NUNCA uma
 *      revogada dentro do prazo — expulsá-la antes do `exp` do token, com o banco fora, faria o
 *      fail-open do guard aceitar uma sessão que hoje é recusada. Se só sobrarem revogadas
 *      dentro do prazo, o Map passa do teto (limite: revogações por validade do token).
 *
 * A metade que fecha de verdade a janela do TTL é `AuthService` chamando `marcarRevogado()` no
 * EXATO momento em que revoga (`logout`, rotação de refresh, troca de senha, desativação) — sem
 * isso, o mesmo `sid` que acabou de ser revogado continuaria "válido" no cache por até
 * `TTL_VALIDO_MS`, e um teste (ou um usuário) que revogasse e tentasse de novo em seguida veria
 * o token velho ainda funcionando. O TTL curto é a rede de segurança para quando a invalidação
 * ativa não aconteceu (processo reiniciado, cache nunca populado); a invalidação ativa é o que
 * torna a revogação IMEDIATA no caminho comum.
 */
const TTL_VALIDO_MS = 5_000;
/** Folga sobre a validade do access token (relógio entre emissão e revogação). */
const MARGEM_REVOGADO_MS = 60_000;
/**
 * ~10 mil `sid` ≈ 1 MB. As válidas vivem 5 s, então só um pico sustentado de >10 mil sessões
 * DISTINTAS por 5 s chega ao teto — e aí só as válidas mais antigas saem (a próxima requisição
 * delas só custa uma consulta).
 */
export const TETO_ENTRADAS = 10_000;
const ESCRITAS_ENTRE_VARREDURAS = 256;
const INTERVALO_VARREDURA_MS = 60_000;

interface Entrada {
  revogado: boolean;
  /** Instante (ms) a partir do qual a entrada não vale mais — válida e revogada. */
  ate: number;
}

@Injectable()
export class SessionRevocationCache {
  private readonly cache = new Map<string, Entrada>();
  private readonly prazoRevogadoMs: number;
  private escritasDesdeVarredura = 0;
  private ultimaVarredura = Date.now();

  constructor(
    @Inject(SessionTokenService) tokens: Pick<SessionTokenService, "validadeEmSegundos">,
  ) {
    this.prazoRevogadoMs = tokens.validadeEmSegundos * 1000 + MARGEM_REVOGADO_MS;
  }

  /** `undefined` = sem resposta confiável em cache; quem chama precisa consultar o banco. */
  estaRevogado(sid: string): boolean | undefined {
    const entrada = this.cache.get(sid);
    if (!entrada) return undefined;
    if (entrada.ate <= Date.now()) {
      this.cache.delete(sid);
      return undefined;
    }
    return entrada.revogado;
  }

  lembrarValido(sid: string): void {
    this.gravar(sid, { revogado: false, ate: Date.now() + TTL_VALIDO_MS });
  }

  marcarRevogado(sid: string): void {
    this.gravar(sid, { revogado: true, ate: Date.now() + this.prazoRevogadoMs });
  }

  /** Tamanho atual do Map (observabilidade e teste). */
  get tamanho(): number {
    return this.cache.size;
  }

  private gravar(sid: string, entrada: Entrada): void {
    // delete + set: reinserir move o `sid` para o fim, mantendo o Map em ordem de escrita
    // (a expulsão pelo teto depende de "primeiro = mais antigo").
    this.cache.delete(sid);
    this.cache.set(sid, entrada);
    this.escritasDesdeVarredura += 1;
    const agora = Date.now();
    if (
      this.escritasDesdeVarredura >= ESCRITAS_ENTRE_VARREDURAS ||
      agora - this.ultimaVarredura >= INTERVALO_VARREDURA_MS
    ) {
      this.varrer(agora);
    }
  }

  private varrer(agora: number): void {
    this.escritasDesdeVarredura = 0;
    this.ultimaVarredura = agora;
    for (const [sid, entrada] of this.cache) {
      if (entrada.ate <= agora) this.cache.delete(sid);
    }
    if (this.cache.size <= TETO_ENTRADAS) return;
    for (const [sid, entrada] of this.cache) {
      if (this.cache.size <= TETO_ENTRADAS) break;
      if (!entrada.revogado) this.cache.delete(sid);
    }
  }
}

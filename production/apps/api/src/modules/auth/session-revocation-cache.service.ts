import { Injectable } from "@nestjs/common";

/**
 * CMCRM-040 (QA E2E 08/11/2026) — cache em memória, por processo, de revogação de sessão.
 *
 * `JwtAuthGuard` passou a checar `user_sessions.revoked_at` por `sid` em TODA requisição
 * autenticada da API. Consultar o Postgres a cada request é o preço dessa correção; este cache
 * é quem evita pagá-lo em toda requisição, sem reabrir a janela que a correção fecha:
 *
 *   - **revogado**: para sempre. `revoked_at` nunca volta a ser nulo (não há "reativar sessão"
 *     neste produto) — uma vez revogado, o `sid` nunca mais precisa de outra consulta.
 *   - **válido**: por só alguns segundos (`TTL_VALIDO_MS`) — não dá pra confiar nisso por mais
 *     tempo, porque QUALQUER sessão pode ser revogada entre uma requisição e a próxima.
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

interface Entrada {
  revogado: boolean;
  /** Só importa quando `revogado` é `false`. */
  validoAte: number;
}

@Injectable()
export class SessionRevocationCache {
  private readonly cache = new Map<string, Entrada>();

  /** `undefined` = sem resposta confiável em cache; quem chama precisa consultar o banco. */
  estaRevogado(sid: string): boolean | undefined {
    const entrada = this.cache.get(sid);
    if (!entrada) return undefined;
    if (entrada.revogado) return true;
    return entrada.validoAte > Date.now() ? false : undefined;
  }

  lembrarValido(sid: string): void {
    this.cache.set(sid, { revogado: false, validoAte: Date.now() + TTL_VALIDO_MS });
  }

  marcarRevogado(sid: string): void {
    this.cache.set(sid, { revogado: true, validoAte: 0 });
  }
}

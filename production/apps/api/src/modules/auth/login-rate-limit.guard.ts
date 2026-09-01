import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/**
 * F4 do doc 17 — o teto de tentativas de login.
 *
 * Sem isto, `POST /auth/login` é um oráculo de senha sem custo: a rota é pública por natureza (não
 * pode ter guard de sessão) e responde em ~100ms, o que dá ~600 tentativas por minuto por
 * conexão. Reusa o motor único de rate-limit da casa (`RateLimitBucketStore`, doc 18 §2 Fase 1
 * item 2) em vez de uma quarta cópia da mesma lógica.
 *
 * **Dois baldes, e os dois precisam existir.** Por IP, contra a força bruta clássica de uma
 * origem; por e-mail, contra o "password spraying" — uma senha comum tentada em muitas contas, de
 * muitos IPs, que passa por qualquer limite por IP sem encostar nele. O balde por e-mail é
 * consumido mesmo quando o e-mail não existe, senão ele mesmo vira o verificador de cadastro que
 * o hash de comparação falsa do `AuthService` existe para impedir.
 *
 * Em memória, por processo — a mesma limitação já declarada nos outros três guards: réplica única
 * é exata, múltiplas réplicas dividem o teto por réplica. Migrar para armazenamento compartilhado
 * é pendência registrada da casa, não desta fase.
 */
const JANELA_MS = 60_000;
const MAX_POR_IP = 20;
const MAX_POR_EMAIL = 10;

@Injectable()
export class LoginRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest & { body?: unknown }>();

    this.store.consume(
      `login-ip:${request.ip}`,
      JANELA_MS,
      MAX_POR_IP,
      "muitas tentativas de entrada",
    );

    const corpo = request.body;
    const email =
      corpo && typeof corpo === "object" && "email" in corpo && typeof corpo.email === "string"
        ? corpo.email.trim().toLowerCase()
        : null;
    if (email) {
      this.store.consume(
        `login-email:${email}`,
        JANELA_MS,
        MAX_POR_EMAIL,
        "muitas tentativas de entrada para esta conta",
      );
    }

    return true;
  }
}

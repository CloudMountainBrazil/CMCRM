import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { verifySharedSecret } from "../integrations/shared/verify-shared-secret.js";

/**
 * Fase 1 do doc 20 — autenticação do canal worker→API.
 *
 * O worker do Temporal é um processo do próprio produto, no mesmo host, que já escreve direto
 * no banco de qualquer organização — ele não é um cliente externo, e tratá-lo como um exigiria
 * inventar uma sessão humana que não existe. O produto já tem o precedente exato para esta
 * situação: os webhooks de integração (`IntegrationsWebhookController`) entram sem JWT e são
 * verificados por segredo compartilhado comparado em TEMPO CONSTANTE (`verifySharedSecret`,
 * a mesma função reusada aqui em vez de reimplementada).
 *
 * Duas propriedades que este guard preserva do precedente, e nenhuma é opcional:
 *
 * 1. **Sem segredo configurado, tudo é rejeitado.** Nunca "se não há segredo, aceita" — é a
 *    mesma disciplina de `google/pubsub`, que rejeita toda notificação enquanto
 *    `GOOGLE_PUBSUB_PUSH_AUDIENCE` não estiver definido. Uma instalação que não ligou o canal
 *    não ganha um endpoint aberto de brinde.
 * 2. **Comparação em tempo constante**, e comprimento conferido antes — o `timingSafeEqual`
 *    do Node exige buffers do mesmo tamanho e lançaria, o que por si só já seria um oráculo de
 *    comprimento.
 *
 * O que este guard NÃO faz, de propósito: não escolhe organização. O `organizationId` vem no
 * corpo e é usado como `TenantContext` pelo serviço — mesma confiança que o worker já tem ao
 * escrever no banco, e a mesma que `IntegrationsWebhookController` deposita no
 * `connection.organization_id` que ele resolve sob `withScheduler`. O que impede um chamador
 * qualquer de escolher um tenant é o segredo, e é por isso que ele é a única coisa que este
 * guard confere.
 */
@Injectable()
export class WorkerSecretGuard implements CanActivate {
  private readonly logger = new Logger(WorkerSecretGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const expected = process.env.CMCRM_WORKER_API_SECRET;
    if (!expected) {
      this.logger.warn(
        "CMCRM_WORKER_API_SECRET ausente — chamada interna rejeitada (canal worker→API não configurado nesta instalação)",
      );
      throw new UnauthorizedException("canal interno não configurado");
    }
    const received = request.headers["x-cmcrm-worker-secret"];
    if (typeof received !== "string" || !verifySharedSecret(received, expected)) {
      this.logger.warn("chamada interna com segredo inválido — rejeitada");
      throw new UnauthorizedException("segredo interno inválido");
    }
    return true;
  }
}

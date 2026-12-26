import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Connection } from "@temporalio/client";
import { sql, type Kysely } from "kysely";
import { avisarTrocasParadas, withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/** Timeout curto pra sonda não travar esperando handshake que nunca chega. */
const PROBE_TIMEOUT_MS = 2_000;
/** De quanto em quanto tempo a API procura troca de texto de esquecimento parada. */
const VIGIA_INTERVALO_MS = 60_000;

export interface DependencyStatus {
  ok: boolean;
  detail: string;
}

export interface ReadinessResult {
  ok: boolean;
  service: string;
  timestamp: string;
  dependencies: {
    postgres: DependencyStatus;
    temporal: DependencyStatus;
  };
}

/**
 * Readiness real (bloqueador 6 da auditoria comercial do CMCRM) — diferente do liveness de
 * `HealthController.getHealth()`, que só confirma o processo de pé, este serviço TOCA as
 * duas dependências obrigatórias medidas no `package.json` desta API (kysely+pg,
 * `@temporalio/client`; **sem Redis, sem S3/MinIO** — nada a verificar aí). Na auditoria o
 * liveness respondia `ok:true` com toda rota de dado morrendo de ECONNREFUSED no banco; o
 * Prometheus não tinha como distinguir isso de produto no ar.
 *
 * Temporal entra como obrigatório porque sem ele nada periódico roda (heartbeat de licença,
 * expurgo de retenção/LGPD) e isso não aparece em erro de tela nenhum — só falha em silêncio
 * dias depois.
 *
 * SMTP fica de fora por decisão do contrato (bloqueador 6): não é o que trava a venda, e
 * medir SMTP de verdade custaria mais que um SELECT/handshake trivial.
 *
 * Atenção medida: o default aqui acompanha o padrão do resto da casa
 * (`billing-temporal-client.service.ts` e companhia), `TEMPORAL_ADDRESS ?? "127.0.0.1:7233"`.
 * A porta 7333 deste ambiente não é default de código — ela vem de `TEMPORAL_ADDRESS` em
 * `apps/api/.env`. Um default divergente aqui criaria o defeito espelhado numa instalação
 * de cliente: lá o Temporal fica no 7233 padrão e a sonda procuraria 7333, mentindo "down"
 * com o servidor de pé.
 */
@Injectable()
export class HealthReadinessService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(HealthReadinessService.name);
  private vigia: NodeJS.Timeout | undefined;
  private vigiando = false;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /**
   * A troca de texto do esquecimento roda no worker; quem avisa que ela parou é a API, para o
   * aviso nascer com o worker fora do ar e sem ninguém abrir o sino.
   */
  onApplicationBootstrap(): void {
    this.vigia = setInterval(() => void this.vigiarTrocasParadas(), VIGIA_INTERVALO_MS);
    this.vigia.unref();
  }

  onModuleDestroy(): void {
    if (this.vigia) clearInterval(this.vigia);
  }

  async vigiarTrocasParadas(): Promise<void> {
    if (this.vigiando) return;
    this.vigiando = true;
    try {
      // Entre organizações só se lê `organizations.id`; o resto é dentro de `withTenant()`.
      const orgs = await withScheduler(this.db, (trx) =>
        trx.selectFrom("organizations").select("id").execute(),
      );
      for (const { id } of orgs) {
        try {
          await withTenant(this.db, { organizationId: id }, (trx) => avisarTrocasParadas(trx, id));
        } catch (error) {
          this.logger.error(`vigia de trocas paradas: ${this.summarizeError(error)}`);
        }
      }
    } catch (error) {
      this.logger.error(`vigia de trocas paradas: ${this.summarizeError(error)}`);
    } finally {
      this.vigiando = false;
    }
  }

  async check(): Promise<ReadinessResult> {
    const [postgres, temporal] = await Promise.all([this.checkPostgres(), this.checkTemporal()]);
    return {
      ok: postgres.ok && temporal.ok,
      service: "cmcrm-api",
      timestamp: new Date().toISOString(),
      dependencies: { postgres, temporal },
    };
  }

  private async checkPostgres(): Promise<DependencyStatus> {
    try {
      await sql`select 1`.execute(this.db);
      return { ok: true, detail: "conectado" };
    } catch (error) {
      this.logger.warn(`Postgres indisponível: ${this.summarizeError(error)}`);
      return { ok: false, detail: `indisponível: ${this.summarizeError(error)}` };
    }
  }

  private async checkTemporal(): Promise<DependencyStatus> {
    const address = this.config.get<string>("TEMPORAL_ADDRESS") ?? "127.0.0.1:7233";
    let connection: Connection | undefined;
    try {
      connection = await this.withTimeout(Connection.connect({ address }), PROBE_TIMEOUT_MS);
      return { ok: true, detail: "conectado" };
    } catch (error) {
      this.logger.warn(`Temporal indisponível: ${this.summarizeError(error)}`);
      return { ok: false, detail: `indisponível: ${this.summarizeError(error)}` };
    } finally {
      await connection?.close().catch(() => undefined);
    }
  }

  private withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout após ${ms}ms`)), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  /**
   * Erro de driver entra resumido — nunca cru. A `.message` do `pg` e do `@temporalio/client`
   * costuma embutir host/porta/endereço (ex.: "connect ECONNREFUSED 127.0.0.1:1"), então o
   * corpo da resposta NUNCA repassa `error.message` — só o `code` conhecido, mapeado para um
   * rótulo genérico.
   */
  private summarizeError(error: unknown): string {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : undefined;
    const known: Record<string, string> = {
      ECONNREFUSED: "conexão recusada",
      ENOTFOUND: "host não resolvido",
      ETIMEDOUT: "tempo esgotado",
      ECONNRESET: "conexão interrompida",
      "28P01": "autenticação recusada",
      "3D000": "banco inexistente",
    };
    if (code && known[code]) return known[code];
    return "erro de conexão";
  }
}

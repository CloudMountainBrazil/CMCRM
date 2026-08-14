import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { decryptSecret, encryptSecret } from "../integrations/shared/token-crypto.js";
import { PROVIDER_VERIFICATION, type AiProviderKey } from "./provider-verification.js";
import { testProviderConnection } from "./provider-connection-test.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 1) — dona das **credenciais de IA por
 * provedor** (`ai_credentials`, migration 0040) e do **card de billing**.
 *
 * Decisões que este serviço materializa:
 * - **D01**: uma credencial por provedor, e a listagem **sempre devolve os 3**, configurados ou
 *   não. A tela nunca precisa saber quais existem para desenhar a lista.
 * - **D03**: chave write-only (o ciphertext nunca sai daqui), "testar conexão" real, só admin
 *   (`OrgAdminGuard` no controller) e toda operação em `audit_log` — esta última acontece no
 *   trigger `ai_credentials_audit` da migration 0040, com projeção que **remove o ciphertext**,
 *   em vez de num INSERT manual que alguém possa esquecer num caminho novo.
 * - **D02**: billing com faturado-plataforma e estimado-chave-própria lado a lado.
 */

const PROVIDERS: readonly AiProviderKey[] = ["openai", "anthropic", "gemini"];

/** Últimos 4 caracteres, gravados no cadastro — o único resquício que volta ao front (D03). */
function maskedHintOf(plaintext: string): string | null {
  const trimmed = plaintext.trim();
  return trimmed.length >= 4 ? trimmed.slice(-4) : null;
}

export interface AiCredentialDto {
  provider: AiProviderKey;
  configured: boolean;
  /** Últimos 4 caracteres, ou null (nunca cadastrada, ou linha migrada da chave BYO antiga). */
  maskedHint: string | null;
  configuredAt: string | null;
  configuredByName: string | null;
  lastTest: {
    at: string | null;
    ok: boolean | null;
    model: string | null;
    error: string | null;
  };
  /**
   * Verdade sobre o ADAPTADOR (afirmação do código, igual em toda instalação) — distinta do
   * `lastTest`, que é a verdade sobre esta credencial nesta organização. A tela mostra os dois
   * porque são dois fatos diferentes; fundi-los criaria o "segundo estado paralelo" que o §2
   * desta fase manda evitar.
   */
  adapterVerification: (typeof PROVIDER_VERIFICATION)[AiProviderKey];
}

@Injectable()
export class AiCredentialsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private assertProvider(provider: string): AiProviderKey {
    if (!(PROVIDERS as readonly string[]).includes(provider)) {
      throw new BadRequestException(
        `provedor inválido: ${provider} (esperado openai|anthropic|gemini)`,
      );
    }
    return provider as AiProviderKey;
  }

  /** Sempre 3 entradas, na ordem do catálogo — D01. */
  async list(tenantContext: TenantContext): Promise<AiCredentialDto[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const rows = await trx
        .selectFrom("ai_credentials")
        .leftJoin("users", "users.id", "ai_credentials.configured_by_user_id")
        .select([
          "ai_credentials.provider as provider",
          "ai_credentials.masked_hint as maskedHint",
          "ai_credentials.configured_at as configuredAt",
          "ai_credentials.last_test_at as lastTestAt",
          "ai_credentials.last_test_ok as lastTestOk",
          "ai_credentials.last_test_model as lastTestModel",
          "ai_credentials.last_test_error as lastTestError",
          "users.name as configuredByName",
        ])
        .execute();

      const byProvider = new Map(rows.map((row) => [row.provider, row]));

      return PROVIDERS.map((provider) => {
        const row = byProvider.get(provider);
        return {
          provider,
          configured: Boolean(row),
          maskedHint: row?.maskedHint ?? null,
          configuredAt: row?.configuredAt ? new Date(row.configuredAt).toISOString() : null,
          configuredByName: row?.configuredByName ?? null,
          lastTest: {
            at: row?.lastTestAt ? new Date(row.lastTestAt).toISOString() : null,
            ok: row?.lastTestOk ?? null,
            model: row?.lastTestModel ?? null,
            error: row?.lastTestError ?? null,
          },
          adapterVerification: PROVIDER_VERIFICATION[provider],
        } satisfies AiCredentialDto;
      });
    });
  }

  /**
   * Cadastra ou troca a chave de UM provedor, sem tocar nas outras — que é o ponto de D01: no
   * modelo antigo (`organizations.ai_byo_*`) salvar a chave da Anthropic apagava a da OpenAI.
   *
   * A chave nova entra como não testada (`last_test_*` zerados): manter o "aprovado" do teste
   * anterior depois de trocar a chave seria afirmar sobre uma credencial que nunca foi
   * exercitada.
   */
  async upsert(
    tenantContext: TenantContext,
    viewerEmail: string,
    providerInput: string,
    apiKey: string,
  ): Promise<AiCredentialDto[]> {
    const provider = this.assertProvider(providerInput);
    const trimmed = apiKey.trim();
    if (trimmed.length < 8) {
      throw new BadRequestException("chave de API muito curta para ser válida");
    }

    await withTenant(this.db, tenantContext, async (trx) => {
      const actor = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();

      await trx
        .insertInto("ai_credentials")
        .values({
          organization_id: tenantContext.organizationId,
          provider,
          api_key_ciphertext: encryptSecret(trimmed),
          masked_hint: maskedHintOf(trimmed),
          configured_at: new Date().toISOString(),
          configured_by_user_id: actor?.id ?? null,
          last_test_at: null,
          last_test_ok: null,
          last_test_model: null,
          last_test_error: null,
        })
        .onConflict((oc) =>
          oc.columns(["organization_id", "provider"]).doUpdateSet({
            api_key_ciphertext: encryptSecret(trimmed),
            masked_hint: maskedHintOf(trimmed),
            configured_at: new Date().toISOString(),
            configured_by_user_id: actor?.id ?? null,
            last_test_at: null,
            last_test_ok: null,
            last_test_model: null,
            last_test_error: null,
          }),
        )
        .execute();
    });

    return this.list(tenantContext);
  }

  async remove(tenantContext: TenantContext, providerInput: string): Promise<AiCredentialDto[]> {
    const provider = this.assertProvider(providerInput);
    await withTenant(this.db, tenantContext, async (trx) => {
      const deleted = await trx
        .deleteFrom("ai_credentials")
        .where("provider", "=", provider)
        .returning("id")
        .executeTakeFirst();
      if (!deleted) {
        throw new NotFoundException(`nenhuma credencial cadastrada para ${provider}`);
      }
    });
    return this.list(tenantContext);
  }

  /**
   * Teste de conexão REAL (D03). Decifra a chave, chama o provedor de verdade
   * (`provider-connection-test.ts` documenta as duas fases e o limite honesto do que isto
   * prova) e **grava o resultado** — inclusive quando reprova, que é justamente o caso em que
   * o administrador precisa do registro.
   */
  async test(
    tenantContext: TenantContext,
    providerInput: string,
  ): Promise<{
    ok: boolean;
    model: string | null;
    error: string | null;
    modelsVisible: number | null;
  }> {
    const provider = this.assertProvider(providerInput);

    const ciphertext = await withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("ai_credentials")
        .select(["api_key_ciphertext as ciphertext"])
        .where("provider", "=", provider)
        .executeTakeFirst();
      if (!row) throw new NotFoundException(`nenhuma credencial cadastrada para ${provider}`);
      return row.ciphertext;
    });

    let apiKey: string;
    try {
      apiKey = decryptSecret(ciphertext);
    } catch {
      // Chave cifrada com outra `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` (rotação de segredo sem
      // recadastro). É um erro acionável e precisa ficar gravado como tal.
      const message = "não foi possível decifrar a credencial armazenada — recadastre a chave";
      await this.recordResult(tenantContext, provider, false, null, message);
      return { ok: false, model: null, error: message, modelsVisible: null };
    }

    const result = await testProviderConnection(provider, apiKey);
    await this.recordResult(tenantContext, provider, result.ok, result.model, result.error);
    return result;
  }

  private async recordResult(
    tenantContext: TenantContext,
    provider: AiProviderKey,
    ok: boolean,
    model: string | null,
    error: string | null,
  ): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("ai_credentials")
        .set({
          last_test_at: new Date().toISOString(),
          last_test_ok: ok,
          last_test_model: model,
          last_test_error: error,
        })
        .where("provider", "=", provider)
        .execute();
    });
  }
}

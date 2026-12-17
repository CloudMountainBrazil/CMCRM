import { randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import {
  avaliarEstadoDoPar,
  lerEstadoDoPar,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CMPEX_INTEGRATION_KEY, validarConfiguracaoCmpex } from "../cmpex/cmpex-config.js";
import { encryptSecret } from "integrations-security";
import {
  INTEGRATION_CATALOG,
  findIntegration,
  type IntegrationDef,
  type IntegrationTab,
} from "./integration-catalog.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 2/3/4 — decisões D04, D10, D21).
 *
 * Serve o catálogo de integrações **com o estado real de cada uma**, resolvido na estratégia de
 * armazenamento que a entrada declara (`integration-catalog.ts` documenta as três e por que
 * existem). A tela recebe uma lista uniforme e não precisa saber que por baixo há três formas
 * diferentes de guardar configuração.
 *
 * Também é a fonte dos **gates de navegação**: `unlocks` de cada entrada configurada vira a
 * lista de recursos destravados, que `GET /integrations/catalog` devolve e o frontend usa para
 * decidir se "Mensagens" e "Produtos/Propostas" aparecem no menu e se a rota deixa entrar.
 */

export interface IntegrationStatusDto {
  key: string;
  name: string;
  tab: IntegrationTab;
  description: string;
  storage: IntegrationDef["storage"];
  /** Configurada de verdade (tem o dado mínimo para funcionar), não só "linha existe". */
  configured: boolean;
  /** Ligada pelo admin. Para `connection_table`/`organization_columns` espelha `configured`. */
  enabled: boolean;
  /** Valores NÃO sensíveis já preenchidos, para a tela reexibir o formulário. */
  values: Record<string, unknown>;
  fields: IntegrationDef["fields"];
  unlocks: IntegrationDef["unlocks"];
  unavailableReason: IntegrationDef["unavailableReason"];
  configuredAt: string | null;
  /**
   * U-CRMB-25 (QA F2, 08/11/2026, CMCRM-035): o par TÉCNICO com o CMSaaS/PreSales (mesma conta
   * de `PresalesService.status()`, via `avaliarEstadoDoPar()`), null para toda entrada que não
   * seja `presales`. NÃO é o mesmo conceito que `configured`/`enabled` desta entrada: aqueles
   * são o interruptor COMERCIAL que libera o menu de Propostas (`integration_settings.enabled`,
   * decisão do Administrador da Organização), e continuam podendo valer coisas diferentes do
   * par técnico — a aba dedicada do PreSales mostrava um ("Integrado"/"Não integrado") e esta
   * aba mostrava só o outro ("Configurada"/"Não configurada"), e pareciam discordar. Este campo
   * deixa a MESMA leitura do par técnico visível nas duas telas, lado a lado com o interruptor
   * comercial, em vez de uma delas ficar muda sobre ele.
   */
  technicalPair: { integrated: boolean; motivo: string | null; verifiedAt: string | null } | null;
}

export interface IntegrationCatalogDto {
  integrations: IntegrationStatusDto[];
  /** Recursos destravados — a base dos gates de menu e de rota. */
  unlocked: { messages: boolean; proposals: boolean };
}

@Injectable()
export class IntegrationCatalogService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async getCatalog(tenantContext: TenantContext): Promise<IntegrationCatalogDto> {
    // Singleton, sem RLS de tenant (mesmo par para toda a instalação) -- lido fora da
    // transação com `withTenant`, mesmo padrão que `AiUsageService.getUsage` já usa para a
    // credencial do CMSaaS (também singleton).
    const estadoDoPar = await lerEstadoDoPar(this.db);
    const avaliacaoDoPar = avaliarEstadoDoPar(estadoDoPar);

    return withTenant(this.db, tenantContext, async (trx) => {
      const genericRows = await trx
        .selectFrom("integration_settings")
        .select([
          "integration_key as integrationKey",
          "enabled",
          "config",
          "configured_at as configuredAt",
        ])
        .execute();
      const genericByKey = new Map(genericRows.map((row) => [row.integrationKey, row]));

      // As integrações com tabela dedicada já têm serviço próprio; aqui só precisamos saber se
      // existe conexão, para o catálogo mostrar "conectado" sem duplicar a lógica de cada uma.
      const oauthProviders = await trx
        .selectFrom("integration_connections")
        .select(["provider"])
        .execute();
      /**
       * `integration_calendar_connections` é **só do Google** (doc 12 Fase 11.1: OAuth escopado a
       * `calendar.events`, com granularidade por usuário que `integration_connections` não tem).
       * O calendário da Microsoft não tem tabela própria — ele reusa a conexão Graph que também
       * serve o e-mail, porque na Microsoft é o MESMO consentimento. Por isso o estado de
       * `microsoft_calendar` deriva de `integration_connections` provider `microsoft`, e não desta
       * tabela. Modelar os dois iguais aqui daria um "conectado" falso para um deles.
       */
      const googleCalendar = await trx
        .selectFrom("integration_calendar_connections")
        .select(["id"])
        .where("status", "=", "conectado")
        .executeTakeFirst();
      const customEmail = await trx
        .selectFrom("integration_custom_email_connections")
        .select(["id"])
        .executeTakeFirst();

      const connectedOauth = new Set(oauthProviders.map((row) => row.provider));

      const integrations = INTEGRATION_CATALOG.map((entry) => {
        let configured = false;
        let enabled = false;
        let values: Record<string, unknown> = {};
        let configuredAt: string | null = null;

        switch (entry.storage) {
          case "organization_columns": {
            // Nenhuma entrada ativa do catálogo usa esta estratégia hoje (a integração
            // WhatsApp Cloud API, que a motivou, foi descontinuada e removida do catálogo —
            // ver `integration-catalog.ts`). Mantido como estratégia válida: uma futura
            // integração com o mesmo formato (webhook que precisa resolver o tenant antes de
            // existir contexto de organização) implementa a leitura das colunas aqui.
            break;
          }
          case "generic": {
            const row = genericByKey.get(entry.key);
            // Para o gate do Pre-Sales, o campo declarado é vazio — o que conta é o admin ter
            // ligado (`enabled`), não ter preenchido campo nenhum.
            configured = Boolean(row?.configuredAt) || Boolean(row?.enabled);
            enabled = Boolean(row?.enabled);
            values = (row?.config ?? {}) as Record<string, unknown>;
            configuredAt = row?.configuredAt ? new Date(row.configuredAt).toISOString() : null;
            // Fase 7 do doc 14 — `webhookToken` é gerado pelo servidor (ver `configureGeneric`
            // abaixo), nunca digitado pelo admin. A URL COMPLETA que o admin cola no painel do
            // Read.ai só existe quando `API_PUBLIC_URL` está configurado neste ambiente (mesma
            // disciplina de `GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL`/`MS_GRAPH_NOTIFICATION_PUBLIC_URL`
            // — sem túnel HTTPS público, não fabricamos uma URL de `localhost` que o Read.ai
            // nunca conseguiria alcançar; devolvemos `null` e o motivo real).
            if (entry.key === "read_ai" && typeof values.webhookToken === "string") {
              const publicUrl = process.env.API_PUBLIC_URL;
              values = {
                ...values,
                webhookUrl: publicUrl
                  ? `${publicUrl.replace(/\/$/, "")}/integrations/webhooks/read-ai/${values.webhookToken}`
                  : null,
                webhookUrlUnavailableReason: publicUrl
                  ? null
                  : "API_PUBLIC_URL ausente neste ambiente — necessário para montar a URL pública que o Read.ai vai chamar.",
              };
            }
            break;
          }
          case "connection_table": {
            if (entry.key === "google_email") configured = connectedOauth.has("google");
            else if (entry.key === "microsoft_email") configured = connectedOauth.has("microsoft");
            else if (entry.key === "custom_email") configured = Boolean(customEmail);
            else if (entry.key === "google_calendar") configured = Boolean(googleCalendar);
            // Ver a nota acima: o calendário da Microsoft reusa a conexão Graph do e-mail.
            else if (entry.key === "microsoft_calendar")
              configured = connectedOauth.has("microsoft");
            enabled = configured;
            break;
          }
        }

        return {
          key: entry.key,
          name: entry.name,
          tab: entry.tab,
          description: entry.description,
          storage: entry.storage,
          configured,
          enabled,
          values,
          fields: entry.fields,
          unlocks: entry.unlocks,
          unavailableReason: entry.unavailableReason,
          configuredAt,
          technicalPair:
            entry.key === "presales"
              ? {
                  integrated: avaliacaoDoPar.integrado,
                  motivo: avaliacaoDoPar.motivo,
                  verifiedAt: estadoDoPar.verifiedAt,
                }
              : null,
        } satisfies IntegrationStatusDto;
      });

      // CRM-F3N (ordem do dono, 07/12/2026: "só não mostrar"): a Econodata continua no catálogo do
      // código, mas nenhuma tela a cita enquanto a organização não a configurou.
      const visiveis = integrations.filter((e) => e.key !== "econodata" || e.configured);

      const unlockedBy = (feature: NonNullable<IntegrationDef["unlocks"]>) =>
        integrations.some((entry) => entry.unlocks === feature && entry.enabled);

      // A integração WhatsApp Cloud API (única com `unlocks: "messages"`) foi descontinuada e
      // removida do catálogo — `unlockedBy("messages")` sempre daria `false` agora. Mensagens
      // (mensageria PreSales, Comercial↔Oportunidade) depende do mesmo gate comercial que
      // Propostas: os dois espelham `unlockedBy("proposals")` deliberadamente, sem inventar um
      // `unlocks` novo no catálogo para isso.
      const proposalsUnlocked = unlockedBy("proposals");

      return {
        integrations: visiveis,
        unlocked: {
          messages: proposalsUnlocked,
          proposals: proposalsUnlocked,
        },
      };
    });
  }

  /**
   * Configura uma integração de armazenamento **genérico** (`integration_settings`).
   *
   * As de tabela dedicada (OAuth, IMAP) continuam com seus próprios fluxos — tentar configurá-las
   * por aqui seria criar um segundo caminho para o mesmo dado. Uma futura integração de coluna de
   * organização (`organization_columns`) também não passaria por aqui: o dono seria um service
   * específico, como `OrganizationsService.updateWhatsappConfig` era para o WhatsApp (removido).
   *
   * Campos marcados como `secret` no catálogo **nunca** entram em `config`: vão para
   * `secret_ciphertext`, cifrado com a mesma chave AES-256-GCM de `integrations`/`ai_credentials`.
   * É o serviço que separa os dois, não a tela — uma tela que se confundisse gravaria segredo em
   * claro no jsonb que a própria tela relê.
   */
  async configureGeneric(
    tenantContext: TenantContext,
    viewerEmail: string,
    key: string,
    enabled: boolean,
    values: Record<string, unknown>,
  ): Promise<IntegrationCatalogDto> {
    const entry = findIntegration(key);
    if (!entry) throw new BadRequestException(`integração desconhecida: ${key}`);
    if (entry.storage !== "generic") {
      throw new BadRequestException(
        `a integração "${entry.name}" não usa armazenamento genérico — configure-a pelo fluxo ` +
          `próprio dela (${entry.storage === "organization_columns" ? "formulário da organização" : "conexão OAuth/IMAP"})`,
      );
    }

    const declared = entry.fields ?? [];
    const secretKeys = new Set(declared.filter((f) => f.secret).map((f) => f.key));
    const declaredKeys = new Set(declared.map((f) => f.key));

    /**
     * **Achado da revisão de segurança desta fase.** A versão anterior tinha um `else` catch-all:
     * qualquer chave NÃO declarada no catálogo caía em `config`, que é jsonb em claro, volta em
     * `GET /integrations/catalog` para **qualquer membro autenticado** e é copiada para
     * `audit_log.changes` — um ledger imutável, de onde não se remove depois. Como a única
     * integração `generic` hoje (`presales`) declara `fields: []`, 100% do que o cliente mandasse
     * seria gravado em claro. A defesa "campo `secret` nunca entra em `config`" só protegia os
     * campos que o catálogo conhecia.
     *
     * Agora chave não declarada é recusada com 400. O `ValidationPipe` global
     * (`forbidNonWhitelisted`) não alcança o interior de um `Record<string, unknown>`, então esta é
     * a única barreira possível.
     */
    const unknownKeys = Object.keys(values).filter((key) => !declaredKeys.has(key));
    if (unknownKeys.length > 0) {
      throw new BadRequestException(
        `campo(s) não declarado(s) para a integração "${entry.name}": ${unknownKeys.join(", ")}` +
          (declaredKeys.size === 0
            ? " — esta integração não aceita nenhum campo de configuração"
            : ` (aceitos: ${[...declaredKeys].join(", ")})`),
      );
    }

    // CMPEX F7: endereço (https/FQDN) e a trava L8 da opção "ganha exige proposta aceita".
    if (key === CMPEX_INTEGRATION_KEY) await validarConfiguracaoCmpex(this.db, values);

    const publicConfig: Record<string, unknown> = {};
    const secrets: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(values)) {
      if (secretKeys.has(field)) secrets[field] = value;
      else publicConfig[field] = value;
    }

    for (const field of entry.fields ?? []) {
      if (!field.required) continue;
      const provided = values[field.key];
      if (provided === undefined || provided === null || String(provided).trim() === "") {
        throw new BadRequestException(`campo obrigatório ausente: ${field.label}`);
      }
    }

    await withTenant(this.db, tenantContext, async (trx) => {
      const actor = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();

      const secretCiphertext =
        Object.keys(secrets).length > 0 ? encryptSecret(JSON.stringify(secrets)) : null;

      /**
       * Fase 7 do doc 14 — `webhookToken` do Read.ai é o único campo "gerado pelo sistema,
       * somente leitura" deste catálogo hoje. Não é um campo declarado (`declaredKeys` acima
       * não o conhece, então o admin não pode mandá-lo pelo corpo do PUT) — é injetado aqui,
       * DEPOIS da validação de campos desconhecidos, preservando o valor já existente (uma
       * troca de `dualAnalysisWindow` não pode invalidar a URL que já está cadastrada no painel
       * do Read.ai) e gerando um novo só na primeira configuração real.
       */
      if (key === "read_ai") {
        const existing = await trx
          .selectFrom("integration_settings")
          .select(["config"])
          .where("organization_id", "=", tenantContext.organizationId)
          .where("integration_key", "=", key)
          .executeTakeFirst();
        const existingToken =
          existing?.config && typeof existing.config === "object"
            ? (existing.config as Record<string, unknown>).webhookToken
            : undefined;
        publicConfig.webhookToken =
          typeof existingToken === "string" && existingToken.length > 0
            ? existingToken
            : randomBytes(24).toString("base64url");
      }

      await trx
        .insertInto("integration_settings")
        .values({
          organization_id: tenantContext.organizationId,
          integration_key: key,
          enabled,
          config: JSON.stringify(publicConfig),
          secret_ciphertext: secretCiphertext,
          configured_at: new Date().toISOString(),
          configured_by_user_id: actor?.id ?? null,
        })
        .onConflict((oc) =>
          oc.columns(["organization_id", "integration_key"]).doUpdateSet({
            enabled,
            config: JSON.stringify(publicConfig),
            // Segredo ausente no corpo NÃO apaga o que está gravado — trocar só o `enabled` não
            // pode exigir redigitar a credencial.
            ...(secretCiphertext ? { secret_ciphertext: secretCiphertext } : {}),
            configured_at: new Date().toISOString(),
            configured_by_user_id: actor?.id ?? null,
          }),
        )
        .execute();
    });

    return this.getCatalog(tenantContext);
  }
}

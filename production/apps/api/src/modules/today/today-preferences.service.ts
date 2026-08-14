import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { DigestChannel } from "./dto/save-digest-preferences.dto.js";

/**
 * Blocos do Meu Dia que o usuário pode ligar/desligar (D17: "layout fixo com blocos que o
 * usuário liga/desliga, preferência salva").
 *
 * ⚠ **Layout fixo, de propósito.** O dono do produto decidiu blocos com posição fixa e
 * visibilidade opcional — não um dashboard arrastável. A ordem abaixo É a ordem da tela; a
 * preferência guarda apenas quais estão visíveis.
 *
 * ⚠ `pendencias` não é desligável: é a razão de a tela existir (aprovação vencendo, tarefa
 * atrasada, SLA estourado). Um usuário que a desligasse deixaria de ver o que só aparece ali —
 * e descobriria o problema pelo cliente.
 */
export const MY_DAY_BLOCKS = [
  "pendencias",
  "painel_comercial",
  "briefing",
  "foco",
  "metas_pessoais",
  "agenda",
  "equipe",
] as const;

export type MyDayBlock = (typeof MY_DAY_BLOCKS)[number];

const ALWAYS_ON: MyDayBlock[] = ["pendencias"];

export const MY_DAY_BLOCK_LABELS: Record<MyDayBlock, string> = {
  pendencias: "Central de pendências",
  painel_comercial: "Painel comercial",
  briefing: "Briefing do dia",
  foco: "Foco e contas em risco",
  metas_pessoais: "Minhas metas",
  agenda: "Agenda e tarefas",
  equipe: "Equipe (gestor)",
};

export interface MyDayPreferences {
  hiddenBlocks: MyDayBlock[];
}

const SCOPE = "meu_dia";

/**
 * Dona de `user_ui_preferences` (migration 0054).
 *
 * ⚠ **Preferência é dado do PRÓPRIO usuário.** Toda leitura e escrita filtra por `user_id` do
 * viewer autenticado — a RLS garante o recorte por organização, mas não por pessoa, e sem este
 * filtro um usuário poderia ler (ou sobrescrever) a tela de outro dentro do mesmo tenant.
 */
@Injectable()
export class TodayPreferencesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async get(tenantContext: TenantContext, userId: string): Promise<MyDayPreferences> {
    const row = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("user_ui_preferences")
        .select(["value"])
        .where("user_id", "=", userId)
        .where("scope", "=", SCOPE)
        .executeTakeFirst(),
    );
    if (!row) return { hiddenBlocks: [] };
    const value = row.value as { hiddenBlocks?: unknown };
    const hidden = Array.isArray(value.hiddenBlocks) ? value.hiddenBlocks : [];
    return {
      hiddenBlocks: hidden.filter((block): block is MyDayBlock =>
        MY_DAY_BLOCKS.includes(block as MyDayBlock),
      ),
    };
  }

  async save(
    tenantContext: TenantContext,
    userId: string,
    hiddenBlocks: string[],
  ): Promise<MyDayPreferences> {
    const invalid = hiddenBlocks.filter((block) => !MY_DAY_BLOCKS.includes(block as MyDayBlock));
    if (invalid.length > 0) {
      throw new BadRequestException(`bloco desconhecido: ${invalid.join(", ")}`);
    }
    const blocked = hiddenBlocks.filter((block) => ALWAYS_ON.includes(block as MyDayBlock));
    if (blocked.length > 0) {
      throw new BadRequestException(
        `estes blocos não podem ser desligados: ${blocked.join(", ")} — é o que a tela existe para mostrar`,
      );
    }
    const value = JSON.stringify({ hiddenBlocks });
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("user_ui_preferences")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: userId,
          scope: SCOPE,
          value,
        })
        .onConflict((oc) =>
          oc.columns(["organization_id", "user_id", "scope"]).doUpdateSet({ value }),
        )
        .execute();
    });
    return { hiddenBlocks: hiddenBlocks as MyDayBlock[] };
  }

  // === Fase 7 do doc 14 — digest proativo (tabela dedicada `today_digest_preferences`, =====
  // === migration 0062, ver comentário lá sobre por que não é mais um `scope` deste mesmo ====
  // === blob de `user_ui_preferences`) ========================================================

  /**
   * "A organização tem canal configurado?" — usado pela UI para o aviso inline de "degradar
   * com elegância" (mesmo texto que o sweep do worker usaria para pular um usuário) ANTES de
   * o usuário ligar o digest, e pelo `save()` abaixo para recusar ligar um canal que não vai
   * funcionar. E-mail: existe conexão COMPARTILHADA da organização (`user_id is null`) com
   * `status = 'conectado'` (mesma que `CustomEmailIntegrationService.resolveSendableConnection`
   * usaria como fallback quando não há conexão pessoal — o digest é sempre enviado pelo
   * remetente da ORGANIZAÇÃO, nunca por uma conexão pessoal de um usuário diferente do
   * destinatário). WhatsApp: `META_ACCESS_TOKEN`/`META_PHONE_NUMBER_ID` — configuração de
   * DEPLOYMENT (env var), não por organização (mesmo mecanismo já usado por
   * `communications.service.ts` para responder threads reais).
   */
  async getChannelAvailability(
    tenantContext: TenantContext,
  ): Promise<Record<DigestChannel, boolean>> {
    const emailConnection = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("integration_custom_email_connections")
        .select(["id"])
        .where("user_id", "is", null)
        .where("status", "=", "conectado")
        .executeTakeFirst(),
    );
    const whatsappConfigured = Boolean(
      process.env.META_ACCESS_TOKEN && process.env.META_PHONE_NUMBER_ID,
    );
    return { email: Boolean(emailConnection), whatsapp: whatsappConfigured };
  }

  async getDigestPreferences(
    tenantContext: TenantContext,
    userId: string,
  ): Promise<{ digestEnabled: boolean; digestChannel: DigestChannel | null }> {
    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("today_digest_preferences")
        .select(["digest_enabled as digestEnabled", "digest_channel as digestChannel"])
        .where("user_id", "=", userId)
        .executeTakeFirst(),
    );
    if (!row) return { digestEnabled: false, digestChannel: null };
    return {
      digestEnabled: row.digestEnabled,
      digestChannel: (row.digestChannel as DigestChannel | null) ?? null,
    };
  }

  /**
   * Recusa ligar o digest sem canal escolhido, e recusa escolher um canal que a organização
   * não tem configurado — a mesma mensagem que o worker gravaria como "pulado" no sweep, só
   * que aqui o usuário recebe na hora, antes de esperar até o dia seguinte para descobrir.
   */
  async saveDigestPreferences(
    tenantContext: TenantContext,
    userId: string,
    digestEnabled: boolean,
    digestChannel: DigestChannel | null | undefined,
  ): Promise<{ digestEnabled: boolean; digestChannel: DigestChannel | null }> {
    if (digestEnabled) {
      if (!digestChannel) {
        throw new BadRequestException(
          "escolha um canal (e-mail ou WhatsApp) para ligar o digest proativo",
        );
      }
      const availability = await this.getChannelAvailability(tenantContext);
      if (!availability[digestChannel]) {
        throw new BadRequestException(
          digestChannel === "email"
            ? "nenhuma conexão de e-mail configurada para a organização — configure em Administração > Integrações antes de ligar o digest por e-mail"
            : "WhatsApp não está configurado neste ambiente — fale com o time responsável antes de ligar o digest por WhatsApp",
        );
      }
    }
    const channel = digestEnabled ? (digestChannel ?? null) : null;
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("today_digest_preferences")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: userId,
          digest_enabled: digestEnabled,
          digest_channel: channel,
        })
        .onConflict((oc) =>
          oc
            .columns(["organization_id", "user_id"])
            .doUpdateSet({ digest_enabled: digestEnabled, digest_channel: channel }),
        )
        .execute();
    });
    return { digestEnabled, digestChannel: channel };
  }
}

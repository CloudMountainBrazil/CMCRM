import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from "class-validator";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A3, A4, A6, A7) — as configurações
 * operacionais que **só existiam no código ou em variável de ambiente**.
 *
 * Cada campo aqui corresponde a um achado nominal:
 * - `slaAlertThresholdDays`/`slaReassignThresholdDays` (A3): eram
 *   `SLA_ALERT_THRESHOLD_DAYS`/`SLA_REASSIGN_THRESHOLD_DAYS` do processo, aplicadas com o MESMO
 *   número a todas as organizações da instalação.
 * - `businessHours`/`businessDaysOnly` (A4): o SLA contava dias corridos, então fim de semana e
 *   feriado pesavam como dia de trabalho.
 * - `uploadMaxBytes` (A6): `10 * 1024 * 1024` cravado em `main.ts`.
 * - `timezone`/`currency`/`locale` (A7): `timezone` e `currency` existiam como coluna desde a
 *   migration 0003 e **nunca tiveram tela nem endpoint**; `locale` não existia.
 *
 * Todos opcionais: a tela salva o que o administrador mexeu, e omitir um campo preserva o que
 * está gravado (distinto de mandar o valor atual de volta, que geraria escrita e linha de
 * auditoria desnecessárias).
 */

/** ISO 4217. Lista curta e explícita — moeda é dado com efeito financeiro, não texto livre. */
const CURRENCIES = ["BRL", "USD", "EUR", "GBP", "ARS", "CLP", "MXN", "PYG", "UYU"] as const;

/** Idiomas que o produto de fato tem string para. Ver nota no serviço. */
const LOCALES = ["pt-BR", "en-US", "es-ES"] as const;

export class UpdateOperationalSettingsDto {
  // --- A3: SLA por organização ---------------------------------------------------------------
  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  slaAlertThresholdDays?: number;

  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  slaReassignThresholdDays?: number;

  // --- A4: horário comercial -----------------------------------------------------------------
  /**
   * Mapa por dia da semana ISO em string (`"1"` = segunda … `"7"` = domingo); dia ausente = não é
   * dia útil. A forma de cada valor (`{start,end}` em `HH:MM`) é validada no serviço, que também
   * recusa `end <= start` — `class-validator` não alcança dentro do jsonb.
   */
  @IsObject()
  @IsOptional()
  businessHours?: Record<string, { start: string; end: string }>;

  /** Nasce `false`; ligar muda o vencimento de todo SLA em curso, então é escolha explícita. */
  @IsBoolean()
  @IsOptional()
  businessDaysOnly?: boolean;

  // --- A6: limite de upload ------------------------------------------------------------------
  /**
   * Limite de NEGÓCIO em bytes. O serviço recusa acima de
   * `platform_settings.upload_max_bytes_ceiling` — o teto de borda do `@fastify/multipart`, que é
   * um valor por processo e não pode variar por request antes de o tenant ser conhecido.
   */
  @IsInt()
  @Min(1024)
  @IsOptional()
  uploadMaxBytes?: number;

  // --- A7: moeda, fuso e idioma --------------------------------------------------------------
  /** IANA, ex. `America/Sao_Paulo`. Validado contra a base de fusos do runtime, no serviço. */
  @IsString()
  @Matches(/^[A-Za-z]+\/[A-Za-z_+-]+$/, {
    message: "timezone deve ser um identificador IANA, ex. America/Sao_Paulo",
  })
  @IsOptional()
  timezone?: string;

  @IsIn(CURRENCIES)
  @IsOptional()
  currency?: (typeof CURRENCIES)[number];

  @IsIn(LOCALES)
  @IsOptional()
  locale?: (typeof LOCALES)[number];
}

export { CURRENCIES, LOCALES };

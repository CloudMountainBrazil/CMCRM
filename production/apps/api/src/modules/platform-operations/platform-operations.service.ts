import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely } from "kysely";
import { bloqueioEmVigor, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export interface PlatformInstallationStatusDto {
  installation_id: string | null;
  customer_name: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_logo_base64: string | null;
  license_status: string | null;
  block_mode: string | null;
  /** Bloqueio herdado já vencido, sem efeito até o CMSaaS confirmar. */
  block_pending_confirmation: string | null;
  modules: string[];
  plan_name: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  license_valid_until: string | null;
  license_verified: boolean;
  last_heartbeat_at: string | null;
  last_heartbeat_ok: boolean | null;
  heartbeat_failures: number;
  heartbeat_failing_since: string | null;
  last_heartbeat_error: string | null;
  /** O que o CMSaaS mandou sem a assinatura exigida e por isso não entrou. */
  cmsaas_unsigned: { item: string; reason: string }[];
}

/**
 * O recorte que a tela de ENTRADA pode ver, e mais nada (F6 do doc 17).
 *
 * `temMarca: false` é uma resposta legítima e comum: instalação nova, heartbeat que ainda não
 * rodou, licença sem nome de cliente. A tela some com o bloco inteiro nesse caso — não existe
 * estado "carregando marca" nem placeholder, porque a tela de login não pode depender disto para
 * montar.
 */
export interface MarcaPublicaDto {
  temMarca: boolean;
  nome: string | null;
  logoBase64: string | null;
}

const SEM_MARCA: MarcaPublicaDto = Object.freeze({
  temMarca: false,
  nome: null,
  logoBase64: null,
});

/**
 * O logo só sai daqui como `data:` URI de imagem, e com teto de tamanho.
 *
 * Duas razões, as duas por esta rota ser PÚBLICA. (1) O valor vem do CMSaaS e vai direto para o
 * `src` de um `<img>` na tela de login: uma URL `http(s)` ali transformaria cada visita à tela de
 * entrada num pedido a um servidor de terceiro (a CSP do front — `img-src 'self' data:` — já
 * barraria, mas em silêncio, e o produto não deve depender de o navegador salvar a decisão).
 * (2) Sem teto, um valor absurdo no snapshot viraria uma resposta absurda servida sem
 * autenticação. Fora do formato ou acima do teto: o nome continua, o logo não.
 */
const TETO_DO_LOGO_EM_BYTES = 700_000;
const LOGO_ACEITO = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/;

/**
 * QA E2E 08/11/2026 (CMCRM-005/INT-007): `license_status` persistido é o que o CMSaaS mandou
 * no ÚLTIMO heartbeat que teve assinatura verificada — uma licença que passa a falhar a
 * verificação (ou que simplesmente venceu) não reescreve esse campo, porque
 * `runCmsaasHeartbeat` só atualiza o snapshot quando `license` verificou (ver
 * `infra/temporal/src/activities.ts`). O snapshot persistido, então, pode ficar "active" para
 * sempre enquanto `license_verified`/`license_valid_until` (que SÃO reescritos a cada
 * heartbeat) já contam a história real. D-LICENCA-FONTE (dono, 08/11/2026): o status EXIBIDO
 * deriva de verificação + validade, nunca do literal gravado sozinho — licença vencida ou não
 * verificada nunca aparece como "Ativa".
 */
function deriveLicenseStatus(row: {
  license_status: string | null;
  license_verified: boolean;
  license_valid_until: Date | string | null;
}): string | null {
  if (!row.license_verified) return "nao_verificada";
  if (row.license_valid_until && new Date(row.license_valid_until).getTime() < Date.now()) {
    return "vencida";
  }
  return row.license_status;
}

/**
 * Dono de `platform_installation_status` (migration 0014, doc 10 §3 Fase 12) — só LEITURA
 * aqui (a escrita real é feita pela Activity `runCmsaasHeartbeat` do worker Temporal,
 * processo separado, mesmo padrão de `runSlaSweep`/`sla_events`, Fase 3). Sem `withTenant()`
 * de propósito: a tabela não tem `organization_id`/RLS (ver comentário da migration) —
 * qualquer usuário autenticado desta instalação lê o MESMO snapshot (correto no modelo
 * dedicado desta fase, 1 organização por instalação).
 */
@Injectable()
export class PlatformOperationsService {
  private readonly logger = new Logger(PlatformOperationsService.name);

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async getStatus(): Promise<PlatformInstallationStatusDto | null> {
    const row = await this.db
      .selectFrom("platform_installation_status")
      .selectAll()
      .where("id", "=", "singleton")
      .executeTakeFirst();
    if (!row) return null;

    return {
      installation_id: row.installation_id,
      customer_name: row.customer_name,
      customer_city: row.customer_city,
      customer_state: row.customer_state,
      customer_logo_base64: row.customer_logo_base64,
      license_status: deriveLicenseStatus(row),
      block_mode: bloqueioEmVigor(row),
      block_pending_confirmation: row.block_awaiting_confirmation_since ? row.block_mode : null,
      modules: (row.modules as unknown as string[] | null) ?? [],
      plan_name: row.plan_name,
      contract_start_date: row.contract_start_date
        ? new Date(row.contract_start_date).toISOString()
        : null,
      contract_end_date: row.contract_end_date
        ? new Date(row.contract_end_date).toISOString()
        : null,
      license_valid_until: row.license_valid_until
        ? new Date(row.license_valid_until).toISOString()
        : null,
      license_verified: row.license_verified,
      last_heartbeat_at: row.last_heartbeat_at
        ? new Date(row.last_heartbeat_at).toISOString()
        : null,
      last_heartbeat_ok: row.last_heartbeat_ok,
      heartbeat_failures: Number(row.heartbeat_failures ?? 0),
      heartbeat_failing_since: row.heartbeat_failing_since
        ? new Date(row.heartbeat_failing_since).toISOString()
        : null,
      last_heartbeat_error: row.last_heartbeat_error,
      cmsaas_unsigned: Object.entries(
        (row.cmsaas_unsigned as Record<string, { motivo: string }> | null) ?? {},
      ).map(([item, marca]) => ({ item, reason: marca.motivo })),
    };
  }

  /**
   * "Licensed to" na tela de entrada (F6 do doc 17, decisão do dono de 01/09/2026) — o ÚNICO
   * recorte deste snapshot que sai sem autenticação nenhuma.
   *
   * ## Por que é um método próprio, e não `getStatus()` com um filtro no controller
   *
   * `getStatus()` devolve `installation_id`, `license_status`, `block_mode`, `modules`,
   * `plan_name`, datas de contrato e o estado do heartbeat. Nada disso pode ser dito a quem ainda
   * não entrou: junto, é o mapa da instalação (qual cliente, qual plano, quais módulos, se a
   * licença está suspensa e há quanto tempo o elo com o CMSaaS está quebrado). O recorte é feito
   * AQUI, na consulta — a rota pública nunca chega a ter em mãos o resto para poder vazá-lo por
   * descuido de um `...spread` futuro.
   *
   * ## Por que ela nunca lança
   *
   * Quem chama é a tela de login, e a tela de login tem de montar mesmo com o banco tossindo. Uma
   * exceção aqui viraria 500 numa rota que a tela consulta antes de qualquer sessão existir —
   * ruído no console de quem só quer digitar a senha, e nenhum ganho: "não sei qual é a marca" e
   * "não há marca" levam à MESMA tela. O erro fica no log do servidor, que é onde alguém pode
   * agir sobre ele.
   *
   * O logo só acompanha um nome: um logo solto, sem o "Licensed to <cliente>" ao lado, seria uma
   * imagem sem legenda na tela de entrada.
   */
  async getMarcaPublica(): Promise<MarcaPublicaDto> {
    try {
      const row = await this.db
        .selectFrom("platform_installation_status")
        .select(["customer_name", "customer_logo_base64"])
        .where("id", "=", "singleton")
        .executeTakeFirst();

      const nome = row?.customer_name?.trim();
      if (!nome) return SEM_MARCA;

      const logo = row?.customer_logo_base64 ?? null;
      const logoAceito =
        logo !== null && logo.length <= TETO_DO_LOGO_EM_BYTES && LOGO_ACEITO.test(logo);

      return { temMarca: true, nome, logoBase64: logoAceito ? logo : null };
    } catch (falha) {
      this.logger.warn(
        `marca da instalação indisponível para a tela de entrada: ${
          falha instanceof Error ? falha.message : String(falha)
        }`,
      );
      return SEM_MARCA;
    }
  }

  /**
   * Consumido pelo módulo `billing` (`BillingService`, doc 10 §2 item 3 — regra absoluta de
   * módulo: nunca um SELECT direto de `billing` em `platform_installation_status`, sempre via
   * este serviço dono). Recorte deliberadamente menor que `getStatus()`: só o que a governança
   * de custo de IA do CMSaaS precisa (`ia_kb_billing`, módulos habilitados, plano).
   */
  async getIaKbBillingSnapshot(): Promise<{
    modules: string[];
    plan_name: string | null;
    license_status: string | null;
    ia_kb_billing: unknown | null;
    ia_kb_billing_refused_at: string | null;
    last_heartbeat_at: string | null;
  }> {
    const row = await this.db
      .selectFrom("platform_installation_status")
      .select([
        "modules",
        "plan_name",
        "license_status",
        "ia_kb_billing",
        "ia_kb_billing_refused_at",
        "last_heartbeat_at",
      ])
      .where("id", "=", "singleton")
      .executeTakeFirst();

    return {
      modules: (row?.modules as unknown as string[] | null) ?? [],
      plan_name: row?.plan_name ?? null,
      license_status: row?.license_status ?? null,
      ia_kb_billing: row?.ia_kb_billing ?? null,
      ia_kb_billing_refused_at: row?.ia_kb_billing_refused_at
        ? new Date(row.ia_kb_billing_refused_at).toISOString()
        : null,
      last_heartbeat_at: row?.last_heartbeat_at
        ? new Date(row.last_heartbeat_at).toISOString()
        : null,
    };
  }
}

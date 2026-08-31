import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  LIMITES_DA_POLITICA,
  POLITICA_PADRAO,
  normalizarPolitica,
  requisitosDaPolitica,
  type PoliticaDeSenha,
} from "./password-policy.core.js";
import type { UpdatePasswordPolicyDto } from "./dto/update-password-policy.dto.js";

/**
 * F3 do doc 17 (01/09/2026) — quem lê e grava a política de senha da ORGANIZAÇÃO.
 *
 * LINHA AUSENTE = PADRÃO DE FÁBRICA, nunca erro: uma organização que jamais abriu a tela roda com
 * `POLITICA_PADRAO`, e a primeira gravação cria a linha. É o mesmo contrato dos outros dois
 * produtos, e é o que permite a F4 encontrar uma política já configurada em vez de ter de
 * inventar uma.
 *
 * Toda leitura e gravação passa por `withTenant`: a tabela tem RLS forçada (migration 0083), e
 * uma consulta fora do contexto não devolve linha nenhuma em vez de devolver a de outra
 * organização.
 */
@Injectable()
export class PasswordPolicyService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async lerPolitica(tenantContext: TenantContext): Promise<PoliticaDeSenha> {
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("password_policies")
        .select([
          "comprimento_minimo as comprimento_minimo",
          "exigir_maiuscula as exigir_maiuscula",
          "exigir_minuscula as exigir_minuscula",
          "exigir_numero as exigir_numero",
          "exigir_especial as exigir_especial",
          "historico_de_reuso as historico_de_reuso",
          "validade_em_dias as validade_em_dias",
        ])
        .executeTakeFirst(),
    );
    return linha ?? POLITICA_PADRAO;
  }

  /**
   * A resposta carrega a política, os LIMITES e os requisitos já avaliados contra a string vazia.
   *
   * Os requisitos vêm do servidor prontos porque no CMCRM a tela NÃO avalia senha nenhuma: quem
   * troca senha aqui ainda é o Keycloak (até a F4). Mandar a lista pronta evita uma cópia das
   * regras no front que não teria nada a fazer com ela hoje.
   */
  async lerPoliticaParaTela(tenantContext: TenantContext) {
    const politica = await this.lerPolitica(tenantContext);
    return {
      politica,
      limites: LIMITES_DA_POLITICA,
      requisitos: requisitosDaPolitica("", politica),
    };
  }

  /**
   * Valores fora dos limites são GRAMPEADOS por `normalizarPolitica`, não recusados — um front
   * que mande 4 no comprimento recebe 8 de volta, e é o 8 que a tela passa a mostrar. Os CHECKs
   * da migration 0083 guardam os mesmos limites do lado do banco: se este código deixar passar
   * algo fora da faixa, a gravação falha em vez de gravar.
   */
  async gravarPolitica(tenantContext: TenantContext, dto: UpdatePasswordPolicyDto) {
    const atual = await this.lerPolitica(tenantContext);
    const nova = normalizarPolitica(dto, atual);

    await withTenant(this.db, tenantContext, async (trx) => {
      const existente = await trx.selectFrom("password_policies").select("id").executeTakeFirst();
      const valores = {
        comprimento_minimo: nova.comprimento_minimo,
        exigir_maiuscula: nova.exigir_maiuscula,
        exigir_minuscula: nova.exigir_minuscula,
        exigir_numero: nova.exigir_numero,
        exigir_especial: nova.exigir_especial,
        historico_de_reuso: nova.historico_de_reuso,
        validade_em_dias: nova.validade_em_dias,
        updated_by_user_id: tenantContext.actorUserId ?? null,
      };

      if (existente) {
        await trx
          .updateTable("password_policies")
          .set({ ...valores, updated_at: new Date().toISOString() })
          .where("id", "=", existente.id)
          .execute();
        return;
      }

      await trx
        .insertInto("password_policies")
        .values({ organization_id: tenantContext.organizationId, ...valores })
        .execute();
    });

    return {
      politica: nova,
      limites: LIMITES_DA_POLITICA,
      requisitos: requisitosDaPolitica("", nova),
    };
  }
}

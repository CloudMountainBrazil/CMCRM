import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { isIntegrationMode } from "./integration-mode.js";

/**
 * F3 do CMIaM, M2-1 (19/11/2026) — "esta conta é gerida pelo CMIaM?".
 *
 * Conta GERIDA = organização em `integration_mode = managed` E vínculo `iam_account_link` com
 * `status = active` para o usuário. Em qualquer outro modo (`local`, `preparing`, `frozen`) ou
 * sem vínculo ativo, a conta segue as regras locais de sempre — e é assim que o modo `local` (o
 * padrão, linha ausente) deixa tudo como estava.
 *
 * Quem consulta: `AuthService.login` (recusa a senha local), `precisaTrocarSenha` (a senha de uma
 * conta gerida não existe para o produto, então não há o que trocar) e `trocarPropriaSenha`.
 *
 * A CONTA MESTRE (`users.is_master_email`) segue a mesma regra (CMIaM D-6) com uma única exceção, a
 * da janela de emergência: com `iam_integration.emergency_window_until` no futuro (aberta só pelo
 * comando local `cmiam-integration emergency-window`), o mestre pode entrar com a senha local. É
 * exceção SÓ de login: trocar a senha continua recusado, porque a conta continua gerida.
 *
 * Roda sempre dentro de `withTenant` (as duas tabelas têm RLS por organização). Erro de leitura NÃO
 * é engolido: quem chama decide, e o login falha FECHADO (um 500 em vez de uma senha local aceita
 * para conta gerida).
 */
export interface EstadoDeContaGerida {
  gerida: boolean;
  /** Mestre com a janela de emergência aberta: o login local passa, o resto da regra não muda. */
  janelaDeEmergenciaAberta: boolean;
  /** Fim da janela de emergência, quando ela está aberta; senão `null`. */
  janelaAte: Date | null;
  /** A conta é a do e-mail mestre (`users.is_master_email`). Só é lido em conta gerida. */
  mestre: boolean;
}

const NAO_GERIDA: EstadoDeContaGerida = {
  gerida: false,
  janelaDeEmergenciaAberta: false,
  janelaAte: null,
  mestre: false,
};

export async function lerEstadoDeContaGerida(
  db: Kysely<Database>,
  organizationId: string,
  userId: string,
  agora: Date = new Date(),
): Promise<EstadoDeContaGerida> {
  return withTenant(db, { organizationId }, async (trx) => {
    const integracao = await trx
      .selectFrom("iam_integration")
      .select(["integration_mode", "emergency_window_until"])
      .where("organization_id", "=", organizationId)
      .executeTakeFirst();
    if (!integracao) return NAO_GERIDA;
    if (!isIntegrationMode(integracao.integration_mode)) {
      throw new Error(
        `iam_integration.integration_mode inválido: ${String(integracao.integration_mode)}`,
      );
    }
    if (integracao.integration_mode !== "managed") {
      return NAO_GERIDA;
    }

    const vinculo = await trx
      .selectFrom("iam_account_link")
      .select("account_link_id")
      .where("organization_id", "=", organizationId)
      .where("local_user_id", "=", userId)
      .where("status", "=", "active")
      .executeTakeFirst();
    if (!vinculo) return NAO_GERIDA;

    const usuario = await trx
      .selectFrom("users")
      .select("is_master_email")
      .where("id", "=", userId)
      .executeTakeFirst();
    const ate = integracao.emergency_window_until;
    const mestre = !!usuario?.is_master_email;
    const janela = mestre && !!ate && new Date(ate).getTime() > agora.getTime();
    return {
      gerida: true,
      janelaDeEmergenciaAberta: janela,
      janelaAte: janela ? new Date(ate!) : null,
      mestre,
    };
  });
}

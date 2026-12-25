import { withTenant, type Database } from "db";
import { sql, type Kysely, type Transaction } from "kysely";
import { isIntegrationMode } from "./integration-mode.js";

/**
 * F3 do CMIaM, M2-1 (19/11/2026) — "esta conta é gerida pelo CMIaM?".
 *
 * Conta GERIDA = toda conta de organização em `integration_mode = managed`, com vínculo
 * `iam_account_link` ou sem ele: o vínculo não é consultado aqui. Nos outros modos (`local`,
 * `preparing`, `frozen`) a conta segue as regras locais — é assim que o modo `local` (o padrão,
 * linha ausente) deixa tudo como estava.
 *
 * Quem consulta: `AuthService.login` (recusa a senha local), `AuthService.refresh` (encerra a
 * sessão local) e `precisaTrocarSenha` (a senha de uma conta gerida não existe para o produto,
 * então não há o que trocar).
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

/**
 * R06 sobre a conta mestre (doc 03 §4.1): ela fica ativa, mas o CMIaM a desligou. A senha dela só
 * entra na janela de emergência e enquanto ela for a titular do e-mail mestre, também com o produto
 * em `preparing`, `frozen` ou `local`. Erro de leitura propaga (login falha fechado).
 */
export async function mestreDesligadoSemJanela(
  db: Kysely<Database>,
  organizationId: string,
  userId: string,
  agora: Date = new Date(),
): Promise<boolean> {
  return withTenant(db, { organizationId }, async (trx) => {
    const marcada = await trx
      .selectFrom("iam_account_link as l")
      .innerJoin("users as u", "u.id", "l.local_user_id")
      .select("u.is_master_email")
      .where("l.local_user_id", "=", userId)
      .where("l.master_offboarded_at", "is not", null)
      .executeTakeFirst();
    if (!marcada) return false;
    const integracao = await trx
      .selectFrom("iam_integration")
      .select("emergency_window_until")
      .where("organization_id", "=", organizationId)
      .executeTakeFirst();
    const ate = integracao?.emergency_window_until;
    return !(marcada.is_master_email && ate && new Date(ate).getTime() > agora.getTime());
  });
}

/** `user_sessions.revoked_reason` das sessões locais que a conta tinha ANTES de virar gerida. */
export const MOTIVO_SESSAO_ANTERIOR_AO_MODO_GERIDO = "anterior-ao-modo-gerido";

/**
 * Revoga as sessões LOCAIS (sem `cmiam_sid`, fora do login de contingência) das contas geridas da
 * organização: ao ligar `managed` e ao ativar um vínculo, a sessão que a pessoa abriu com a senha
 * local antes disso não pode sobreviver (refresh de 30 dias). Só vale com `integration_mode =
 * managed` — em qualquer outro modo a conta ainda é local e a sessão é legítima. A conta MESTRE
 * segue a regra da janela de emergência: com a janela aberta a sessão local dela é a exceção
 * prevista e fica. Roda na transação de quem chama (lê o modo e a janela como estão NELA).
 * Devolve os ids revogados, para quem tem o cache do guard marcar depois do commit.
 */
export async function revogarSessoesLocaisDeContasGeridas(
  trx: Transaction<Database>,
  organizationId: string,
  userId?: string,
  agora: Date = new Date(),
): Promise<string[]> {
  const integracao = await trx
    .selectFrom("iam_integration")
    .select(["integration_mode", "emergency_window_until"])
    .where("organization_id", "=", organizationId)
    .executeTakeFirst();
  if (integracao?.integration_mode !== "managed") return [];
  const janelaAberta =
    !!integracao.emergency_window_until &&
    new Date(integracao.emergency_window_until).getTime() > agora.getTime();
  const { rows } = await sql<{ id: string }>`
    update user_sessions s
       set revoked_at = ${agora.toISOString()}, revoked_reason = ${MOTIVO_SESSAO_ANTERIOR_AO_MODO_GERIDO}
     where s.organization_id = ${organizationId}
       and s.revoked_at is null
       and s.cmiam_sid is null
       and s.auth_method is null
       and (${userId ?? null}::uuid is null or s.user_id = ${userId ?? null}::uuid)
       and not (${janelaAberta} and exists (
         select 1 from users u where u.id = s.user_id and u.is_master_email))
    returning s.id`.execute(trx);
  return rows.map((r) => r.id);
}

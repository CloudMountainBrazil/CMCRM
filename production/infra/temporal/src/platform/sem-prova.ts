import { sql, type Kysely } from "kysely";
import type { Database } from "db";

/**
 * O que o CMSaaS mandou sem a assinatura exigida e por isso não entrou. Fica na linha da
 * instalação para a tela Administração → Subscrição dizer o que está deixando de chegar.
 */
export type ItemSemProva = "comandos" | "mensagens" | "notas";
export type MotivoSemProva = "ausente" | "invalida";
/** `null` = chegou assinado (apaga a marca); item fora do objeto = nada a dizer (fica como está). */
export type Vereditos = Partial<Record<ItemSemProva, MotivoSemProva | null>>;

export function vereditoDaAssinatura(
  conferiu: boolean,
  assinatura: string | undefined,
  temConteudo: boolean,
): MotivoSemProva | null | undefined {
  if (conferiu) return null;
  // Sem nada dentro e sem assinatura, nada deixou de chegar.
  if (!temConteudo) return undefined;
  return assinatura ? "invalida" : "ausente";
}

/** Numa instrução só: dois sinais ao mesmo tempo não apagam a marca um do outro. */
export async function anotarSemProva(db: Kysely<Database>, vereditos: Vereditos): Promise<void> {
  const itens = Object.entries(vereditos).filter(([, motivo]) => motivo !== undefined);
  if (itens.length === 0) return;
  const limpar = itens.filter(([, motivo]) => motivo === null).map(([item]) => item);
  const marcar = Object.fromEntries(
    itens
      .filter(([, motivo]) => motivo !== null)
      .map(([item, motivo]) => [item, { motivo, em: new Date().toISOString() }]),
  );
  await sql`
    update platform_installation_status
       set cmsaas_unsigned =
             (coalesce(cmsaas_unsigned, '{}'::jsonb) - ${limpar}::text[])
             || ${JSON.stringify(marcar)}::jsonb
     where id = 'singleton'`.execute(db);
}

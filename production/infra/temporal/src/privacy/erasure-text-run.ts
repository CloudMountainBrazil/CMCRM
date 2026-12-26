import type { Kysely } from "kysely";
import {
  applyValueTrailScrub,
  rodarTrabalhoDeTexto,
  withTenant,
  type Database,
  type TrabalhoDeTexto,
} from "db";

/**
 * Troca de texto do esquecimento, no worker. Retomável: o cursor está no banco, então rodar de novo
 * depois de uma queda continua do último lote confirmado e não repete o que já foi feito.
 */
export async function rodarLimpezaDeTexto(
  db: Kysely<Database>,
  retentionDb: () => Kysely<Database>,
  input: { organizationId: string; jobId: string },
  sinalDeVida: () => void,
  lote?: number,
): Promise<{ status: TrabalhoDeTexto["status"] | null }> {
  const { organizationId, jobId } = input;
  // A nota do histórico de valor só muda pelo papel de retenção, a partir da fila que a troca enche.
  // A purga da requisição já passou quando a fila nasce aqui, então quem a aplica é este trabalho.
  const aplicarNotas = () =>
    withTenant(retentionDb(), { organizationId }, (trx) =>
      applyValueTrailScrub(trx, organizationId),
    );
  const job = await rodarTrabalhoDeTexto(db, organizationId, jobId, {
    ...(lote ? { lote } : {}),
    aCadaLote: async () => {
      sinalDeVida();
      await aplicarNotas();
    },
  });
  await aplicarNotas();
  return { status: job?.status ?? null };
}

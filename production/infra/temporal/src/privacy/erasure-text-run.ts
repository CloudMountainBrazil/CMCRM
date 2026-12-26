import {
  applyValueTrailScrub,
  marcarAvisoDeParada,
  rodarTrabalhoDeTexto,
  titularSemTrocaAberta,
  withTenant,
  type Database,
  type TrabalhoDeTexto,
} from "db";
import type { Kysely, Transaction } from "kysely";
import { esquecerRegistroDaOcultacao, reocultarTrilha } from "./retention-sweep.js";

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
  const ctx = { organizationId };
  // A ocultação e a contagem passam de um minuto com volume: o sinal de vida não espera o lote.
  const pulso = setInterval(sinalDeVida, 10_000);
  try {
    const job = await rodarTrabalhoDeTexto(db, organizationId, jobId, {
      ...(lote ? { lote } : {}),
      purgar: async () => {
        await reocultarTrilha({ retentionDb: retentionDb(), organizationId, jobId });
      },
      aCadaLote: async () => {
        sinalDeVida();
        await aplicarNotas();
      },
    });
    await aplicarNotas();
    // O registro tem dado do titular: sai assim que não há mais passada a fazer.
    const titular = await withTenant(db, ctx, (trx) => titularSemTrocaAberta(trx, jobId));
    if (titular) await esquecerRegistroDaOcultacao(retentionDb(), organizationId, titular);
    return { status: job?.status ?? null };
  } finally {
    clearInterval(pulso);
  }
}

/** Aviso do sino para o trabalho que parou, uma vez só. Sem nome: só onde continuar. */
export async function avisarTrocaParada(
  db: Kysely<Database>,
  input: { organizationId: string; jobId: string },
  notificar: (trx: Transaction<Database>) => Promise<void>,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    if (await marcarAvisoDeParada(trx, input.jobId)) await notificar(trx);
  });
}

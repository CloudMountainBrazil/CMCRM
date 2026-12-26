import {
  applyValueTrailScrub,
  concluirPurga,
  lerPurgaPendente,
  marcarAvisoDeParada,
  rodarTrabalhoDeTexto,
  withTenant,
  type Database,
  type TrabalhoDeTexto,
} from "db";
import type { Kysely, Transaction } from "kysely";
import { purgeSubjectAuditTrail } from "./retention-sweep.js";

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
      antes: async () => {
        const purga = await withTenant(db, ctx, (trx) => lerPurgaPendente(trx, jobId));
        if (!purga) return;
        await purgeSubjectAuditTrail({ retentionDb: retentionDb(), organizationId, ...purga });
        await withTenant(db, ctx, (trx) => concluirPurga(trx, jobId));
      },
      aCadaLote: async () => {
        sinalDeVida();
        await aplicarNotas();
      },
    });
    await aplicarNotas();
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

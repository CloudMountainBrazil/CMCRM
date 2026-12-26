import type { Transaction } from "kysely";
import {
  criarTrabalhoDeTexto,
  findSubjectMentions,
  scrubAndCheck,
  type Database,
  type Mention,
  type ScrubReport,
} from "db";

type Ids = Parameters<typeof scrubAndCheck>[2];

/** Acima disto a troca de texto vai para o segundo plano, para a requisição não estourar o tempo. */
const limiteNaRequisicao = () => Number(process.env.ERASURE_INLINE_LIMIT ?? 1000);

export interface LimpezaDeTexto {
  /** Preenchido quando a troca ficou para o segundo plano: o chamador a inicia DEPOIS do commit. */
  textoJobId: string | null;
  report: ScrubReport;
  /** Só o que foi feito e conferido nesta transação; vazio quando ficou para o segundo plano. */
  trocas: Mention[];
  restam: Mention[];
}

export async function limparTextos(
  trx: Transaction<Database>,
  organizationId: string,
  input: {
    kind: "pessoa" | "lead" | "usuario";
    subjectId: string;
    actorUserId: string | null;
    ids: Ids;
    /** Quantos registros a prévia já contou; sem isto, conta aqui. */
    registros?: number;
    /** Reaplicação pós-restore (linha de comando): sem prazo de requisição. */
    naHora?: boolean;
  },
): Promise<LimpezaDeTexto> {
  if (!input.naHora) {
    const registros =
      input.registros ?? (await findSubjectMentions(trx, organizationId, input.ids)).registros;
    if (registros > limiteNaRequisicao()) {
      const textoJobId = await criarTrabalhoDeTexto(trx, organizationId, {
        ...input,
        registros,
      });
      return { textoJobId, report: {}, trocas: [], restam: [] };
    }
  }
  return { textoJobId: null, ...(await scrubAndCheck(trx, organizationId, input.ids)) };
}

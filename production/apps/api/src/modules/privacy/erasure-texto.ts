import type { Transaction } from "kysely";
import {
  criarTrabalhoDeTexto,
  passaDoLimite,
  scrubAndCheck,
  type Database,
  type AlcanceNoTexto,
  type Mention,
  type PurgaPendente,
  type ScrubReport,
} from "db";

type Ids = Parameters<typeof scrubAndCheck>[2];

/** Acima disto a troca de texto vai para o segundo plano, para a requisição não estourar o tempo. */
const limiteNaRequisicao = () => Number(process.env.ERASURE_INLINE_LIMIT ?? 1000);

export interface LimpezaDeTexto {
  /** Preenchido quando a troca ficou para o segundo plano: o chamador a inicia DEPOIS do commit. */
  textoJobId: string | null;
  /** O que pode ficar; `null` quando quem conta é o worker (ou o chamador não pediu). */
  alcance: AlcanceNoTexto | null;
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
    /** Conta o que pode ficar, ANTES da troca. Só roda quando a troca é feita aqui. */
    alcance?: () => Promise<AlcanceNoTexto>;
    /** Se for para o segundo plano: a trilha que o worker oculta antes de trocar. */
    purga?: PurgaPendente;
    /** Reaplicação pós-restore (linha de comando): sem prazo de requisição. */
    naHora?: boolean;
  },
): Promise<LimpezaDeTexto> {
  if (
    !input.naHora &&
    (await passaDoLimite(trx, organizationId, input.ids, limiteNaRequisicao()))
  ) {
    const textoJobId = await criarTrabalhoDeTexto(trx, organizationId, input);
    return { textoJobId, alcance: null, report: {}, trocas: [], restam: [] };
  }
  const alcance = input.alcance ? await input.alcance() : null;
  return { textoJobId: null, alcance, ...(await scrubAndCheck(trx, organizationId, input.ids)) };
}

import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import {
  criarTrabalhoDeTexto,
  nomesDoTitular,
  passaDoLimite,
  scrubAndCheck,
  type Database,
  type AlcanceNoTexto,
  type Mention,
  type ScrubReport,
} from "db";

type Ids = Parameters<typeof scrubAndCheck>[2];

export const idsDaTroca = (t: Awaited<ReturnType<typeof nomesDoTitular>>) => ({
  emails: t.emails,
  phones: t.telefones,
  names: t.nomes,
  doubtNames: t.nomesEmDuvida,
  doubtEmails: t.emailsEmDuvida,
  doubtPhones: t.telefonesEmDuvida,
});

/**
 * Teto de citações de um esquecimento. A troca roda SEMPRE dentro do pedido, numa transação, e o
 * proxy corta a requisição em 120 s: acima deste número o pedido é recusado antes de começar.
 */
const limiteDeCitacoes = () => Number(process.env.ERASURE_MAX_CITATIONS ?? 5_000);

/** A recusa por volume, ou `null` quando cabe. Só lê; a prévia e a execução usam a mesma. */
export async function recusaPorVolume(
  trx: Transaction<Database>,
  organizationId: string,
  ids: Ids,
): Promise<string | null> {
  const limite = limiteDeCitacoes();
  if (!(await passaDoLimite(trx, organizationId, ids, limite))) return null;
  return `Este titular é citado em mais de ${limite.toLocaleString("pt-BR")} registros, volume que não cabe no tempo da tela. Nada foi alterado. Repetir não resolve: acione o suporte da CloudMountain.`;
}

export interface LimpezaDeTexto {
  /** Preenchido quando algum registro não abriu: o trabalho fica aberto até todos serem conferidos. */
  textoJobId: string | null;
  /** O que pode ficar; `null` quando o chamador não pediu. */
  alcance: AlcanceNoTexto | null;
  report: ScrubReport;
  trocas: Mention[];
  restam: Mention[];
  ilegiveis: Mention[];
}

export async function limparTextos(
  trx: Transaction<Database>,
  organizationId: string,
  input: {
    kind: "pessoa" | "lead" | "usuario";
    subjectId: string;
    actorUserId: string | null;
    ids: Ids;
    /** Conta o que pode ficar, ANTES da troca. */
    alcance?: () => Promise<AlcanceNoTexto>;
    /** Reaplicação pós-restore (linha de comando): sem prazo de requisição, sem teto. */
    naHora?: boolean;
  },
): Promise<LimpezaDeTexto> {
  if (!input.naHora) {
    const recusa = await recusaPorVolume(trx, organizationId, input.ids);
    // Lançar desfaz a transação inteira: cadastro, conversas e textos ficam como estavam.
    if (recusa) throw new BadRequestException(recusa);
  }
  const alcance = input.alcance ? await input.alcance() : null;
  const feito = await scrubAndCheck(trx, organizationId, input.ids);
  // Registro que não abre pode citar o titular: nada de concluído. O que abriu já foi trocado; o
  // trabalho guarda o que se procura, para conferir de novo quando a chave voltar. A trilha é
  // ocultada pelo próprio pedido, como sempre.
  const textoJobId = feito.ilegiveis.length
    ? await criarTrabalhoDeTexto(trx, organizationId, {
        kind: input.kind,
        subjectId: input.subjectId,
        actorUserId: input.actorUserId,
        ids: input.ids,
        conferido: {
          ilegiveis: feito.ilegiveis,
          trocas: feito.trocas,
          avisos: alcance?.podeFicar ?? [],
        },
      })
    : null;
  return { textoJobId, alcance, ...feito };
}

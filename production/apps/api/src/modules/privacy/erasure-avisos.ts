import type { Transaction } from "kysely";
import { countNamesakes, findSubjectMentions, type Database, type Mention } from "db";

export interface AlcanceNoTexto {
  /** Nome completo só entra quando ninguém mais na organização se chama igual. */
  nomes: Array<string | null>;
  trocas: Mention[];
  podeFicar: string[];
}

const vezes = (n: number) => (n === 1 ? "1 vez" : `${n} vezes`);
const registros = (n: number) => (n === 1 ? "1 registro" : `${n} registros`);

/** Onde o titular aparece em texto e onde pode continuar aparecendo. Não devolve o nome. */
export async function alcanceNoTexto(
  trx: Transaction<Database>,
  organizationId: string,
  titular: {
    id: string;
    nome: string | null;
    emails: string[];
    telefones: string[];
    /** Só na prévia: conversas que o pedido vai apagar (na execução elas já saíram). */
    conversas?: string[];
  },
): Promise<AlcanceNoTexto> {
  const homonimos = await countNamesakes(trx, organizationId, {
    id: titular.id,
    name: titular.nome,
    contacts: [...titular.emails, ...titular.telefones],
  });
  const nomes = homonimos > 0 ? [] : [titular.nome];
  const achados = await findSubjectMentions(
    trx,
    organizationId,
    { emails: titular.emails, phones: titular.telefones, names: nomes },
    titular.nome,
    { id: titular.id, deletedCommunications: titular.conversas },
  );
  const podeFicar: string[] = [];
  if (homonimos > 0) {
    podeFicar.push(
      "O nome não foi trocado nos textos: há outro cadastro com o mesmo nome. Só e-mail e telefone saem; revise à mão.",
    );
  }
  if ((titular.nome ?? "").trim().split(/\s+/).length < 2) {
    podeFicar.push("Nome de uma palavra só não é procurado nos textos: pode ser outra pessoa.");
  }
  for (const m of achados.primeiroNome) {
    podeFicar.push(`${m.lugar}: ${registros(m.vezes)} com o primeiro nome sozinho (não trocado).`);
  }
  for (const m of achados.soAviso) podeFicar.push(`${m.lugar}: ${vezes(m.vezes)} (não trocado).`);
  podeFicar.push(
    "Arquivos anexados, gravações e PDFs, inclusive propostas já geradas, não são abertos nem alterados.",
    "Cópias já enviadas ao CMPCP, por e-mail ou exportadas não mudam: peça a eliminação a quem recebeu.",
    "A trilha de auditoria não é alterada e pode guardar o texto anterior; só a rotina de retenção o anonimiza, no prazo.",
  );
  return { nomes, trocas: achados.trocas, podeFicar };
}

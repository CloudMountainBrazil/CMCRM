import { sql, type Transaction } from "kysely";
import { countNamesakes, findSubjectMentions, type Database, type Mention } from "db";

export interface AlcanceNoTexto {
  /** Nome completo só entra quando ninguém mais na organização se chama igual. */
  nomes: Array<string | null>;
  /** Com homônimo, o nome é só procurado e contado. */
  nomesEmDuvida: Array<string | null>;
  registros: number;
  trocas: Mention[];
  podeFicar: string[];
  /**
   * Trechos onde o nome ficou em dúvida. TÊM o nome (e o de terceiros): vão só na resposta da
   * prévia, nunca para `data_subject_requests.result`, que a trilha copia.
   */
  formas: string[];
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
  const nomesEmDuvida = homonimos > 0 ? [titular.nome] : [];
  const achados = await findSubjectMentions(
    trx,
    organizationId,
    {
      emails: titular.emails,
      phones: titular.telefones,
      names: nomes,
      doubtNames: nomesEmDuvida,
    },
    titular.nome,
    { id: titular.id, deletedCommunications: titular.conversas },
  );
  const podeFicar: string[] = [];
  if (homonimos > 0) {
    podeFicar.push(
      "O nome não foi trocado nos textos: há outro cadastro com o mesmo nome (ou um nome maior que o contém). Só e-mail e telefone saem; revise à mão.",
    );
  }
  if ((titular.nome ?? "").trim().split(/\s+/).length < 2) {
    podeFicar.push("Nome de uma palavra só não é procurado nos textos: pode ser outra pessoa.");
  }
  for (const m of achados.duvidas) {
    podeFicar.push(
      `${m.lugar}: ${vezes(m.vezes)} em que o nome pode ser de outra pessoa (não trocado; decida à mão).`,
    );
  }
  if (achados.formas.length > 0) {
    podeFicar.push(`Nessas dúvidas o nome aparece como: ${achados.formas.join("; ")}.`);
  }
  const pendentes = await sql<{ n: string }>`
    select count(*)::text as n from presales_demands
    where organization_id = ${organizationId} and delivery_status <> 'entregue'`.execute(trx);
  if (Number(pendentes.rows[0]?.n ?? 0) > 0) {
    podeFicar.push(
      "Demandas ainda não entregues ao CMPCP não mudam agora (o reenvio precisa do mesmo conteúdo): a cópia daqui muda depois da entrega.",
    );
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
  return {
    nomes,
    nomesEmDuvida,
    registros: achados.registros,
    trocas: achados.trocas,
    podeFicar,
    formas: achados.formas,
  };
}

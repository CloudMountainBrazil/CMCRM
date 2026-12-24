import {
  EVENTOS,
  tituloDaOportunidadeVindaDoPresales,
  tituloDaPropostaEntregue,
  tituloDoMarco,
} from "../presales-inbound/inbound-contract.js";

/**
 * CRM-VIDEO5 (D10b): o aviso grava o TÍTULO pronto, com o nome que a oportunidade tinha na hora.
 * Renomeada a oportunidade, o sino continuava mostrando o nome velho. Em vez de reescrever os
 * avisos no banco, a LEITURA reconhece o molde do título (os mesmos geradores que o gravaram) e
 * troca o nome gravado pelo atual. Título que não bate com molde nenhum segue como foi gravado.
 */
const MARCA = "\u0000NOME\u0000";

const MOLDES: ReadonlyArray<readonly [string, string]> = [
  ...new Set<string>([
    ...EVENTOS.map((e) => tituloDoMarco(e, MARCA)),
    tituloDoMarco("__sem_molde__" as never, MARCA),
    tituloDaOportunidadeVindaDoPresales(MARCA, true),
    tituloDaOportunidadeVindaDoPresales(MARCA, false),
    tituloDaPropostaEntregue(MARCA),
    `Oportunidade reatribuída: ${MARCA}`,
    `Alerta de SLA: ${MARCA}`,
    `Você é o novo responsável: ${MARCA}`,
    `Responsável trocado: ${MARCA}`,
  ]),
].map((t) => {
  const [antes = "", depois = ""] = t.split(MARCA);
  return [antes, depois] as const;
});

export function tituloComNomeAtual(titulo: string, nomeAtual: string): string {
  for (const [antes, depois] of MOLDES) {
    if (
      titulo.length > antes.length + depois.length &&
      titulo.startsWith(antes) &&
      titulo.endsWith(depois)
    ) {
      return `${antes}${nomeAtual}${depois}`;
    }
  }
  return titulo;
}

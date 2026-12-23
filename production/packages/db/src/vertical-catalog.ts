/**
 * Nome comparável de vertical/subvertical: sem acento, minúsculo, aparado, espaços repetidos viram
 * um. É a MESMA regra que o contrato com o CMPCP declara; mudar aqui é mudar o contrato.
 */
export function chaveDoNome(nome: string): string {
  return nome.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

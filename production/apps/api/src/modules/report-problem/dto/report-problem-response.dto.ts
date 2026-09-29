/**
 * Forma da resposta ao navegador — e SÓ isto. Nenhum campo derivado da chave da instalação, do
 * `reference` do anexo ou de qualquer detalhe interno da chamada ao CMSaaS chega aqui (D do
 * contrato B4a: "devolva ao front apenas o código de confirmação").
 */
export interface ReportProblemResponseDto {
  confirmationCode: string;
}

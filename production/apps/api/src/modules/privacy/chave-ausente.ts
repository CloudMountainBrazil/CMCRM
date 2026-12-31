import { ConflictException } from "@nestjs/common";

/** Com este `code` a tela oferece a confirmação de perda; o filtro global precisa deixá-lo passar. */
export const CODIGO_CHAVE_AUSENTE = "CHAVE_AUSENTE";

export const chaveAusente = () =>
  new ConflictException({
    statusCode: 409,
    code: CODIGO_CHAVE_AUSENTE,
    message:
      "Confirme a perda da chave. Se ela foi retirada ou trocada no servidor por engano, peça para recolocar a certa e tente de novo. Se ela se perdeu de vez, marque a confirmação de perda.",
  });

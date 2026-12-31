import { ConflictException } from "@nestjs/common";

/** Com `code`, a tela oferece a confirmação de perda. */
export const chaveAusente = () =>
  new ConflictException({
    statusCode: 409,
    code: "CHAVE_AUSENTE",
    message:
      "Falta no servidor uma chave usada em registros desta organização. Se ela foi retirada por engano, peça para recolocar e tente de novo. Se ela se perdeu de vez, marque a confirmação de perda.",
  });

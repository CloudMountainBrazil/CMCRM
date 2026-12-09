import { UnauthorizedException } from "@nestjs/common";

/**
 * A-NEW-04 (L6): conta desativada tem resposta PRÓPRIA, distinta de "sessão expirada/encerrada".
 * O `code` é o que a tela lê (nunca o texto); a mensagem é a que a pessoa vê. Nada além disso
 * sai no corpo — nem motivo interno, nem quem desativou.
 */
export const CODIGO_CONTA_DESATIVADA = "ACCOUNT_DISABLED";
export const MENSAGEM_CONTA_DESATIVADA =
  "Sua conta foi desativada. Fale com o administrador da sua empresa.";

export function contaDesativada(): UnauthorizedException {
  return new UnauthorizedException({
    statusCode: 401,
    code: CODIGO_CONTA_DESATIVADA,
    message: MENSAGEM_CONTA_DESATIVADA,
  });
}

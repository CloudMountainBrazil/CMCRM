import { apiGet, apiPost } from "./client.js";
import type {
  LimitesDaPolitica,
  PoliticaDeSenhaDto,
  RequisitoDeSenhaDto,
} from "./password-policy.js";

/**
 * F4 do doc 17 (01/09/2026) — o que a TELA de senha precisa do servidor.
 *
 * `GET /auth/password-policy` responde com a senha ainda pendente (roda sob `SessaoPendenteGuard`,
 * não sob `JwtAuthGuard`): é justamente quem precisa dela. Sem essa exceção, o formulário de troca
 * obrigatória não conseguiria nem saber quantos caracteres pedir.
 *
 * Os REQUISITOS chegam avaliados contra a string vazia — a lista "antes de digitar". A partir daí
 * quem avalia é a própria tela, com `requisitosDaPolitica` do pacote `password-policy`: a MESMA
 * função que a rota usa para recusar. Não é uma cópia da regra no front; é a mesma função rodando
 * nos dois lugares, e quem RECUSA continua sendo o servidor.
 */
export interface RespostaDaPoliticaParaSenha {
  politica: PoliticaDeSenhaDto;
  limites: LimitesDaPolitica;
  requisitos: RequisitoDeSenhaDto[];
}

export function getPoliticaParaSenha(): Promise<RespostaDaPoliticaParaSenha> {
  return apiGet<RespostaDaPoliticaParaSenha>("/auth/password-policy");
}

/**
 * Troca a própria senha. Uma rota só para a troca voluntária e para a obrigatória — não há duas
 * telas nem dois caminhos, como não há nos outros dois produtos.
 *
 * A senha atual é exigida sempre, inclusive na obrigatória: quem chegou até aqui a tem (foi com
 * ela que entrou), e dispensá-la transformaria um token roubado numa tomada de conta.
 */
export function trocarSenha(senhaAtual: string, senhaNova: string): Promise<void> {
  return apiPost<void>("/auth/change-password", { senhaAtual, senhaNova });
}

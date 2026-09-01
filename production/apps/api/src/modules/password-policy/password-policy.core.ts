/**
 * F4 (01/09/2026) — o conteúdo deste arquivo MUDOU DE ENDEREÇO, não de significado.
 *
 * As regras da política de senha vivem agora em `packages/password-policy` (workspace), e este
 * arquivo é a mesma coisa vista do lado do servidor. O motivo da mudança está inteiro na F4: a
 * tela de troca de senha precisa acender os requisitos ENQUANTO a pessoa digita, com a MESMA
 * função que a rota usa para recusar (`requisitosDaPolitica`) — e o Vite serve `apps/web` como
 * raiz, sem alcançar `apps/api`. Um pacote do workspace é o único ponto que os dois lados
 * enxergam; uma cópia no front seria a primeira a divergir.
 *
 * O re-export existe para que os importadores da F3 (`password-policy.service.ts`,
 * `users-teams.service.ts`) continuem apontando para onde sempre apontaram. Importar daqui ou de
 * `password-policy` é a mesma coisa, e código novo pode fazer qualquer um dos dois.
 */
export {
  POLITICA_PADRAO,
  LIMITES_DA_POLITICA,
  requisitosDaPolitica,
  violacoesDaPolitica,
  senhaCumprePolitica,
  mensagemDeViolacao,
  senhaExpirada,
  normalizarPolitica,
} from "password-policy";
export type { PoliticaDeSenha, RequisitoDeSenha } from "password-policy";

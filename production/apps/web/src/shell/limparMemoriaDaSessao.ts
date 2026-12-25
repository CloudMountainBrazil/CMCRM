import { esquecerPedidosEmAndamento } from "../api/client.js";
import { esquecerPrevias } from "../pages/opportunities/previa.js";
import { esquecerMeuDiaAntecipado } from "../pages/today/preCarga.js";
import { definirModoDeBloqueio, sinalizarLicencaVerificada } from "../shared/licenca.js";
import { definirUsuarioDaSessao } from "../shared/permissao.js";

/**
 * A saída navega sem recarregar a página, então o que os módulos guardam da sessão tem de ser
 * apagado aqui. Guarda nova em memória de módulo entra nesta lista.
 */
export function limparMemoriaDaSessao(): void {
  esquecerPedidosEmAndamento();
  esquecerMeuDiaAntecipado();
  esquecerPrevias();
  definirUsuarioDaSessao(null);
  definirModoDeBloqueio(null);
  sinalizarLicencaVerificada();
}

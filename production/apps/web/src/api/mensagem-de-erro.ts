/**
 * A frase que a pessoa lê quando uma chamada falha: o que houve e o que fazer. Fica aqui, e só
 * aqui, para nenhuma tela mostrar "POST /companies -> 500".
 */
const EM_INGLES =
  /^(internal server error|bad request|bad gateway|service unavailable|gateway time-?out|forbidden( resource)?|unauthorized|not found|conflict|payload too large|too many requests)$/i;

export function mensagemDeErro(metodo: string, status: number, doServidor?: string): string {
  const acao = metodo === "GET" ? "carregar" : "salvar";
  // Frase escrita pelo produto (4xx) passa; 5xx e textos padrão do servidor não.
  if (doServidor && status < 500 && !EM_INGLES.test(doServidor)) return doServidor;
  if (status === 0)
    return `Não foi possível ${acao}: sem conexão com o servidor. Confira a rede e tente de novo.`;
  if (status === 401) return "Sua sessão expirou. Entre de novo.";
  if (status === 403) return "Seu perfil não permite esta ação.";
  if (status === 404) return "O registro não foi encontrado. Atualize a tela.";
  if (status === 413) return "O arquivo é grande demais. Envie um menor.";
  if (status === 429) return "Muitas tentativas seguidas. Aguarde um minuto e tente de novo.";
  if (status >= 500)
    return `Não foi possível ${acao}: o servidor falhou. Tente de novo; se repetir, use Reportar problema.`;
  return `Não foi possível ${acao}. Confira os dados e tente de novo.`;
}

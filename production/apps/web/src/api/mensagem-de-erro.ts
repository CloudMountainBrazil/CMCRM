/**
 * A frase que a pessoa lê quando uma chamada falha: o que houve e o que fazer. Fica aqui, e só
 * aqui, para nenhuma tela mostrar "POST /companies -> 500".
 */
const EM_INGLES =
  /^(internal server error|bad request|bad gateway|service unavailable|gateway time-?out|forbidden( resource)?|unauthorized|not found|conflict|payload too large|too many requests)$/i;

/** Endereço, pilha ou erro de biblioteca: nada disso vai à tela. */
const DETALHE_INTERNO = [
  /:\/\/|localhost|\.ts\.net/,
  /\b\d{1,3}(\.\d{1,3}){3}\b/,
  /[a-z]:\d{2,5}\b/,
  /\bE(CONN|NOTFOUND|TIMEDOUT|AI_AGAIN|PIPE)/,
  /Error\b|fetch failed|getaddrinfo|\.[jt]s:\d/,
];
const temDetalhe = (texto: string) => DETALHE_INTERNO.some((r) => r.test(texto));

/**
 * 502, 503 e 504: a frase escrita pelo produto diz o que fazer e passa. O parêntese com detalhe
 * técnico sai; se ainda sobrar detalhe, a frase inteira fica de fora.
 */
function fraseDoProduto(status: number, doServidor: string): string | undefined {
  if (status < 502 || status > 504) return undefined;
  const frase = doServidor.replace(/ \([^()]*\)/g, (p) => (temDetalhe(p) ? "" : p));
  if (EM_INGLES.test(frase) || frase === "Erro interno do servidor") return undefined;
  return temDetalhe(frase) ? undefined : frase;
}

export function mensagemDeErro(metodo: string, status: number, doServidor?: string): string {
  const acao = metodo === "GET" ? "carregar" : "salvar";
  // Frase escrita pelo produto passa em 4xx e em 502–504; o 500 e os textos padrão não.
  if (doServidor && status < 500 && !EM_INGLES.test(doServidor)) return doServidor;
  const doProduto = doServidor && fraseDoProduto(status, doServidor);
  if (doProduto) return doProduto;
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

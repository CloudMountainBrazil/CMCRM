import { ApiError, SEM_RESPOSTA_DO_SERVIDOR } from "../api/client.js";
import {
  bloqueioDeLicencaDoErro,
  TITULO_ACESSO_SUSPENSO,
  verificacaoDeLicencaIndisponivelDoErro,
} from "./licenca.js";

/** 503 de verificação de licença (fail-closed): não é falha da tela nem falta de permissão. */
const FRASE_LICENCA_INDISPONIVEL =
  "Não foi possível verificar a licença da instalação agora. Tente de novo em instantes.";

/**
 * **A voz do produto, em código** (Fase 8 do doc 19).
 *
 * O inventário desta fase encontrou ~600 strings de interface e ~145 formas distintas de
 * dizer as mesmas coisas. Duas famílias respondiam por quase metade da divergência: a
 * mensagem de "não consegui carregar" (35 literais distintos para 36 ocorrências — quase
 * uma forma nova por lugar) e a de "não consegui fazer" (46 verbos, três prefixos).
 *
 * A regra não é um documento que alguém precisa lembrar de seguir; são estas duas funções.
 * Quem escrever uma tela nova e chamar `mensagemDeCarregamento` acerta a voz sem saber que
 * existe uma regra — que é a única forma de convergência que sobrevive a dez fases.
 *
 * **A regra, em uma linha cada:**
 *
 *  - carregar: `Não foi possível carregar <artigo> <objeto>.` — era 29 das 36 ocorrências
 *    (81%), e as outras 7 diziam "Erro ao carregar", "Não foi possível buscar", ou omitiam
 *    o objeto. Objeto SEMPRE nomeado: "as aprovações" diz o que faltou na tela; "os dados"
 *    não diz nada a quem está olhando três blocos.
 *  - agir: `Não foi possível <verbo> <objeto>.` — já era 149 de 153 (97%); o que divergia
 *    era o léxico (`Falha ao conectar`, `cadastrar` por `criar`, `alterar` por `salvar`).
 *
 * **Por que 403 tem texto próprio.** Antes desta fase, 42 das 44 rotas tratavam 403 igual a
 * 500: quem não tem a capability via "Forbidden resource" em vermelho, ou — pior — uma tela
 * vazia dizendo "Nenhum registro". Permissão negada não é falha do produto; é o recorte de
 * acesso funcionando, e a tela precisa dizer isso com outras palavras. É a mesma lição que o
 * §5.1.5 registrou ao deixar `analytics.forecast` fora de `blockErrors`.
 *
 * **Por que a mensagem do backend some no carregamento e fica na ação.** Num GET que falha, o
 * que o servidor diz ("Internal server error", "Forbidden resource") não ajuda ninguém a
 * decidir o que fazer, e às vezes vaza vocabulário interno — o §5.1.5 já tinha estabelecido
 * que a tela não vê a mensagem interna. Numa AÇÃO, ela costuma ser a regra de negócio que
 * explica a recusa ("acima do limite desta organização"), e apagá-la piora a tela. Por isso
 * `mensagemDeAcao` preserva o texto do backend e `mensagemDeCarregamento` não.
 */

/**
 * Falha ao **carregar** conteúdo. `objeto` entra com artigo e no plural que a tela usa —
 * "as aprovações", "o pipeline", "os relatórios" —, porque é assim que a frase fica legível
 * ("Não foi possível carregar as aprovações.").
 */
/**
 * "Você não tem acesso a os produtos" não é português. Como `objeto` já entra com artigo (é o
 * que faz "Não foi possível carregar as aprovações." ficar legível), a frase de permissão
 * precisa contrair a preposição: a+o=ao, a+os=aos, a+a=à, a+as=às. Uma fase de acabamento que
 * escreve a regra de voz do produto não pode publicar uma crase errada na própria regra.
 */
function comPreposicaoA(objeto: string): string {
  const contracoes: Array<[string, string]> = [
    ["os ", "aos "],
    ["as ", "às "],
    ["o ", "ao "],
    ["a ", "à "],
  ];
  for (const [artigo, contraido] of contracoes) {
    if (objeto.startsWith(artigo)) return contraido + objeto.slice(artigo.length);
  }
  return `a ${objeto}`;
}

export function mensagemDeCarregamento(erro: unknown, objeto: string): string {
  if (erro instanceof ApiError) {
    // QA F4 B-F4-005: o 403 do Bloqueio Total NÃO é falta de permissão — é a instalação
    // suspensa pelo CMSaaS. Dizer "você não tem acesso" faz a pessoa pedir perfil ao admin.
    if (bloqueioDeLicencaDoErro(erro) === "full_lockout") return `${TITULO_ACESSO_SUSPENSO}.`;
    if (verificacaoDeLicencaIndisponivelDoErro(erro)) return FRASE_LICENCA_INDISPONIVEL;
    if (erro.status === 403) return `Você não tem acesso ${comPreposicaoA(objeto)}.`;
    if (erro.status === SEM_RESPOSTA_DO_SERVIDOR) {
      return `Não foi possível falar com o servidor para carregar ${objeto}. Verifique a conexão e tente de novo.`;
    }
    /**
     * CMCRM-F4-012 (QA F4, 10/11/2026): 429 caía no genérico "Não foi possível carregar..."
     * — a mesma frase de uma falha qualquer, quando o backend já diz a causa real E o tempo
     * exato de espera (`RateLimitBucketStore`: "limite de requisições atingido (600 a cada
     * 60s) — tente novamente em Ns"). Diferente do resto desta função (mensagem do backend
     * não sobrevive ao carregamento, ver cabeçalho do arquivo): aqui ela É a informação que
     * decide o que fazer — esperar os N segundos —, não vocabulário interno a esconder.
     */
    if (erro.status === 429 && erro.message.trim().length > 0) return erro.message;
  }
  return `Não foi possível carregar ${objeto}.`;
}

/**
 * Falha ao **executar** o que a pessoa pediu. `acao` entra como verbo no infinitivo mais o
 * objeto — "salvar a empresa", "enviar o e-mail" —, porque a frase é "Não foi possível
 * salvar a empresa.".
 */
export function mensagemDeAcao(erro: unknown, acao: string): string {
  if (erro instanceof ApiError) {
    // QA F4 B-F4-003: 403 de licença não é perfil de acesso; diz o que de fato aconteceu.
    const bloqueio = bloqueioDeLicencaDoErro(erro);
    if (bloqueio === "read_only")
      return `Instalação em somente leitura pelo CMSaaS — não é possível ${acao}.`;
    if (bloqueio === "full_lockout") return `${TITULO_ACESSO_SUSPENSO}.`;
    if (verificacaoDeLicencaIndisponivelDoErro(erro)) return FRASE_LICENCA_INDISPONIVEL;
    if (erro.status === 403) return `Você não tem permissão para ${acao}.`;
    if (erro.status === SEM_RESPOSTA_DO_SERVIDOR) {
      return `Não foi possível falar com o servidor. Verifique a conexão e tente de novo.`;
    }
    // A mensagem do backend costuma ser a regra de negócio que explica a recusa; ver o
    // cabeçalho deste arquivo para por que ela sobrevive aqui e não no carregamento.
    if (erro.message.trim().length > 0) return erro.message;
  }
  return `Não foi possível ${acao}.`;
}

/**
 * Um bloco que **falhou ao ler** não pode afirmar que está vazio: ninguém sabe o que existe
 * do outro lado de uma leitura que não voltou. É a regra que a Fase 1 criou como
 * `canAssertEmpty()` para o Meu Dia (§5.1.5) e que esta fase estende ao resto do produto —
 * o inventário achou 8 telas mostrando o aviso de erro E o estado vazio no mesmo espaço, e
 * outras 9 mostrando só o estado vazio, sem aviso nenhum.
 */
export function podeAfirmarVazio(erro: unknown): boolean {
  return erro === null || erro === undefined;
}

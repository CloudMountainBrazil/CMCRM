/**
 * CMCRM-009 (QA F4, reteste R4, quinta rodada) — guarda estrutural para o mesmo defeito que já
 * voltou quatro vezes: cada rodada rotulava só o identificador técnico que o teste tinha visto
 * (nome de coluna, papel, ferramenta de agente, chave de JSON de gráfico) e outro ficava cru na
 * rodada seguinte. Em vez de continuar tratando por amostra, esta função varre o TEXTO
 * RENDERIZADO inteiro de uma tela e falha se encontrar a FORMA de um identificador técnico —
 * não uma lista de nomes proibidos, que sempre fica incompleta.
 *
 * snake_case: duas ou mais palavras minúsculas separadas por "_" (nome de coluna/enum de banco:
 * `updated_at`, `stage_id`, `org_admin`, `list_opportunity_activities`).
 * camelCase: letra minúscula seguida de maiúscula dentro da mesma palavra (chave de JSON/campo
 * de código: `topConcentration`, `actionType`).
 */
const SNAKE_CASE = /\b[a-z][a-z0-9]*_[a-z0-9_]*[a-z0-9]\b/g;
const CAMEL_CASE = /\b[a-z]+[A-Z][a-zA-Z0-9]*\b/g;

/**
 * Allowlist mínima: tokens que têm a FORMA de identificador técnico mas não são — hoje,
 * nenhum. Fica como array (não comentário morto) para o dia em que um rótulo pt-BR legítimo
 * colidir com a forma do regex; a exceção entra aqui, nomeada, não dentro do regex.
 */
const ALLOWLIST: readonly string[] = [];

export function findRawIdentifiers(renderedText: string): string[] {
  const found = new Set<string>();
  for (const match of renderedText.matchAll(SNAKE_CASE)) found.add(match[0]);
  for (const match of renderedText.matchAll(CAMEL_CASE)) found.add(match[0]);
  // eslint-disable-next-line sonarjs/no-empty-collection -- ALLOWLIST vazia de propósito hoje, ver comentário acima
  for (const allowed of ALLOWLIST) found.delete(allowed);
  return [...found];
}

/**
 * `container.textContent` concatena o texto de células/`<div>` vizinhas SEM espaço nenhum
 * entre elas (é assim que o DOM funciona — a quebra visual vem do layout, não de um
 * caractere) — medido ao rodar a guarda pela primeira vez: "Tabela"+"Registro" virava
 * "TabelaRegistro", uma falsa chave camelCase que não existe em nenhum lugar do código.
 * Esta função anda pelos nós de TEXTO de verdade e junta cada um com uma quebra de linha —
 * dá pro `\b` do regex ver a borda real entre dois elementos, igual veria a borda real entre
 * duas palavras digitadas em frases separadas.
 */
export function collectRenderedText(root: Node): string {
  const parts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent) parts.push(node.textContent);
  }
  return parts.join("\n");
}

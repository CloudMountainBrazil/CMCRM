/**
 * Encerramento sem abrir o que não abre (chave perdida ou registro danificado): o motivo é de lista
 * fechada, porque vai para o pedido e para a trilha, e a ressalva ao titular sai pronta daqui.
 */
export const MOTIVOS_DE_ENCERRAMENTO = {
  chave_perdida: "a chave que os protegia se perdeu e não tem como ser recuperada",
  registro_danificado: "o conteúdo gravado está danificado e não abre",
} as const;

export type MotivoDeEncerramento = keyof typeof MOTIVOS_DE_ENCERRAMENTO;

/**
 * Encerrar sem abrir pede a confirmação de perda quando falta chave no chaveiro e sempre que o motivo
 * é chave perdida: a chave errada recolocada com o mesmo identificador não aparece como falta.
 */
export const pedeConfirmacaoDePerda = (semChave: string[], motivo: MotivoDeEncerramento) =>
  semChave.length > 0 || motivo === "chave_perdida";

const PEDIDO = {
  esquecimento: "eliminação de dados",
  acesso: "acesso aos seus dados",
  portabilidade: "portabilidade dos seus dados",
} as const;

/** O texto que o administrador envia ao titular. Só contagens e lugares: nenhum dado pessoal. */
export function ressalvaAoTitular(input: {
  pedido: keyof typeof PEDIDO;
  em: string;
  /** Ausente ou texto livre (encerramento antigo): a ressalva não cita o motivo. */
  motivo?: string;
  lugares?: Record<string, number>;
}): string {
  const lugares = Object.entries(input.lugares ?? {});
  const total = lugares.reduce((soma, [, n]) => soma + n, 0);
  const data = new Date(input.em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const porque = Object.hasOwn(MOTIVOS_DE_ENCERRAMENTO, input.motivo ?? "")
    ? `, porque ${MOTIVOS_DE_ENCERRAMENTO[input.motivo as MotivoDeEncerramento]}`
    : "";
  const quantos = total > 0 ? `${total} registro(s)` : "alguns registros";
  const consequencia =
    input.pedido === "esquecimento"
      ? `${quantos} não puderam ser abertos${porque}. Eles não foram conferidos e ainda podem conter seu nome ou seu contato.`
      : `o arquivo que entregamos não traz ${quantos} que não puderam ser abertos${porque}.`;
  const lista = lugares.map(([lugar, n]) => `${lugar} (${n})`).join("; ");
  const onde = lista ? ` Onde estão: ${lista}.` : "";
  return `Sobre o seu pedido de ${PEDIDO[input.pedido]}, encerrado em ${data}: ${consequencia}${onde}`;
}

/**
 * Senha provisória (convite, redefinição pelo administrador, fundador e script do servidor): é a
 * que está com `must_change_password`. Vale por prazo curto e para UMA entrada; na primeira entrada
 * a troca é obrigatória. O prazo conta de `password_changed_at`, que é quando ela foi gravada.
 */
export const VALIDADE_DA_PROVISORIA_HORAS = 24;

export const MENSAGEM_PROVISORIA_SEM_VALOR =
  "Esta senha provisória venceu ou já foi usada. Peça outra a quem administra o CMCRM na sua " +
  "organização; se você é o administrador, peça a quem cuida do servidor.";

/** Fim da validade. Sem data de gravação a provisória já nasce vencida (fail-closed). */
export function fimDaProvisoria(gravadaEm: Date | string | null): Date {
  if (gravadaEm === null) return new Date(0);
  return new Date(new Date(gravadaEm).getTime() + VALIDADE_DA_PROVISORIA_HORAS * 60 * 60 * 1000);
}

export function provisoriaVencida(gravadaEm: Date | string | null): boolean {
  return fimDaProvisoria(gravadaEm).getTime() <= Date.now();
}

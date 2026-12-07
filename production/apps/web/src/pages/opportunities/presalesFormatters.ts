import { ApiError } from "../../api/client.js";
import { formatDecimalBR } from "../../shared/number.js";

/**
 * Formatadores puros da aba PreSales, extraídos de `PresalesPanel.tsx` para que
 * `PresalesTimelineAnimada.tsx` (F4 do doc 16 — timeline horizontal animada) os reuse sem criar
 * import circular entre os dois componentes.
 */

export function formatarTamanho(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatDecimalBR(bytes / 1024, 0)} KB`;
  return `${formatDecimalBR(bytes / (1024 * 1024), 1)} MB`;
}

export function formatarData(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** F5: duração legível. Segundos crus na tela do vendedor não são resposta. */
export function duracao(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined) return "—";
  const s = Math.max(0, segundos);
  const dias = Math.floor(s / 86400);
  const horas = Math.floor((s % 86400) / 3600);
  const minutos = Math.floor((s % 3600) / 60);
  if (dias > 0) return horas > 0 ? `${dias}d ${horas}h` : `${dias}d`;
  if (horas > 0) return minutos > 0 ? `${horas}h ${minutos}min` : `${horas}h`;
  return `${minutos}min`;
}

/**
 * F5 (D19): o prazo que o PreSales prometeu para a etapa que a demanda ainda deve.
 *
 * Vencido é `danger`, e não um texto cinza a mais: o vendedor precisa distinguir num relance a
 * demanda que está andando da que passou do prazo — é para isso que o prazo viaja.
 */
export function estadoDoPrazo(iso: string | null): { texto: string; vencido: boolean } | null {
  if (!iso) return null;
  const restante = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(restante)) return null;
  return restante < 0
    ? { texto: `vencido há ${duracao(Math.round(-restante / 1000))}`, vencido: true }
    : { texto: `faltam ${duracao(Math.round(restante / 1000))}`, vencido: false };
}

export function mensagemDeErro(erro: unknown): string {
  if (erro instanceof ApiError) return erro.message;
  return erro instanceof Error ? erro.message : String(erro);
}

import { graphRequest } from "./httpClient.js";

export interface DeltaPage<T> {
  items: T[];
  /** Presente enquanto houver mais páginas na mesma rodada de sync — seguir paginando. */
  nextLink?: string;
  /** Presente só na ÚLTIMA página de uma rodada — é o que deve ser persistido e reusado como
   * ponto de partida da PRÓXIMA sincronização incremental (equivalente ao `historyId` do Gmail,
   * mas como uma URL opaca inteira, não um ID curto — mecanismo PRÓPRIO do Graph, doc 06 §22
   * "delta"). */
  deltaLink?: string;
}

interface RawDeltaResponse<T> {
  value: T[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

/**
 * Doc 06 §22 "delta" — equivalente ao `history.list` incremental do Gmail (ADR 0008 §4.6/§7),
 * mas mecanismo próprio: em vez de um `historyId` numérico incremental que cresce a cada mudança,
 * o Graph devolve uma URL opaca (`@odata.deltaLink`) que já embute o estado da última
 * sincronização — a chamada seguinte é literalmente "fazer GET nessa URL", sem montar nenhum
 * parâmetro manualmente. PENDENTE de execução real: precisa de token real e de uma
 * `startUrl`/mailbox real (a primeira chamada de uma rodada de delta usa um `path` normal, ex.
 * `/me/mailFolders/inbox/messages/delta`; as chamadas seguintes usam o `deltaLink`/`nextLink`
 * devolvido, daí `graphRequest` aceitar `absoluteUrl`).
 */
export async function fetchDeltaPage<T>(accessToken: string, startUrlOrPath: string): Promise<DeltaPage<T>> {
  const isAbsolute = startUrlOrPath.startsWith("http");
  const response = await graphRequest<RawDeltaResponse<T>>(
    isAbsolute ? { accessToken, absoluteUrl: startUrlOrPath } : { accessToken, path: startUrlOrPath },
  );
  return {
    items: response.value,
    nextLink: response["@odata.nextLink"],
    deltaLink: response["@odata.deltaLink"],
  };
}

export type DeltaSyncStrategy = "incremental" | "full-resync";

/**
 * Doc 06 §22 "delta" (reconciliação após gap/erro — mesmo raciocínio de `decideSyncStrategy` no
 * Spike 8, `spike-08-google-workspace/src/gmail/reconciliation.ts`, reescrito aqui em vez de
 * importado porque o sinal de invalidação é conceitualmente diferente: o Gmail sinaliza
 * "historyId velho demais" com um 404 simples; o Graph sinaliza especificamente com
 * `410 Gone` + `error.code === "resyncRequired"` — um contrato HTTP distinto o bastante para não
 * valer a pena forçar o mesmo formato de entrada). Lógica pura, sem chamada de rede.
 */
export function decideDeltaSyncStrategy(input: { resyncRequired: boolean; consecutiveIncrementalFailures: number }): DeltaSyncStrategy {
  if (input.resyncRequired) return "full-resync";
  if (input.consecutiveIncrementalFailures >= 3) return "full-resync";
  return "incremental";
}

/**
 * Doc 06 §22 "delta" — detecta o sinal específico do Graph de deltaLink expirado/inválido
 * (`410 Gone`, `error.code === "resyncRequired"`, documentado pela Microsoft). Lógica pura,
 * testável sem nenhuma chamada real: recebe o status e o corpo já parseado do erro, não faz
 * parsing de rede aqui.
 */
export function isResyncRequiredError(statusCode: number, errorCode: string | undefined): boolean {
  return statusCode === 410 && errorCode === "resyncRequired";
}

export function mailDeltaPath(mailFolder: string = "inbox"): string {
  return `/me/mailFolders/${mailFolder}/messages/delta`;
}

export function calendarDeltaPath(calendarId: string = "primary"): string {
  return calendarId === "primary" ? "/me/calendarView/delta" : `/me/calendars/${calendarId}/calendarView/delta`;
}

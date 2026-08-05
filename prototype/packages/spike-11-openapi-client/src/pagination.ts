// Helper de paginação por cursor — também não gerado pelo codegen (a spec só tipa o shape de
// uma página; iterar por todas as páginas é lógica de cliente, escrita à mão aqui). Usado pelo
// endpoint desenhado GET /projects/{projectId}/pocs (presales-propostas.v1.yaml).
export interface CursorPage<T> {
  items: T[];
  next_cursor?: string | null;
}

export async function* paginateByCursor<T>(
  fetchPage: (cursor: string | undefined) => Promise<CursorPage<T>>
): AsyncGenerator<T> {
  let cursor: string | undefined;
  do {
    const page = await fetchPage(cursor);
    for (const item of page.items) yield item;
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
}

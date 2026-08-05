// Prova "pagination" (doc 06 §22). Nenhum endpoint real e vivo no ecossistema hoje implementa
// a paginação por cursor deste contrato (GET /pocs real do PreSales não pagina; o único
// endpoint paginado real do CMSaaS, /installations/:id/ai-usage, é staff-facing e não é
// chamado pelo CMCRM — ver openapi/cmsaas-governance.v1.yaml, cabeçalho). Testado contra um
// mock HTTP local com 3 páginas, forma real de paginação por cursor (não offset).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { paginateByCursor, type CursorPage } from "../src/pagination.js";

interface Poc {
  id: string;
  project_id: string;
  status: string;
  archived: boolean;
}

const ALL_POCS: Poc[] = Array.from({ length: 7 }, (_, i) => ({
  id: `poc-${i + 1}`,
  project_id: "proj-1",
  status: "in_progress",
  archived: false,
}));
const PAGE_SIZE = 3;

async function main() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const cursor = url.searchParams.get("cursor");
    const startIndex = cursor ? Number(cursor) : 0;
    const items = ALL_POCS.slice(startIndex, startIndex + PAGE_SIZE);
    const nextIndex = startIndex + PAGE_SIZE;
    const page: CursorPage<Poc> = {
      items,
      next_cursor: nextIndex < ALL_POCS.length ? String(nextIndex) : null,
    };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(page));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const fetchPage = async (cursor: string | undefined): Promise<CursorPage<Poc>> => {
      const qs = cursor ? `?cursor=${cursor}` : "";
      const res = await fetch(`http://127.0.0.1:${port}/projects/proj-1/pocs${qs}`);
      return (await res.json()) as CursorPage<Poc>;
    };

    const collected: Poc[] = [];
    for await (const poc of paginateByCursor(fetchPage)) collected.push(poc);

    console.log(`[prove-pagination] coletados ${collected.length} de ${ALL_POCS.length} POCs em páginas de ${PAGE_SIZE}`);
    if (collected.length !== ALL_POCS.length) throw new Error("paginação não coletou todos os itens");
    if (collected.map((p) => p.id).join(",") !== ALL_POCS.map((p) => p.id).join(",")) {
      throw new Error("ordem/itens divergentes após paginar");
    }
    console.log("[prove-pagination] OK — cursor navegado corretamente até next_cursor=null (mock local, documentado)");
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error("[prove-pagination] FALHOU:", err);
  process.exit(1);
});

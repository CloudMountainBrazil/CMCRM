import { defineConfig } from "vite";
import original from "./vite.config.ts";

/**
 * Config auxiliar, FORA do repositório, só para esta verificação manual (item C3 do roadmap,
 * Fase 1). Não é parte da entrega: a API real do dev (`cmcrm-dedicated-api`) só é alcançável de
 * fora do host via Caddy (`:443`), e o CORS do container (`WEB_ORIGIN=http://localhost:4273`)
 * não inclui a porta nova deste `vite` — mudar isso exigiria editar `.env` do container e
 * reiniciar o serviço, fora do mandato desta tarefa. Em vez disso, o proxy roda do lado do
 * Node (este processo), não do navegador: a página chama `/api` (mesma origem, sem CORS) e o
 * Vite repassa para `https://cmcrm-dev-01.tail7af88b.ts.net` por trás — CORS é regra de
 * navegador, não existe entre dois processos no mesmo host.
 */
export default defineConfig(async (env) => {
  const base = typeof original === "function" ? await original(env) : original;
  return {
    ...base,
    server: {
      ...base.server,
      proxy: {
        "/api": {
          target: "https://cmcrm-dev-01.tail7af88b.ts.net",
          changeOrigin: true,
          secure: true,
        },
      },
    },
  };
});

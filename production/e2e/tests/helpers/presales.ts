import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext } from "@playwright/test";

/**
 * O que a tela manda junto da ficha em `POST .../demands`. Arquivos sempre explícitos (lista vazia =
 * nenhum), uma chave por confirmação e a última sequência que a prévia mostrava (0 = nenhuma).
 */
export function confirmacaoDoEnvio(
  baseSequence = 0,
  documentIds: string[] = [],
  documentHashes: Record<string, string> = {},
) {
  return { documentIds, documentHashes, clientRequestId: randomUUID(), baseSequence };
}

/**
 * Anexa um arquivo à oportunidade pela rota do produto e espera ficar enviável (lido pelo worker e
 * liberado pelo antivírus). Devolve o id e o hash que a confirmação tem de repetir.
 */
export async function anexarArquivoEnviavel(
  request: APIRequestContext,
  apiBase: string,
  headers: Record<string, string>,
  opportunityId: string,
  nome: string,
  texto: string,
) {
  const envio = await request.post(`${apiBase}/documents`, {
    headers,
    multipart: {
      opportunityId,
      file: { name: nome, mimeType: "text/plain", buffer: Buffer.from(texto, "utf-8") },
    },
  });
  expect(envio.ok(), await envio.text()).toBeTruthy();
  const id = (await envio.json()).id as string;
  let doc = { status: "", scanVerdict: "", checksumSha256: "" };
  await expect
    .poll(
      async () => {
        const r = await request.get(`${apiBase}/documents/${id}`, { headers });
        doc = await r.json();
        return `${doc.status}/${doc.scanVerdict}`;
      },
      { timeout: 90_000, message: "o arquivo não ficou pronto para envio" },
    )
    .toBe("processado/clean");
  return { id, sha256: doc.checksumSha256 };
}

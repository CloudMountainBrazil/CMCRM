import { apiDelete, apiDownload, apiUpload } from "./client.js";

/** R4-3-006: foto privada de cadastro. O arquivo é conferido e recodificado no servidor. */
export type TipoComFoto = "person" | "company" | "economic-group";

export const FOTO_ACEITA = "image/jpeg,image/png,image/webp";

export async function carregarFoto(tipo: TipoComFoto, id: string): Promise<Blob | null> {
  const { blob } = await apiDownload(`/record-photos/${tipo}/${id}?size=thumb`);
  return blob.size > 0 ? blob : null;
}

export const conferirFoto = (arquivo: File) =>
  apiUpload<{ ok: boolean }>("/record-photos/check", arquivo);

export const enviarFoto = (tipo: TipoComFoto, id: string, arquivo: File) =>
  apiUpload<{ ok: boolean }>(`/record-photos/${tipo}/${id}`, arquivo);

export const removerFoto = (tipo: TipoComFoto, id: string) =>
  apiDelete<{ ok: boolean }>(`/record-photos/${tipo}/${id}`);

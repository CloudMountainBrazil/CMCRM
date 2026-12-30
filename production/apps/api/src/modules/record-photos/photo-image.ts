import { BadRequestException } from "@nestjs/common";
import sharp from "sharp";

export const FOTO_MAX_BYTES = 10 * 1024 * 1024;
const FORMATOS = new Set(["jpeg", "png", "webp"]);
const RECUSA = "a foto precisa ser uma imagem JPG, PNG ou WebP de até 10 MB";

/**
 * Confere o conteúdo (não o nome nem o tipo declarado) e RECODIFICA: o que se guarda são pixels
 * novos em JPEG, já na posição certa, sem EXIF, GPS ou perfil do aparelho.
 */
export async function prepararFoto(dados: Buffer): Promise<{ image: Buffer; thumb: Buffer }> {
  if (dados.length === 0 || dados.length > FOTO_MAX_BYTES) throw new BadRequestException(RECUSA);
  try {
    const abrir = () =>
      sharp(dados, { failOn: "error", limitInputPixels: 50_000_000, autoOrient: true });
    const { format } = await abrir().metadata();
    if (!format || !FORMATOS.has(format)) throw new BadRequestException(RECUSA);
    const jpeg = (largura: number, altura: number, fit: "inside" | "cover") =>
      abrir()
        .resize(largura, altura, { fit, withoutEnlargement: fit === "inside" })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 82 })
        .toBuffer();
    return { image: await jpeg(640, 640, "inside"), thumb: await jpeg(128, 128, "cover") };
  } catch {
    throw new BadRequestException(RECUSA);
  }
}

import "dotenv/config";
import { createFilesystemStorage, verifySignedUrl } from "../src/storage/filesystemStorage.js";

async function main() {
  const storage = createFilesystemStorage({
    root: process.env.FILESYSTEM_STORAGE_ROOT ?? "./data/storage",
    hmacSecret: process.env.SIGNED_URL_HMAC_SECRET ?? "prototipo",
  });
  const data = Buffer.from("%PDF-1.4 conteudo de teste real do spike 10", "latin1");
  const meta = await storage.putObject({ organizationId: "org-prove-1", key: "docs/teste.pdf", data, declaredMimeType: "application/pdf" });
  console.log("[prove-storage] meta:", JSON.stringify(meta, null, 2));

  const signed = await storage.getSignedUrl({ organizationId: "org-prove-1", key: "docs/teste.pdf", expiresInSeconds: 60 });
  console.log("[prove-storage] signed url:", signed.url);

  const url = new URL(signed.url);
  const expiresAtMs = Number(url.searchParams.get("expires"));
  const signature = url.searchParams.get("sig")!;
  const verification = verifySignedUrl(process.env.SIGNED_URL_HMAC_SECRET ?? "prototipo", {
    organizationId: "org-prove-1",
    key: "docs/teste.pdf",
    expiresAtMs,
    signature,
  });
  console.log("[prove-storage] verificacao da URL assinada:", verification);

  const tampered = verifySignedUrl(process.env.SIGNED_URL_HMAC_SECRET ?? "prototipo", {
    organizationId: "org-prove-1",
    key: "docs/OUTRO-arquivo.pdf",
    expiresAtMs,
    signature,
  });
  console.log("[prove-storage] verificacao de URL adulterada (deve falhar):", tampered);

  await storage.deleteObject({ organizationId: "org-prove-1", key: "docs/teste.pdf" });
  console.log("[prove-storage] objeto removido com sucesso");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { describe, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFilesystemStorage, verifySignedUrl, readStoredObject } from "../src/storage/filesystemStorage.js";

describe("filesystemStorage (StorageProvider real, sem credencial)", () => {
  it("grava, calcula checksum real e detecta MIME real - nao confia no declarado", async () => {
    const root = await mkdtemp(join(tmpdir(), "fs-storage-test-"));
    try {
      const storage = createFilesystemStorage({ root, hmacSecret: "segredo-teste" });
      const data = Buffer.from("%PDF-1.4 conteudo", "latin1");
      const meta = await storage.putObject({ organizationId: "org-a", key: "a.txt", data, declaredMimeType: "text/plain" });

      expect(meta.detectedMimeType).toBe("application/pdf");
      expect(meta.declaredMimeType).toBe("text/plain");
      expect(meta.sizeBytes).toBe(data.length);
      expect(meta.checksumSha256).toHaveLength(64);

      const read = await readStoredObject(root, "org-a", "a.txt");
      expect(read.equals(data)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("isola objetos por organizationId - recusa chave que escapa do tenant", async () => {
    const root = await mkdtemp(join(tmpdir(), "fs-storage-test-"));
    try {
      const storage = createFilesystemStorage({ root, hmacSecret: "segredo-teste" });
      await expect(
        storage.putObject({ organizationId: "org-a", key: "../org-b/secreto.txt", data: Buffer.from("x"), declaredMimeType: "text/plain" })
      ).rejects.toThrow(/fora do escopo do tenant/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("URL assinada: valida dentro do prazo, rejeita apos expirar e rejeita adulteracao", async () => {
    const secret = "segredo-teste";
    const root = await mkdtemp(join(tmpdir(), "fs-storage-test-"));
    try {
      const storage = createFilesystemStorage({ root, hmacSecret: secret });
      await storage.putObject({ organizationId: "org-a", key: "doc.pdf", data: Buffer.from("x"), declaredMimeType: "application/pdf" });

      const signed = await storage.getSignedUrl({ organizationId: "org-a", key: "doc.pdf", expiresInSeconds: 60 });
      const url = new URL(signed.url);
      const expiresAtMs = Number(url.searchParams.get("expires"));
      const signature = url.searchParams.get("sig")!;

      expect(verifySignedUrl(secret, { organizationId: "org-a", key: "doc.pdf", expiresAtMs, signature }).valid).toBe(true);
      expect(verifySignedUrl(secret, { organizationId: "org-a", key: "doc.pdf", expiresAtMs: Date.now() - 1000, signature }).valid).toBe(false);
      expect(verifySignedUrl(secret, { organizationId: "org-a", key: "outro.pdf", expiresAtMs, signature }).valid).toBe(false);
      expect(verifySignedUrl("segredo-errado", { organizationId: "org-a", key: "doc.pdf", expiresAtMs, signature }).valid).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("deleteObject remove o arquivo de verdade", async () => {
    const root = await mkdtemp(join(tmpdir(), "fs-storage-test-"));
    try {
      const storage = createFilesystemStorage({ root, hmacSecret: "segredo-teste" });
      await storage.putObject({ organizationId: "org-a", key: "temp.txt", data: Buffer.from("x"), declaredMimeType: "text/plain" });
      await storage.deleteObject({ organizationId: "org-a", key: "temp.txt" });
      await expect(readStoredObject(root, "org-a", "temp.txt")).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

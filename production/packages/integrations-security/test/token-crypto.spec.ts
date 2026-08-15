import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../src/token-crypto.js";

/**
 * Regressão de CMCRM-P3-018 (Fase 3, segurança — Baixo, achado do semgrep
 * `gcm-no-tag-length`): sem `authTagLength` fixo, `createDecipheriv` aceitava tag GCM
 * truncado (4-16 bytes), reduzindo a resistência a forja de 2^-128 para até 2^-32.
 *
 * Movido de apps/api/test/unit/token-crypto.spec.ts para junto do código na consolidação
 * (doc 18 §2 Fase 1, item 4) — mesmos 2 testes, comportamento idêntico.
 */
describe("token-crypto: authTagLength fixo (CMCRM-P3-018)", () => {
  beforeAll(() => {
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  });

  it("round-trip real: encryptSecret -> decryptSecret devolve o texto original", () => {
    const original = "refresh-token-sintetico-de-teste-1234567890";
    const encrypted = encryptSecret(original);
    expect(decryptSecret(encrypted)).toBe(original);
  });

  it("rejeita tag de autenticação GCM truncado em vez de aceitar silenciosamente", () => {
    const encrypted = encryptSecret("qualquer-segredo-sintetico");
    const [iv, authTagB64, ciphertext] = encrypted.split(":");
    const truncatedTag = Buffer.from(authTagB64, "base64").subarray(0, 4).toString("base64");
    const tampered = `${iv}:${truncatedTag}:${ciphertext}`;
    expect(() => decryptSecret(tampered)).toThrow(/tamanho inválido/i);
  });

  it("chave ausente: erro real explícito, nunca gera uma chave sintética silenciosa", () => {
    const original = process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;
    delete process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;
    try {
      expect(() => encryptSecret("x")).toThrow(/INTEGRATIONS_TOKEN_ENCRYPTION_KEY ausente/);
    } finally {
      process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY = original;
    }
  });

  it("chave com tamanho errado (não decodifica para 32 bytes): erro real, nunca trunca/preenche", () => {
    const original = process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY = randomBytes(16).toString("base64");
    try {
      expect(() => encryptSecret("x")).toThrow(/deve decodificar para 32 bytes/);
    } finally {
      process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY = original;
    }
  });

  it("formato inválido (sem os 3 componentes iv:authTag:ciphertext): erro real, nunca decifra parcial", () => {
    expect(() => decryptSecret("apenas-uma-parte")).toThrow(/Formato inválido/);
  });
});

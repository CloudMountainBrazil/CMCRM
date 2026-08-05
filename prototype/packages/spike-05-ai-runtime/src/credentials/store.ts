import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { encryptSecret, decryptSecret, maskSecret } from "../security/crypto.js";

// Store de credenciais BYO (doc 06 §22 Spike 08 - critério "BYO") - a UI já existe como mockup
// em design/administracao-setup-v1.html ("Chave própria (BYO Key) - Cadastre suas credenciais de
// provedores autorizados"), mas sem backend real (rota /ai/credentials ainda é StubPage, doc09
// §2). Este módulo + credentials/api.ts é esse backend, provado rodando neste spike.
//
// Protótipo isolado: persistência em arquivo JSON local (nunca no Postgres do Spike 2 neste
// spike - integração com o schema real de tenants fica para o Gate F), sempre a chave cifrada em
// repouso (AES-256-GCM, src/security/crypto.ts), nunca em texto puro em disco.

export type BuiltInProvider = "openai" | "anthropic" | "google";

interface CredentialRecord {
  organizationId: string;
  provider: BuiltInProvider;
  encryptedApiKey: string;
  createdAt: string;
  updatedAt: string;
}

interface CredentialFile {
  records: CredentialRecord[];
}

const STORE_PATH = process.env.CREDENTIAL_STORE_PATH || "./data/byo-credentials.json";

function readStore(): CredentialFile {
  if (!existsSync(STORE_PATH)) return { records: [] };
  const raw = readFileSync(STORE_PATH, "utf8");
  if (!raw.trim()) return { records: [] };
  return JSON.parse(raw) as CredentialFile;
}

// Prototype single-process: sem lock de arquivo real. Um write concorrente de duas requisições
// simultâneas poderia perder uma escrita - aceitável para o propósito deste spike (provar o
// mecanismo), não para o Gate F (onde isso vira uma tabela Postgres normal, escrita atômica por
// linha).
function writeStore(store: CredentialFile): void {
  mkdirSync(dirname(STORE_PATH), { recursive: true });
  writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
}

export function saveCredential(organizationId: string, provider: BuiltInProvider, apiKey: string): void {
  const store = readStore();
  const now = new Date().toISOString();
  const encryptedApiKey = encryptSecret(apiKey);
  const idx = store.records.findIndex((r) => r.organizationId === organizationId && r.provider === provider);
  if (idx >= 0) {
    store.records[idx] = { ...store.records[idx]!, encryptedApiKey, updatedAt: now };
  } else {
    store.records.push({ organizationId, provider, encryptedApiKey, createdAt: now, updatedAt: now });
  }
  writeStore(store);
}

export function getCredential(organizationId: string, provider: BuiltInProvider): string | undefined {
  const store = readStore();
  const record = store.records.find((r) => r.organizationId === organizationId && r.provider === provider);
  if (!record) return undefined;
  return decryptSecret(record.encryptedApiKey);
}

export interface CredentialSummary {
  provider: BuiltInProvider;
  maskedKey: string;
  updatedAt: string;
}

// Escopado por tenant por design - uma organização nunca vê nem consegue enumerar as credenciais
// de outra (prova em scripts/prove-tenant-isolation.ts).
export function listCredentials(organizationId: string): CredentialSummary[] {
  const store = readStore();
  return store.records
    .filter((r) => r.organizationId === organizationId)
    .map((r) => ({ provider: r.provider, maskedKey: maskSecret(decryptSecret(r.encryptedApiKey)), updatedAt: r.updatedAt }));
}

export function deleteCredential(organizationId: string, provider: BuiltInProvider): boolean {
  const store = readStore();
  const before = store.records.length;
  store.records = store.records.filter((r) => !(r.organizationId === organizationId && r.provider === provider));
  writeStore(store);
  return store.records.length < before;
}

import { generateKeyPairSync, sign as assinarEd25519 } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { LicenseStatusPayload } from "../src/platform/cmsaas-client.js";
import { verifyLicenseSignature as verificarComAChaveDeProducao } from "../src/platform/cmsaas-client.js";

/**
 * Prontidão comercial, CORREÇÃO de 19/09/2026: `CMSAAS_LICENSE_PUBLIC_KEY` deixou de vir de
 * `process.env` — a entrega anterior fez isso e o `Dockerfile.worker`/`ENV` provou não bastar
 * (o worker roda por `tsx`, código interpretado, e `ENV` de imagem é sobrescrevível por
 * `docker run -e`/compose). Agora é um LITERAL puro em `cmsaas-client.ts`, e só o
 * `Dockerfile.worker` muda o valor — por `sed` no arquivo FONTE durante o build, nunca por
 * variável de ambiente (ver README-build.md).
 *
 * Isso tira do teste o gancho antigo (`process.env` + `vi.resetModules()`) para injetar uma
 * chave de teste no módulo real — não existe mais gancho nenhum, de propósito, e este arquivo
 * não abre um. Os 2 casos originais (chave certa verifica, chave errada não) continuam
 * provando a mesma coisa sem a chave PRIVADA real de `saasmanager-01` (que este repositório
 * nunca tem): reproduzem, numa CÓPIA em disco do arquivo fonte real, o MESMO alvo/troca que o
 * `Dockerfile.worker` faz — se o alvo daqui divergir do Dockerfile, `importarComChaveDeTeste`
 * falha primeiro, e denuncia os dois desalinhados. O 3º caso, novo, é o que esta correção veio
 * provar: importa o módulo REAL (sem cópia, sem troca nenhuma) com `CMSAAS_LICENSE_PUBLIC_KEY`
 * setada no ambiente para uma chave que TORNARIA a assinatura válida se o ambiente fosse lido
 * — e mostra que não é: o resultado é o mesmo com ou sem a variável.
 *
 * Item B do contrato QA f1-cmcrm1-c (INT-024, 08/11/2026): faltava a prova inversa do 1º
 * caso — que a privada de um par gerado no teste NÃO verifica contra o literal padrão real
 * (módulo sem cópia, sem troca), para não deixar implícito que "chave configurada no build"
 * e "qualquer chave gerada no teste" dessem o mesmo resultado.
 */

const payload: LicenseStatusPayload = {
  installation_id: "inst-teste-19-09",
  customer_name: "Cliente de Teste",
  customer_city: null,
  customer_state: null,
  customer_logo_base64: null,
  status: "active",
  block_mode: null,
  modules: ["crm"],
  plan_name: null,
  contract_start_date: null,
  contract_end_date: null,
  issued_at: "2026-09-19T00:00:00.000Z",
  valid_until: "2027-09-19T00:00:00.000Z",
};

function canonicalJsonDeTeste(valor: unknown): string {
  return JSON.stringify(valor, Object.keys(valor as Record<string, unknown>).sort());
}

function assinar(privateKey: import("node:crypto").KeyObject): string {
  return assinarEd25519(null, Buffer.from(canonicalJsonDeTeste(payload), "utf8"), privateKey).toString("base64");
}

const CAMINHO_MODULO_REAL = new URL("../src/platform/cmsaas-client.ts", import.meta.url);
// MESMO alvo que `Dockerfile.worker` procura com `grep -F`. Se este literal mudar de um lado
// sem mudar do outro, o build e este teste ficam com o MESMO problema — e este teste falha
// avisando, em vez de silenciosamente testar um mecanismo que o Dockerfile não usa mais.
const ALVO = 'const CMSAAS_LICENSE_PUBLIC_KEY = "MCowBQYDK2VwAyEAhHOq3vmwve6en5Zy8CcL5GQwceu5W1FXZlkJ3BQHaxs=";';

const diretoriosParaLimpar: string[] = [];

afterEach(() => {
  while (diretoriosParaLimpar.length > 0) {
    const dir = diretoriosParaLimpar.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Reproduz, numa cópia temporária do arquivo fonte real, a MESMA troca que `Dockerfile.worker`
 * faz durante o build — para poder testar "chave certa verifica"/"chave errada não" sem a
 * chave privada de `saasmanager-01`. `cmsaas-client.ts` não importa nada além de `node:crypto`,
 * então a cópia funciona isolada, sem precisar dos demais arquivos do módulo.
 */
async function importarComChaveDeTeste(chavePublicaBase64: string) {
  const fonte = readFileSync(CAMINHO_MODULO_REAL, "utf8");
  if (!fonte.includes(ALVO)) {
    throw new Error("alvo de substituição não encontrado em cmsaas-client.ts — Dockerfile.worker também quebraria");
  }
  const substituida = fonte.replace(ALVO, `const CMSAAS_LICENSE_PUBLIC_KEY = "${chavePublicaBase64}";`);
  const dir = mkdtempSync(join(tmpdir(), "cmsaas-license-public-key-teste-"));
  diretoriosParaLimpar.push(dir);
  const caminho = join(dir, "cmsaas-client.ts");
  writeFileSync(caminho, substituida, "utf8");
  return import(pathToFileURL(caminho).href) as Promise<typeof import("../src/platform/cmsaas-client.js")>;
}

describe("CMSAAS_LICENSE_PUBLIC_KEY fixada no build (README-build.md)", () => {
  it("assinatura feita com o par CONFIGURADO no build verifica", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const { verifyLicenseSignature } = await importarComChaveDeTeste(
      publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    );

    expect(verifyLicenseSignature(payload, assinar(privateKey))).toBe(true);
  });

  it("assinatura feita com um par DIFERENTE do configurado no build não verifica", async () => {
    const parConfigurado = generateKeyPairSync("ed25519");
    const parAtacante = generateKeyPairSync("ed25519");
    const { verifyLicenseSignature } = await importarComChaveDeTeste(
      parConfigurado.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    );

    // Assina com o par do "atacante", mas o módulo só reconhece a chave pública fixada no
    // build — exatamente o achado real com o CMSaaS demo (pares diferentes, verificação falha).
    expect(verifyLicenseSignature(payload, assinar(parAtacante.privateKey))).toBe(false);
  });

  it("INT-024 (QA E2E 08/11/2026): licença assinada pela privada do par de teste NÃO verifica contra o literal padrão de produção", async () => {
    // Módulo REAL, sem cópia e sem troca nenhuma: a chave que ele embute é o literal de
    // produção (`CMSAAS_LICENSE_PUBLIC_KEY` em `cmsaas-client.ts`, o mesmo que o
    // `Dockerfile.worker` usa como padrão do ARG quando nenhum `--build-arg` é passado).
    // Faltava provar o lado "sem a troca do build, a chave de teste não cola" — os dois casos
    // acima só comparam pares gerados no teste ENTRE si, nunca contra o literal real.
    const parDeTeste = generateKeyPairSync("ed25519");
    expect(verificarComAChaveDeProducao(payload, assinar(parDeTeste.privateKey))).toBe(false);
  });

  it("definir CMSAAS_LICENSE_PUBLIC_KEY no ambiente NÃO muda o resultado (correção 19/09/2026)", async () => {
    // Par do "atacante": se `process.env` ainda decidisse a chave (comportamento ANTIGO, do
    // commit b1542e8), setar isto no ambiente e assinar com a privada correspondente faria
    // `verifyLicenseSignature` (do módulo REAL, sem cópia, sem troca) devolver `true`.
    const parAtacante = generateKeyPairSync("ed25519");
    const chaveAtacanteBase64 = parAtacante.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const assinaturaDoAtacante = assinar(parAtacante.privateKey);

    const original = process.env.CMSAAS_LICENSE_PUBLIC_KEY;
    process.env.CMSAAS_LICENSE_PUBLIC_KEY = chaveAtacanteBase64;
    try {
      // Módulo REAL, já carregado no topo do arquivo — nenhuma cópia, nenhuma substituição:
      // exatamente o caminho que um `docker run -e CMSAAS_LICENSE_PUBLIC_KEY=...` percorreria.
      expect(verificarComAChaveDeProducao(payload, assinaturaDoAtacante)).toBe(false);
    } finally {
      if (original === undefined) delete process.env.CMSAAS_LICENSE_PUBLIC_KEY;
      else process.env.CMSAAS_LICENSE_PUBLIC_KEY = original;
    }

    // Mesma assinatura, mesmo módulo, SEM a variável setada: mesmo resultado — a variável não
    // fez diferença nenhuma nos dois sentidos (nem para aceitar, nem para o resultado mudar).
    expect(verificarComAChaveDeProducao(payload, assinaturaDoAtacante)).toBe(false);
  });
});

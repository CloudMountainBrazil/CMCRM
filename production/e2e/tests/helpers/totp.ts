import { createHash, createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Doc 18 Fase 3, item 5 — cálculo real de código TOTP (RFC 6238, HMAC-SHA1, 6 dígitos, passo
 * de 30s — os defaults do Keycloak, confirmado lendo `infra/keycloak/scripts/bootstrap-
 * realm.ts`: nenhum `otpPolicy` customizado é setado na criação do realm). Implementado sem
 * dependência nova (`node:crypto` basta para RFC 4226/6238) — mesmo padrão de baixo-
 * dependência do resto do monorepo. Algoritmo verificado contra os 2 vetores de teste oficiais
 * do RFC 6238 Apêndice B antes de usar contra o Keycloak real.
 *
 * Único jeito de testar MFA de verdade: a memória `feedback_keycloak_totp_seed_via_api_nao_
 * funciona` já provou que semear uma credencial OTP pronta via `partialImport` não autentica
 * — só o segredo real, descoberto na tela de configuração do Keycloak, e usado para calcular
 * o código com este algoritmo, funciona.
 *
 * ⚠ Achado real explorando a tela de enrollment (Keycloak 26.4, doc 18 Fase 3): o campo
 * oculto `#totpSecret` do formulário `login-config-totp.ftl` carrega o segredo BRUTO (a
 * string alfanumérica que o Keycloak usa como chave HMAC — ex. "p3cCQHxbf9BoSdhE2Keo"), NÃO
 * a versão base32 mostrada ao humano no QR code/modo manual (`Base32.encode(secret.getBytes())`
 * internamente, só para compatibilidade com apps autenticadores). A memória antiga (registrada
 * numa versão anterior do Keycloak) descreve ler o texto do modo manual via
 * `#kc-totp-secret-key` — esse elemento não existe mais nesta versão; `#totpSecret` já traz o
 * valor pronto, sem precisar clicar em "Não foi possível ler o código QR?". Por isso a chave
 * HMAC aqui é a string bruta em bytes ASCII, sem decodificação base32 nenhuma — confirmado
 * empiricamente: só essa interpretação produz um código aceito pelo Keycloak real (a outra,
 * base32-decodificar a string, nem é possível — o segredo bruto contém caracteres fora do
 * alfabeto base32, como "0"/"9"/minúsculas fora de A-Z2-7).
 */
export function computeTotp(
  rawSecret: string | Buffer,
  timeMs: number = Date.now(),
  stepSeconds = 30,
  digits = 6,
): string {
  const key = Buffer.isBuffer(rawSecret) ? rawSecret : Buffer.from(rawSecret, "ascii");
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const hmac = createHmac("sha1", key).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return (binary % 10 ** digits).toString().padStart(digits, "0");
}

/**
 * O MESMO código TOTP não é aceito duas vezes. O Keycloak guarda o último contador consumido por
 * credencial e recusa a repetição — é proteção contra replay, e está certa.
 *
 * Isso vira problema no e2e quando **dois logins usam a mesma conta dentro da mesma janela de 30
 * segundos**: o segundo colhe "Código autenticador inválido" e o teste morre por timeout
 * esperando uma navegação que não vem. Apareceu quando `doc21-fase4-prontidao.spec.ts` (Fase 4 do
 * doc 21) passou a logar com a conta de `login.spec.ts`. É corrida, não falha fixa: cada spec
 * sozinho passa; os dois em sequência falham só quando caem na mesma janela.
 *
 * ⚠ O estado do último contador vai para o DISCO, e não para uma variável de módulo. A primeira
 * versão usava um `Map` no módulo e não funcionava: o Playwright reimporta o módulo do spec a
 * cada teste, então o `Map` nascia vazio toda vez. Medido com log — três execuções seguidas
 * imprimiram `ultimo=-`, e duas delas usaram o mesmo contador (`59580717`) e o mesmo código.
 * Um arquivo cobre os dois casos que a memória não cobria: testes diferentes no mesmo processo, e
 * execuções separadas do Playwright dentro da mesma janela.
 *
 * O nome do arquivo deriva de um hash do segredo, nunca do segredo — o caminho aparece em log de
 * erro e em listagem de diretório.
 */
function arquivoDoContador(rawSecret: string | Buffer): string {
  const digest = createHash("sha256")
    .update(Buffer.isBuffer(rawSecret) ? rawSecret : Buffer.from(rawSecret, "ascii"))
    .digest("hex")
    .slice(0, 16);
  return path.join(tmpdir(), `cmcrm-e2e-totp-${digest}`);
}

export async function codigoTotpInedito(
  rawSecret: string | Buffer,
  stepSeconds = 30,
): Promise<string> {
  const arquivo = arquivoDoContador(rawSecret);
  let ultimoContador = -1;
  try {
    ultimoContador = Number.parseInt(readFileSync(arquivo, "utf-8").trim(), 10);
    if (!Number.isFinite(ultimoContador)) ultimoContador = -1;
  } catch {
    // Primeira execução nesta máquina, ou arquivo removido — nada a evitar.
  }

  let contador = Math.floor(Date.now() / 1000 / stepSeconds);
  if (contador <= ultimoContador) {
    // +1s de folga na borda: o Keycloak valida contra o relógio DELE, e é exatamente na virada
    // que uma diferença de milissegundos entre as duas máquinas decide o resultado.
    const alvoMs = (ultimoContador + 1) * stepSeconds * 1000 + 1_000;
    await new Promise((resolver) => setTimeout(resolver, Math.max(0, alvoMs - Date.now())));
    contador = Math.floor(Date.now() / 1000 / stepSeconds);
  }

  try {
    writeFileSync(arquivo, String(contador));
  } catch {
    // Sem permissão de escrita no tmp: seguir em frente é melhor que derrubar o teste — o pior
    // caso volta a ser o comportamento antigo, que é o código repetido.
  }
  return computeTotp(rawSecret, contador * stepSeconds * 1000, stepSeconds);
}

/**
 * Doc 19 Fase 2 — o MESMO segredo TOTP existe em duas representações, e qual usar depende de
 * onde ele foi obtido. `mfa-totp.spec.ts` lê o campo oculto `#totpSecret` da tela de
 * configuração, que traz a string BRUTA (o comentário acima descreve o achado). Já um segredo
 * guardado num `.env` veio da outra ponta — do QR code ou do modo manual mostrado à pessoa —
 * e está em base32, que é o que os aplicativos autenticadores consomem.
 *
 * Provado contra o Keycloak real ao destravar o `login.spec.ts`: com `DEV_USER_OTP_SECRET`
 * tratado como bytes ASCII, o Keycloak responde "Código autenticador inválido"; decodificado
 * de base32, o mesmo segredo no mesmo instante autentica e chega ao App Shell. Não é uma das
 * duas interpretações que está certa — são dois formatos do mesmo segredo, e o chamador é
 * quem sabe qual tem em mãos.
 */
export function base32ToBytes(base32: string): Buffer {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const caractere of base32.replace(/=+$/, "").toUpperCase()) {
    const valor = alfabeto.indexOf(caractere);
    if (valor < 0)
      throw new Error(`caractere fora do alfabeto base32 no segredo TOTP: ${caractere}`);
    bits += valor.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

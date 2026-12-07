import { promises as dns } from "node:dns";
import { isIP } from "node:net";

/**
 * Fase 12 (doc 12), achado HIGH da revisão de segurança independente: sem isto, o handshake
 * IMAP/SMTP real (`custom-email-client.ts` em apps/api, `imap-sync.ts`/`digest-email.ts` em
 * infra/temporal) conectava a QUALQUER host:porta que o usuário autenticado informasse —
 * inclusive rede interna (192.168.x.x/10.x.x.x/loopback) e endpoints de metadata de nuvem
 * (169.254.169.254), com mensagens de erro (host não encontrado/conexão recusada/timeout)
 * diferenciadas o bastante para funcionar como oráculo de varredura de porta. Resolve o
 * hostname UMA VEZ e devolve o IP já validado — quem chama deve conectar a ESSE IP (nunca ao
 * hostname de novo), para não abrir uma janela de DNS rebinding entre a validação e a conexão
 * real (o registro DNS podendo mudar entre as duas chamadas).
 *
 * Consolidado num pacote de workspace compartilhado (doc 18 §2 Fase 1, item 4) — antes vivia
 * duplicado, byte a byte (só formatação divergia), em `apps/api` e `infra/temporal`. Os dois
 * processos continuam independentemente deployáveis: cada um consome via `dist/` compilado
 * deste pacote (mesmo padrão já usado por `db`), não por link direto de fonte.
 */
export class UnsafeHostError extends Error {}

// As faixas abaixo SAO o controle de seguranca (bloqueio de rede interna/CGNAT/metadata de
// nuvem no host-guard de SSRF descrito acima) — nao sao endpoint hardcoded que deveria vir
// de config; desligar sonarjs/no-hardcoded-ip so aqui, nao no arquivo/projeto inteiro.
/* eslint-disable sonarjs/no-hardcoded-ip */
const PRIVATE_IPV4_RANGES: [string, number][] = [
  ["0.0.0.0", 8], // "esta rede"
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (inclui metadata de nuvem 169.254.169.254)
  ["172.16.0.0", 12], // RFC 1918
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
];
/* eslint-enable sonarjs/no-hardcoded-ip */

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function isPrivateIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return PRIVATE_IPV4_RANGES.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

/**
 * A-C-04: `URL.hostname` devolve IPv6 entre colchetes (`[::1]`); `isIP` só reconhece o literal
 * sem eles. Tira UM par de colchetes das pontas (nada mais: `[[::1]]` segue inválido).
 */
function semColchetes(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

/**
 * Expande um IPv6 válido (já aprovado por `isIP`) em 8 grupos de 16 bits. Aceita `::` e o
 * sufixo IPv4 pontuado (`::ffff:127.0.0.1`). Sem ZoneId (`%eth0` é removido antes).
 */
function ipv6ToGroups(ip: string): number[] {
  let text = ip.toLowerCase().split("%")[0] ?? "";
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (isIP(tail) === 4) {
    const [a, b, c, d] = tail.split(".").map(Number) as [number, number, number, number];
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", rest] = text.split("::");
  const headGroups = head === "" ? [] : head.split(":");
  const restGroups = rest === undefined || rest === "" ? [] : rest.split(":");
  const zeros = rest === undefined ? 0 : 8 - headGroups.length - restGroups.length;
  return [...headGroups, ...Array<string>(zeros).fill("0"), ...restGroups].map((g) =>
    parseInt(g, 16),
  );
}

function isPrivateIpv6(ip: string): boolean {
  const g = ipv6ToGroups(ip);
  if (g.length !== 8) return true; // forma inesperada: nunca público por omissão.
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const high = g0 | g1 | g2 | g3 | g4; // 80 bits de zeros nos prefixos "::" / "::1" / mapeado / compatível
  const v4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
  if (high === 0) {
    if (g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true; // :: e ::1
    // ::ffff:a.b.c.d (mapeado, inclusive a forma hex ::ffff:7f00:1 que `URL` produz) e
    // ::a.b.c.d (compatível, obsoleto): reaplica a checagem v4 sobre os 32 bits finais.
    if (g5 === 0xffff || g5 === 0) return isPrivateIpv4(v4);
  }
  // 64:ff9b::/96 (NAT64): o IPv4 embutido é o destino real.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
    return isPrivateIpv4(v4);
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (obsoleto)
  return false;
}

function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true; // não é IP reconhecível — nunca tratar como público por omissão.
}

/**
 * CMCRM-F4-009 (achado da F4): recusa no CADASTRO da regra de automação, não só na execução
 * — mas só quando `hostname` já É um literal de IP (`127.0.0.1`, `169.254.169.254`...), nunca
 * quando é um nome de domínio. Resolver o nome agora e usar o resultado para decidir seria
 * reabrir exatamente a janela de DNS rebinding que `resolvePublicHost` existe para evitar
 * (comentário acima): o registro podia apontar para IP público no cadastro e para rede
 * interna na execução. Sem resolução nenhuma, não há o que rebindar — e o cadastro cru com
 * IP interno (o caso mais comum visto na revisão) já fica fora antes de a regra ser salva.
 * A revalidação real continua inteira em `resolvePublicHost`, a cada execução.
 */
export function rejectLiteralUnsafeHost(hostname: string): void {
  const host = semColchetes(hostname);
  if (isIP(host) !== 0 && isPrivateIp(host)) {
    throw new UnsafeHostError("host não permitido (endereço de rede interna ou reservado).");
  }
}

/**
 * Resolve `hostname` e devolve o primeiro endereço PÚBLICO real, ou lança `UnsafeHostError`.
 * Se `hostname` já for um literal de IP, valida direto (sem consulta DNS).
 */
export async function resolvePublicHost(rawHostname: string): Promise<string> {
  const hostname = semColchetes(rawHostname);
  const literalVersion = isIP(hostname);
  if (literalVersion !== 0) {
    if (isPrivateIp(hostname))
      throw new UnsafeHostError("host não permitido (endereço de rede interna ou reservado).");
    return hostname;
  }

  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new UnsafeHostError("host não encontrado — verifique o endereço do servidor.");
  }
  if (addresses.length === 0)
    throw new UnsafeHostError("host não encontrado — verifique o endereço do servidor.");

  const publicAddress = addresses.find((a) => !isPrivateIp(a.address));
  if (!publicAddress)
    throw new UnsafeHostError("host não permitido (endereço de rede interna ou reservado).");
  return publicAddress.address;
}

import { promises as dns } from "node:dns";
import { isIP } from "node:net";

/**
 * Fase 12 (doc 12), achado HIGH da revisão de segurança independente: sem isto, o handshake
 * IMAP/SMTP real (`custom-email-client.ts`/`imap-sync.ts`) conectava a QUALQUER host:porta que
 * o usuário autenticado informasse — inclusive rede interna (192.168.x.x/10.x.x.x/loopback) e
 * endpoints de metadata de nuvem (169.254.169.254), com mensagens de erro (host não
 * encontrado/conexão recusada/timeout) diferenciadas o bastante para funcionar como oráculo de
 * varredura de porta. Resolve o hostname UMA VEZ e devolve o IP já validado — quem chama deve
 * conectar a ESSE IP (nunca ao hostname de novo), para não abrir uma janela de DNS rebinding
 * entre a validação e a conexão real (o registro DNS podendo mudar entre as duas chamadas).
 */
export class UnsafeHostError extends Error {}

// As faixas abaixo SAO o controle de seguranca (bloqueio de rede interna/CGNAT/metadata de
// nuvem no host-guard de SSRF descrito acima) — nao sao endpoint hardcoded que deveria vir
// de config; desligar sonarjs/no-hardcoded-ip so aqui, nao no arquivo/projeto inteiro.
/* eslint-disable sonarjs/no-hardcoded-ip */
const PRIVATE_IPV4_RANGES: [string, number][] = [
  ["0.0.0.0", 8], // "esta rede"
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // CGNAT (RFC 6598)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local — inclui metadata de nuvem (169.254.169.254)
  ["172.16.0.0", 12], // RFC 1918
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
];
/* eslint-enable sonarjs/no-hardcoded-ip */

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function isPrivateIpv4(ip: string): boolean {
  const ipInt = ipv4ToInt(ip);
  return PRIVATE_IPV4_RANGES.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (ipInt & mask) === (ipv4ToInt(base) & mask);
  });
}

/** IPv6: loopback (::1), link-local (fe80::/10 — inclui equivalente de metadata), site-local/ULA (fc00::/7) e mapeado-IPv4 (::ffff:a.b.c.d, reaplica a checagem v4). */
function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    return isIP(mapped) === 4 ? isPrivateIpv4(mapped) : false;
  }
  const firstGroup = normalized.split(":")[0] ?? "";
  const firstGroupValue = parseInt(firstGroup || "0", 16);
  if (
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb")
  )
    return true; // fe80::/10
  if (firstGroupValue >= 0xfc00 && firstGroupValue <= 0xfdff) return true; // fc00::/7 (ULA)
  return false;
}

function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true; // não reconhecido como IP válido — trata como inseguro por padrão (fail-closed).
}

/**
 * Resolve `hostname` e devolve um IP público real — lança `UnsafeHostError` (mensagem genérica,
 * sem detalhe de rede interna) se o literal já for um IP privado/reservado, ou se TODOS os IPs
 * resolvidos forem privados/reservados. Se o DNS devolver uma MISTURA de IPs públicos e
 * privados, usa o primeiro público (comportamento real de qualquer cliente de rede — não é
 * uma lacuna introduzida aqui).
 */
export async function resolvePublicHost(hostname: string): Promise<string> {
  const literalVersion = isIP(hostname);
  if (literalVersion !== 0) {
    if (isPrivateIp(hostname))
      throw new UnsafeHostError("host não permitido (endereço de rede interna ou reservado).");
    return hostname;
  }

  let addresses: { address: string }[];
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

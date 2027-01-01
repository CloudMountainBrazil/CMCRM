import { presalesBaseUrl } from "./presales-pair.js";

/** Endereço que só vale dentro de uma rede: IP privado, loopback, nome sem domínio ou `.local`. */
function hostInterno(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h.includes(":")) return h === "::1" || /^(fc|fd|fe80|::ffff:)/.test(h);
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (ip) {
    const a = Number(ip[1]);
    const b = Number(ip[2]);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  return !h.includes(".") || /\.(local|localhost|lan|internal|home\.arpa)\.?$/.test(h);
}

/**
 * O "Abrir no CMPCP" que chega do par. Endereço de rede interna é trocado pelo endereço público
 * configurado do par (mesmo caminho); sem um, não há link. Só `http`/`https`.
 */
export function linkDoPar(
  link: string | null | undefined,
  base: string = presalesBaseUrl(),
): string | null {
  if (!link) return null;
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!hostInterno(url.hostname)) return link;
    const publico = new URL(base);
    if (hostInterno(publico.hostname)) return null;
    return `${publico.origin}${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

import { isIP } from "node:net";

/**
 * F3 do CMIaM, bloco F — `trustProxy` por LISTA FECHADA de IPs e CIDRs (CMIaM f2-fecho:
 * "trustProxy por lista fechada").
 *
 * Por que lista, e não `true`: com `trustProxy: true` o Fastify acredita em QUALQUER
 * `X-Forwarded-For`, e quem conecta direto à API forja o IP que quiser — e com ele o limite por IP
 * de login, o teto global e a trilha de auditoria. Com a lista, o Fastify só desconta os saltos
 * cujo endereço de socket está na lista, e `request.ip` é o primeiro endereço NÃO confiável lido
 * da direita do `X-Forwarded-For`. O nginx do compose ACRESCENTA o endereço de quem o chamou
 * (`$proxy_add_x_forwarded_for`), então o valor que um cliente forja fica à esquerda e é ignorado.
 *
 * Aceita IPv4, IPv6 e CIDR, separados por vírgula. Recusa o que abriria a porta: `true`, `*`, número
 * de saltos e qualquer rede `/0`. Vazio ou ausente = sem proxy confiável (o comportamento de antes).
 */
export function parseTrustedProxies(raw: string | undefined): string[] | false {
  const itens = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (itens.length === 0) return false;

  for (const item of itens) {
    const [endereco, prefixo, resto] = item.split("/");
    const familia = isIP(endereco ?? "");
    if (!familia || resto !== undefined) {
      throw new Error(
        `TRUSTED_PROXIES: '${item}' não é IP nem CIDR. Use uma lista fechada de IPs/CIDRs (nada de true, '*' ou número de saltos).`,
      );
    }
    if (prefixo !== undefined) {
      const n = Number(prefixo);
      const max = familia === 4 ? 32 : 128;
      if (!/^\d+$/.test(prefixo) || n > max) {
        throw new Error(`TRUSTED_PROXIES: prefixo inválido em '${item}'.`);
      }
      if (n === 0) {
        throw new Error(`TRUSTED_PROXIES: '${item}' confia em qualquer endereço; recusado.`);
      }
    }
  }
  return itens;
}

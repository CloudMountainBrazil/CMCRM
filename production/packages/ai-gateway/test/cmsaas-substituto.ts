/**
 * CMSaaS SUBSTITUÍDO (contrato de 30/12/2026): responde o teto e a consulta por chave, e entrega
 * ao `paga` só a chamada tarifada. Nenhuma IA é chamada.
 */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });

export interface Substituto {
  tetoUsd?: number;
  ptax?: number | null;
  /** Sobrepõe a resposta de `POST /ai-proxy/quote`. */
  quote?: (corpo: Record<string, unknown>) => Response;
  /** Resposta de `GET /ai-proxy/operations/:chave?view=outcome`; sem ela, nada legível. */
  desfecho?: (chave: string) => Record<string, unknown> | null;
}

export function comTeto(paga: (...a: never[]) => unknown, o: Substituto = {}): Fetch {
  let n = 0;
  return async (url, init) => {
    const u = String(url);
    if (u.endsWith("/api/ai-proxy/quote")) {
      const corpo = JSON.parse(String(init!.body)) as Record<string, unknown>;
      if (o.quote) return o.quote(corpo);
      n += 1;
      const ptax = o.ptax === undefined ? 5 : o.ptax;
      return json({
        success: true,
        available: true,
        quote_id: `aiq_${n}`,
        max_billed_cost_usd: o.tetoUsd ?? 0.5,
        brl_reference: ptax === null ? null : { ptax_rate: ptax },
      });
    }
    const m = /\/api\/ai-proxy\/operations\/([^?]+)\?view=outcome$/.exec(u);
    if (m) return json(o.desfecho?.(decodeURIComponent(m[1]!)) ?? {});
    return (paga as unknown as Fetch)(url, init);
  };
}

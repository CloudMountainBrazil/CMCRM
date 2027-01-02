/**
 * CRM-CADEIA — "linha do tempo do negócio" da oportunidade (decisão do dono, 14/12/2026, letra A).
 *
 * Constrói, a partir das linhas de `audit_log` da oportunidade, das propostas e das aprovações dela, só
 * os marcos que o vendedor e o pré-vendas entendem: criação (inclusive pelo Pré-vendas), proposta
 * enviada, aprovações, aceite ou recusa do cliente, ganho ou perda, troca de responsável e de etapa.
 * Nada de nome de coluna, id, tabela, tipo de operação nem valor antigo/novo de campo técnico: quem
 * quer a trilha completa é o Administrador (`GET /audit-log`, que segue como estava).
 *
 * É função pura (linhas -> marcos) para a regra poder ser testada sem banco.
 */

export interface LinhaDeAuditoria {
  id: string;
  createdAt: Date | string;
  actorName: string | null;
  entityTable: string;
  entityId?: string | null;
  action: string;
  changes: unknown;
}

export type TipoDeMarco =
  | "criada"
  | "etapa"
  | "ganha"
  | "perdida"
  | "reaberta"
  | "responsavel"
  | "proposta_criada"
  | "proposta_enviada"
  | "proposta_aceita"
  | "proposta_recusada"
  | "proposta_descartada"
  | "proposta_arquivada"
  | "aprovacao_pedida"
  | "aprovacao_concedida"
  | "aprovacao_negada"
  | "aprovacao_escalada"
  | "cancelamento_pedido"
  | "cancelamento_aprovado"
  | "cancelamento_recusado"
  | "demanda_encerrada";

export interface MarcoDoNegocio {
  id: string;
  at: string;
  kind: TipoDeMarco;
  title: string;
  detail: string | null;
  actorName: string | null;
}

export interface NomesParaOMarco {
  stageName: (id: string | null | undefined) => string | null;
  userName: (id: string | null | undefined) => string | null;
  /** Textos do pedido de cancelamento: a trilha não os guarda, vêm da própria linha. */
  cancelamento?: (id: string) => { motivo: string | null; nota: string | null } | undefined;
}

type Obj = Record<string, unknown>;

function lado(changes: unknown, qual: "old" | "new"): Obj | null {
  if (!changes || typeof changes !== "object") return null;
  const v = (changes as Obj)[qual];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const mudou = (a: Obj | null, b: Obj | null, k: string): boolean =>
  JSON.stringify(a?.[k] ?? null) !== JSON.stringify(b?.[k] ?? null);

/** Origens que significam "veio do Pré-vendas / CMPCP" (valor gravado em `opportunities.origin`). */
const ORIGEM_PRESALES = /^(presales|pre-sales|pre_sales|cmpcp)$/i;

const MOEDA = new Intl.NumberFormat("pt-BR", { style: "decimal", maximumFractionDigits: 2 });
function dinheiro(valor: unknown, moeda: unknown): string | null {
  const n = typeof valor === "string" ? Number(valor) : typeof valor === "number" ? valor : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const m = typeof moeda === "string" && moeda ? moeda : "BRL";
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: m,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${m} ${MOEDA.format(n)}`;
  }
}

export function marcosDoNegocio(
  linhas: readonly LinhaDeAuditoria[],
  nomes: NomesParaOMarco,
): MarcoDoNegocio[] {
  const saida: MarcoDoNegocio[] = [];
  for (const l of linhas) {
    const at = new Date(l.createdAt).toISOString();
    const ator = l.actorName;
    const push = (kind: TipoDeMarco, title: string, detail: string | null = null, sufixo = "") =>
      saida.push({ id: `${l.id}${sufixo}`, at, kind, title, detail, actorName: ator });
    const antes = lado(l.changes, "old");
    const depois = lado(l.changes, "new");

    if (l.entityTable === "opportunities") {
      if (l.action === "insert" && depois) {
        const origem = str(depois.origin);
        push(
          "criada",
          origem && ORIGEM_PRESALES.test(origem)
            ? "Oportunidade criada pelo CMPCP"
            : "Oportunidade criada",
          nomes.userName(str(depois.owner_user_id)) &&
            `Responsável: ${nomes.userName(str(depois.owner_user_id))}`,
        );
      } else if (l.action === "update" && antes && depois) {
        if (mudou(antes, depois, "status")) {
          const status = str(depois.status);
          const motivo = str(depois.outcome_reason);
          if (status === "ganha") push("ganha", "Oportunidade marcada como ganha", null, ":status");
          else if (status === "perdida")
            push(
              "perdida",
              "Oportunidade marcada como perdida",
              motivo && `Motivo: ${motivo}`,
              ":status",
            );
          else if (status === "aberta" && (antes.status === "ganha" || antes.status === "perdida"))
            push("reaberta", "Oportunidade reaberta", null, ":status");
        }
        if (mudou(antes, depois, "stage_id")) {
          const de = nomes.stageName(str(antes.stage_id));
          const para = nomes.stageName(str(depois.stage_id));
          if (para)
            push("etapa", `Mudou para a etapa ${para}`, de && `Etapa anterior: ${de}`, ":etapa");
        }
        if (mudou(antes, depois, "owner_user_id")) {
          const de = nomes.userName(str(antes.owner_user_id));
          const para = nomes.userName(str(depois.owner_user_id));
          push(
            "responsavel",
            para ? `Responsável passou a ser ${para}` : "Oportunidade ficou sem responsável",
            de && `Responsável anterior: ${de}`,
            ":dono",
          );
        }
        if (mudou(antes, depois, "presales_user_id") && str(depois.presales_user_id)) {
          const para = nomes.userName(str(depois.presales_user_id));
          if (para) push("responsavel", `Pré-vendas responsável: ${para}`, null, ":presales");
        }
      }
    } else if (l.entityTable === "proposals") {
      const versao = depois?.version ?? antes?.version;
      const rotulo = typeof versao === "number" ? `Proposta v${versao}` : "Proposta";
      if (l.action === "insert" && depois) {
        push(
          "proposta_criada",
          str(depois.origin) === "presales" ? `${rotulo} elaborada pelo CMPCP` : `${rotulo} criada`,
        );
      } else if (l.action === "update" && antes && depois) {
        if (mudou(antes, depois, "status")) {
          const status = str(depois.status);
          if (status === "enviada")
            push(
              "proposta_enviada",
              // Proposta do CMPCP é entregue ao CRM; ninguém a enviou ao cliente.
              str(depois.origin) === "presales"
                ? `${rotulo} entregue pelo CMPCP`
                : `${rotulo} enviada ao cliente`,
              // R2-07: proposta do CMPCP com total 0 pode ser "sem preço"; não anuncia zero.
              str(depois.origin) === "presales" && Number(depois.total_value) === 0
                ? null
                : dinheiro(depois.total_value, depois.currency),
              ":status",
            );
          else if (status === "aceita")
            push("proposta_aceita", `${rotulo} aceita pelo cliente`, null, ":status");
          else if (status === "recusada")
            push("proposta_recusada", `${rotulo} recusada pelo cliente`, null, ":status");
        }
        if (!antes.presales_discarded_at && depois.presales_discarded_at)
          push("proposta_descartada", `${rotulo} descartada`, null, ":descarte");
        if (!antes.archived_at && depois.archived_at)
          push("proposta_arquivada", `${rotulo} arquivada`, null, ":arquivo");
      }
    } else if (l.entityTable === "presales_demand_cancellations") {
      const textos = nomes.cancelamento?.(l.entityId ?? "");
      const motivo = textos?.motivo ? `Motivo: ${textos.motivo}` : null;
      if (l.action === "insert" && depois) {
        push("cancelamento_pedido", "Cancelamento da demanda pedido", motivo);
      } else if (l.action === "update" && antes && depois) {
        const status = str(depois.status);
        if (mudou(antes, depois, "status") && (status === "aprovado" || status === "recusado")) {
          push(
            `cancelamento_${status}`,
            `Cancelamento da demanda ${status}`,
            textos?.nota ? `Observação: ${textos.nota}` : null,
            ":status",
          );
        }
        if (!antes.acknowledged_at && depois.acknowledged_at) {
          push("demanda_encerrada", "Demanda encerrada", motivo, ":fim");
        }
      }
    } else if (l.entityTable === "approvals") {
      if (l.action === "insert") {
        push("aprovacao_pedida", "Aprovação solicitada");
      } else if (l.action === "update" && antes && depois) {
        if (mudou(antes, depois, "status")) {
          const status = str(depois.status);
          if (status === "aprovada")
            push("aprovacao_concedida", "Aprovação concedida", null, ":status");
          else if (status === "rejeitada")
            push("aprovacao_negada", "Aprovação recusada", null, ":status");
        }
        if (!antes.escalated_at && depois.escalated_at)
          push("aprovacao_escalada", "Aprovação encaminhada ao nível seguinte", null, ":escalada");
      }
    }
  }
  return saida.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? 1 : -1));
}

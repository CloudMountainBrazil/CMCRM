import { createHash } from "node:crypto";
import type { Aviso } from "./fonte.js";

/** Perfil da empresa: o que ela vende, onde e com que antecedência. */
export interface Perfil {
  ufs: string[];
  modalities: number[];
  terms: string[];
  exclude: string[];
  minHours: number;
  /** Cria o lead sozinho quando a aderência é alta; desligado, tudo passa por uma pessoa. */
  automatic: boolean;
  ownerId: string;
  /** Portais estaduais ligados por esta organização. */
  fontes?: string[];
}

export type Grupo = "lead" | "revisao" | "radar" | "arquivo";

export interface Aderencia {
  score: number;
  points: { object: number; items: number; region: number; deadline: number };
  group: Grupo;
  term: string | null;
  /** Itens que atendem ao perfil, cada um com o termo que o fez entrar. */
  applicable: { numero: number; termo: string }[];
  totalItems: number;
  /** Soma só do que é conhecido na parte aderente; nunca o orçamento global. */
  adherentBudget: { valor: number | null; semValor: number };
  reasons: string[];
  eligible: boolean;
}

export const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

const clean = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** Palavra ou expressão inteira: "camera" não casa com "microcameras". */
function hit(s: string, terms: string[]) {
  const hay = ` ${clean(s)} `;
  return terms.find((t) => clean(t).length > 0 && hay.includes(` ${clean(t)} `));
}
const INDIVISIVEL = ["lote unico", "preco global", "julgamento global", "indivisivel"];

export function band(score: number): Grupo {
  if (score >= 85) return "lead";
  if (score >= 65) return "revisao";
  return score >= 40 ? "radar" : "arquivo";
}

export function assess(n: Aviso, p: Perfil, now = new Date()): Aderencia {
  const term = hit(n.objeto, p.terms);
  const veto = hit(n.objeto, p.exclude);
  const itens = n.itens.flatMap((i) => {
    const termo = hit(i.descricao, p.terms);
    return termo && !hit(i.descricao, p.exclude) ? [{ item: i, termo }] : [];
  });
  const covered = p.modalities.includes(n.modalidade) && p.ufs.includes(n.uf);
  const suspended = n.situacao === "suspensa";
  const hours = n.encerramento ? (Date.parse(n.encerramento) - now.getTime()) / 3600000 : null;
  const late = hours !== null && hours < p.minHours;
  const vetoed = !!veto && !itens.length;
  const uncertain = hours === null || !Number.isFinite(hours) || n.itens.length === 0;
  const partial = itens.length > 0 && itens.length < n.itens.length;
  const whole = partial && !!hit(n.objeto, INDIVISIVEL);

  const points = {
    object: term && !veto ? 45 : 0,
    items: itens.length ? 25 : 0,
    region: covered ? 20 : 0,
    deadline: hours !== null && !late ? 10 : 0,
  };
  const score = points.object + points.items + points.region + points.deadline;
  const dead = n.situacao === "revogada" || n.situacao === "anulada";
  const blocked = dead || !covered || late || vetoed;

  let group = band(score);
  if (suspended && !dead && covered && !vetoed)
    // Suspensa nunca se descarta: fica acompanhada até a reabertura.
    group = group === "arquivo" ? "arquivo" : "radar";
  else if (blocked) group = "arquivo";
  else if (uncertain || (!points.object && points.items) || (whole && score >= 40))
    group = "revisao";
  else if (group === "lead" && (!p.automatic || !points.items || !points.object)) group = "revisao";

  const reasons: string[] = [];
  if (term && !veto) reasons.push(`Objeto cita "${term}"`);
  if (itens.length) reasons.push(`${itens.length} de ${n.itens.length} itens atendem ao perfil`);
  else if (term) reasons.push("Nenhum item confirma o termo do objeto");
  if (n.situacao === "suspensa") reasons.push("Suspensa pelo órgão: acompanhando a reabertura");
  if (dead) reasons.push("Revogada ou anulada pelo órgão");
  if (!covered) reasons.push("Estado ou modalidade fora do perfil");
  if (veto) reasons.push(`Exclusão no objeto: ${veto}`);
  if (late) reasons.push("Prazo insuficiente");
  if (hours === null) reasons.push("Sem prazo de proposta informado");
  if (!n.itens.length) reasons.push("Sem itens publicados");
  if (partial) reasons.push("Item aderente em compra mista");
  if (whole) reasons.push("Julgamento pode ser indivisível: confira se dá para atender só parte");
  if (!p.automatic) reasons.push("Aceite manual");

  const known = itens.filter((i) => i.item.orcamento.valor !== null);
  return {
    score,
    points,
    group,
    term: term ?? null,
    applicable: itens.map((i) => ({ numero: i.item.numero, termo: i.termo })),
    totalItems: n.itens.length,
    adherentBudget: {
      valor: known.length
        ? Math.round(known.reduce((s, i) => s + (i.item.orcamento.valor ?? 0), 0) * 100) / 100
        : null,
      semValor: itens.length - known.length,
    },
    reasons,
    eligible: !blocked && !suspended,
  };
}

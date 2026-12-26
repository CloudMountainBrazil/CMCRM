/**
 * O casador ÚNICO do esquecimento: a prévia, a troca e a conferência usam a mesma regra.
 *
 * E-mail e telefone do titular saem sempre. NOME só sai inteiro, delimitado e sem sinal de que seja
 * de outra pessoa: na dúvida NÃO troca, e a ocorrência é contada para alguém decidir.
 */
export const REMOVED_MARK = "[removido]";

export interface SubjectIdentifiers {
  emails?: readonly (string | null | undefined)[];
  phones?: readonly (string | null | undefined)[];
  /** Nomes completos a trocar (um nome de uma palavra só é ignorado). */
  names?: readonly (string | null | undefined)[];
  /** Nomes que NÃO se trocam (há outro cadastro igual ou maior): cada citação é só contada. */
  doubtNames?: readonly (string | null | undefined)[];
  /** E-mails e telefones que outro cadastro ativo também tem: não se trocam, só se contam. */
  doubtEmails?: readonly (string | null | undefined)[];
  doubtPhones?: readonly (string | null | undefined)[];
}

/** Escapa tudo que não é letra/dígito: em ARE, `\` + caractere não alfanumérico é literal. */
const esc = (s: string): string => s.replace(/[^\p{L}\p{N}]/gu, "\\$&");
/** Em RegExp com `u`, só os caracteres de sintaxe aceitam `\`. */
const escJs = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

const nameWords = (raw: string | null | undefined): string[] | null => {
  const words = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  return words.length < 2 || words.join("").length < 5 ? null : words;
};

export const namePattern = (words: readonly string[]): string =>
  `(?<![[:alnum:]])${words.map(esc).join("\\s+")}(?![[:alnum:]])`;

function contactPatterns(ids: SubjectIdentifiers): string[] {
  const out = new Set<string>();
  for (const raw of ids.emails ?? []) {
    const e = raw?.trim();
    if (!e || !e.includes("@")) continue;
    out.add(`(?<![[:alnum:]._%+-])${esc(e)}(?![[:alnum:]_%+-]|\\.[[:alnum:]])`);
  }
  for (const raw of ids.phones ?? []) {
    let d = (raw ?? "").replace(/\D/g, "");
    if (d.length < 8) continue;
    if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
    const digits = d.split("").join("[ .()-]{0,2}");
    // "(" antes do DDD (sem prefixo 55) entra no padrão; ")" final só é consumido quando o "("
    // inicial foi (caso "(11 98765-4321)"), para não deixar "(" nem ")" órfão. O 2º padrão é o
    // anterior, intacto: o conjunto mascarado nunca fica mais estreito.
    out.add(`(?<![[:digit:]])\\(${digits}\\)(?![[:digit:]])`);
    out.add(`(?<![[:digit:]])\\(?(\\+?55[ .()-]{0,2})?${digits}(?![[:digit:]])`);
  }
  return [...out];
}

/**
 * Vazio, ramal curto e e-mail sem "@" não apontam para uma pessoa só: nunca viram critério, nem
 * para apagar conversa, nem para trocar texto, nem para tratar um homônimo como o próprio titular.
 */
export const identificaContato = (tipo: "email" | "telefone", valor: string): boolean =>
  contactPatterns(tipo === "email" ? { emails: [valor] } : { phones: [valor] }).length > 0;

/** Padrões (sintaxe do Postgres) do que se TROCA. */
export function buildSubjectPatterns(ids: SubjectIdentifiers): string[] {
  const names = (ids.names ?? []).map(nameWords).filter((w) => w !== null);
  return [...new Set([...contactPatterns(ids), ...names.map(namePattern)])];
}

/** O mesmo padrão do Postgres em RegExp do JavaScript. */
const toJs = (pattern: string): RegExp =>
  new RegExp(
    pattern
      .replace(/\[:alnum:\]/g, "\\p{L}\\p{N}")
      .replace(/\[:digit:\]/g, "0-9")
      .replace(/\\([^\p{L}\p{N}\\^$.*+?()[\]{}|/])/gu, "$1"),
    "giu",
  );

/** Palavra capitalizada que costuma vir ANTES do nome sem fazer parte dele. */
const ANTES_DO_NOME = new Set(
  (
    "a o e ao à com para de do da sr sra srta dr dra prof profa oi olá ola prezado prezada caro cara " +
    "cliente contato ligar falar reunião reuniao call enviar retornar responder avisar confirmar " +
    "agendar cobrar conversa conversar visita visitar almoço almoco proposta encontro email e-mail " +
    "telefonar whatsapp mensagem"
  ).split(" "),
);
/** Palavra que, DEPOIS do nome escrito sem maiúsculas normais, não é sobrenome. */
const DEPOIS_DO_NOME = new Set(
  (
    "a o e as os ou ao à às com sem para por pelo pela sobre no na nos nas em que foi é vai não nao " +
    "sim disse pediu quer hoje amanhã amanha ontem"
  ).split(" "),
);

/** A palavra (ou "Palavra de") colada antes do nome, na mesma linha, que pareça parte dele. */
function nomeAntes(before: string, tudoMinusculo: boolean): string {
  const palavras = before.slice(before.lastIndexOf("\n") + 1).split(/[ \t\u00a0]+/);
  const ultima = palavras.pop() ?? "";
  // Texto terminado em espaço deixa a última posição vazia; senão o nome está colado no que veio antes.
  if (ultima !== "") {
    const hifen = /[-'’]$/.test(ultima) && /\p{L}/u.test(ultima.slice(-2, -1));
    return hifen ? ultima : "";
  }
  let palavra = palavras.pop() ?? "";
  let conector = "";
  if (["de", "da", "do", "das", "dos"].includes(palavra)) {
    conector = `${palavra} `;
    palavra = palavras.pop() ?? "";
  }
  const limpa = palavra.replace(/^[^\p{L}]+/u, "");
  // Nome todo em minúsculas ("ana maria silva"): o prenome também vem assim, e a maiúscula não decide.
  const forma = tudoMinusculo ? /^\p{L}[\p{L}'’-]*$/u : /^\p{Lu}[\p{L}'’-]*$/u;
  const baixa = limpa.toLowerCase();
  if (!forma.test(limpa) || ANTES_DO_NOME.has(baixa)) return "";
  if (tudoMinusculo && DEPOIS_DO_NOME.has(baixa)) return "";
  return `${limpa} ${conector}`;
}

/** A ocorrência pode ser um pedaço do nome de OUTRA pessoa? */
export function ocorrenciaDuvidosa(
  text: string,
  start: number,
  match: string,
): { duvida: boolean; forma: string } {
  const before = text.slice(Math.max(0, start - 60), start);
  const after = text.slice(start + match.length, start + match.length + 60);
  const normal =
    match !== match.toUpperCase() &&
    match.split(/\s+/).some((w) => w.length > 0 && w[0] !== w[0]!.toLowerCase());

  let depois = "";
  const colado = /^[-'’]\p{L}[\p{L}'’-]*/u.exec(after);
  if (colado) depois = colado[0];
  else {
    const prox = /^[ \t\u00a0]+(?:(?:de|da|do|das|dos)[ \t]+)?(\p{L}[\p{L}'’-]*)/iu.exec(after);
    if (prox) {
      const palavra = prox[1]!;
      const maiuscula = palavra[0] !== palavra[0]!.toLowerCase();
      if (normal ? maiuscula : !DEPOIS_DO_NOME.has(palavra.toLowerCase())) depois = prox[0];
    }
  }

  const antes = nomeAntes(before, match === match.toLowerCase());
  return { duvida: depois !== "" || antes !== "", forma: `${antes}${match}${depois}`.trim() };
}

export interface Applied {
  value: unknown;
  hits: number;
  doubts: number;
  /** Quantas das dúvidas são e-mail ou telefone compartilhado. */
  shared: number;
  formas: string[];
}

export interface Matcher {
  /** Padrões do Postgres para pré-selecionar as linhas (troca e dúvida). */
  sqlPatterns: string[];
  apply(value: unknown): Applied;
}

export function buildMatcher(ids: SubjectIdentifiers): Matcher {
  const contacts = contactPatterns(ids).map(toJs);
  const pick = (list: SubjectIdentifiers["names"]) =>
    (list ?? []).map(nameWords).filter((w) => w !== null);
  const names = pick(ids.names);
  const doubtNames = pick(ids.doubtNames);
  const sharedPatterns = contactPatterns({ emails: ids.doubtEmails, phones: ids.doubtPhones });
  // Um só RegExp: os padrões do mesmo telefone se sobrepõem e a ocorrência conta uma vez.
  const shared =
    sharedPatterns.length > 0
      ? new RegExp(sharedPatterns.map((p) => toJs(p).source).join("|"), "giu")
      : null;
  const nameRe = (words: string[]) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${words.map(escJs).join("\\s+")}(?![\\p{L}\\p{N}])`, "giu");
  const res = [
    ...names.map((w) => ({ re: nameRe(w), sempreDuvida: false })),
    ...doubtNames.map((w) => ({ re: nameRe(w), sempreDuvida: true })),
  ];
  return {
    sqlPatterns: [
      ...new Set([
        ...contactPatterns(ids),
        ...sharedPatterns,
        ...[...names, ...doubtNames].map(namePattern),
      ]),
    ],
    apply(value) {
      let hits = 0;
      let doubts = 0;
      let compartilhados = 0;
      const formas: string[] = [];
      const text = (v: string): string => {
        let out = v;
        for (const re of contacts) out = out.replace(re, () => (hits++, REMOVED_MARK));
        const n = shared ? (out.match(shared)?.length ?? 0) : 0;
        compartilhados += n;
        doubts += n;
        for (const { re, sempreDuvida } of res) {
          out = out.replace(re, (match: string, ...args: unknown[]) => {
            const { duvida, forma } = ocorrenciaDuvidosa(
              args[args.length - 1] as string,
              args[args.length - 2] as number,
              match,
            );
            if (sempreDuvida || duvida) {
              doubts++;
              if (duvida) formas.push(forma);
              return match;
            }
            hits++;
            return REMOVED_MARK;
          });
        }
        return out;
      };
      const walk = (v: unknown): unknown => {
        if (typeof v === "string") return text(v);
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === "object")
          return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
        return v;
      };
      const trocado = walk(value);
      return { value: trocado, hits, doubts, shared: compartilhados, formas };
    },
  };
}

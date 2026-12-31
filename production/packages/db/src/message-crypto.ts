import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";
import { withTenant } from "./tenant-context.js";

/**
 * Cifra em repouso das conversas das oportunidades (R11-03).
 *
 * `MESSAGE_ENCRYPTION_KEYS="v2:<base64 de 32 bytes>,v1:<base64>"`: a PRIMEIRA cifra, todas
 * decifram. Girar é pôr a nova na frente e manter as antigas enquanto houver mensagem delas.
 * A chave é própria (nunca a dos tokens de integração) e de cada organização sai uma derivada
 * (HKDF); organização, coluna, linha e versão entram como dado autenticado (o texto de uma linha
 * copiado para outra não abre). O servidor decifra para quem
 * tem acesso: não é cifra ponta a ponta.
 *
 * `cifra_chave` nula = texto gravado antes desta cifra: é lido como está.
 */
export type ColunaCifrada =
  | "opportunity_messages.body"
  | "opportunity_message_threads.preview"
  | "team_letters.envelope"
  | "supplier_events.body";

export class ChaveDeMensagensError extends Error {
  constructor(motivo: string) {
    super(`cifra das mensagens indisponível: ${motivo}`);
    this.name = "ChaveDeMensagensError";
  }
}

/** Uma linha que não abre (chave retirada, conteúdo trocado). Falta de chave no ambiente não é isto. */
export class TextoIlegivelError extends ChaveDeMensagensError {}

/** O que a tela e os arquivos mostram no lugar de um texto que não abre. */
export const TEXTO_ILEGIVEL = "[registro ilegível: o texto não pôde ser aberto]";

function chaves(): Array<{ id: string; chave: Buffer }> {
  const bruto = process.env.MESSAGE_ENCRYPTION_KEYS?.trim();
  if (!bruto) throw new ChaveDeMensagensError("MESSAGE_ENCRYPTION_KEYS ausente");
  return bruto.split(",").map((par) => {
    const [id, base64] = par.trim().split(":");
    const chave = Buffer.from(base64 ?? "", "base64");
    if (!id || !/^[a-z0-9_-]{1,32}$/i.test(id) || chave.length !== 32) {
      // Nunca repete o valor recebido: é segredo.
      throw new ChaveDeMensagensError("formato inválido (versao:base64 de 32 bytes)");
    }
    if (base64 === process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY) {
      throw new ChaveDeMensagensError("não pode ser a chave dos tokens de integração");
    }
    return { id, chave };
  });
}

const derivada = (mestra: Buffer, organizationId: string): Buffer =>
  Buffer.from(hkdfSync("sha256", mestra, organizationId, "cmcrm-mensagens", 32));

/** `linha` é o `id` da linha que guarda o texto. */
const vinculo = (
  organizationId: string,
  coluna: ColunaCifrada,
  linha: string,
  chaveId: string,
): Buffer => Buffer.from(`${organizationId}|${coluna}|${linha.toLowerCase()}|${chaveId}`);

export function cifrarTexto(
  organizationId: string,
  coluna: ColunaCifrada,
  linha: string,
  texto: string,
): { valor: string; chave: string } {
  const [ativa] = chaves();
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", derivada(ativa!.chave, organizationId), iv);
  cifra.setAAD(vinculo(organizationId, coluna, linha, ativa!.id));
  const corpo = Buffer.concat([cifra.update(texto, "utf8"), cifra.final()]);
  const valor = Buffer.concat([iv, cifra.getAuthTag(), corpo]).toString("base64");
  return { valor, chave: ativa!.id };
}

/** Falha de chave, de organização ou de conteúdo vira erro: o texto cifrado nunca é devolvido. */
export function decifrarTexto(
  organizationId: string,
  coluna: ColunaCifrada,
  linha: string,
  valor: string | null,
  chaveId: string | null,
): string | null {
  if (valor === null || chaveId === null) return valor;
  const achada = chaves().find((c) => c.id === chaveId);
  if (!achada) throw new TextoIlegivelError("versão de chave desconhecida");
  const bruto = Buffer.from(valor, "base64");
  try {
    const d = createDecipheriv(
      "aes-256-gcm",
      derivada(achada.chave, organizationId),
      bruto.subarray(0, 12),
      // Sem isto a verificação aceitaria uma etiqueta encurtada.
      { authTagLength: 16 },
    );
    d.setAAD(vinculo(organizationId, coluna, linha, chaveId));
    d.setAuthTag(bruto.subarray(12, 28));
    return Buffer.concat([d.update(bruto.subarray(28)), d.final()]).toString("utf8");
  } catch {
    throw new TextoIlegivelError("conteúdo não confere com a chave");
  }
}

/** Leitura linha a linha: a que não abre sai marcada e não derruba as outras. */
export function lerTexto(
  organizationId: string,
  coluna: ColunaCifrada,
  linha: string,
  valor: string | null,
  chaveId: string | null,
): { texto: string | null; ilegivel: boolean } {
  try {
    return {
      texto: decifrarTexto(organizationId, coluna, linha, valor, chaveId),
      ilegivel: false,
    };
  } catch (erro) {
    if (!(erro instanceof TextoIlegivelError)) throw erro;
    return { texto: TEXTO_ILEGIVEL, ilegivel: true };
  }
}

/** Colunas cifradas: onde fica o texto, onde fica a versão da chave. */
export const COLUNAS_CIFRADAS = [
  { table: "opportunity_messages", column: "body", coluna: "opportunity_messages.body" },
  {
    table: "opportunity_message_threads",
    column: "last_message_preview",
    coluna: "opportunity_message_threads.preview",
  },
  { table: "team_letters", column: "envelope", coluna: "team_letters.envelope" },
] as const;

/** Texto cifrado dentro de um JSON: o campo, e ao lado dele a versão da chave. */
export const CAMPOS_CIFRADOS = [
  {
    table: "supplier_events",
    column: "proposal",
    campo: "body",
    marca: "bodyKey",
    coluna: "supplier_events.body",
  },
] as const;

export const campoCifrado = (table: string, column: string) =>
  CAMPOS_CIFRADOS.find((c) => c.table === table && c.column === column);

type Json = Record<string, unknown>;

/** O JSON como vai para o banco. O que já tem a marca da chave não é cifrado de novo. */
export function fecharCampo<T extends object>(
  organizationId: string,
  table: string,
  linha: string,
  json: T,
): T {
  let saida = json as Json;
  for (const c of CAMPOS_CIFRADOS) {
    const texto = saida[c.campo];
    if (c.table !== table || typeof texto !== "string" || typeof saida[c.marca] === "string")
      continue;
    const { valor, chave } = cifrarTexto(organizationId, c.coluna, linha, texto);
    saida = { ...saida, [c.campo]: valor, [c.marca]: chave };
  }
  return saida as T;
}

/** O JSON aberto, sem a marca da chave. Campo que não abre sai com `TEXTO_ILEGIVEL`. */
export function abrirCampo<T extends object>(
  organizationId: string,
  table: string,
  linha: string,
  json: T,
): { json: T; ilegivel: boolean } {
  let saida = json as Json;
  let ilegivel = false;
  for (const c of CAMPOS_CIFRADOS) {
    const marca = saida[c.marca];
    if (c.table !== table || typeof marca !== "string") continue;
    const lido = lerTexto(organizationId, c.coluna, linha, saida[c.campo] as string, marca);
    ilegivel ||= lido.ilegivel;
    saida = { ...saida, [c.campo]: lido.texto };
    delete saida[c.marca];
  }
  return { json: saida as T, ilegivel };
}

export const colunaCifrada = (table: string, column: string) =>
  COLUNAS_CIFRADAS.find((c) => c.table === table && c.column === column);

/**
 * Transação da organização com a operação de privacidade ligada: sem ela o RLS esconde as cartas
 * privadas e a contagem daria zero com texto em claro no banco.
 */
function comoPrivacidade<T>(
  db: Kysely<Database>,
  organizationId: string,
  acao: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return withTenant(db, { organizationId }, async (trx) => {
    await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
    return acao(trx);
  });
}

/** Versões de chave com texto gravado na organização e que o chaveiro do servidor não tem. */
export async function versoesSemChave(
  trx: Transaction<Database>,
  organizationId: string,
): Promise<string[]> {
  const tem = new Set(chaves().map((c) => c.id));
  await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
  const usadas = new Set<string>();
  const fontes = [
    ...COLUNAS_CIFRADAS.map((c) => ({ table: c.table, chave: sql`cifra_chave` })),
    ...CAMPOS_CIFRADOS.map((c) => ({
      table: c.table,
      chave: sql`${sql.ref(c.column)}->>${c.marca}::text`,
    })),
  ];
  for (const f of fontes) {
    const { rows } = await sql<{ chave: string }>`
      select distinct ${f.chave} as chave from ${sql.table(f.table)}
      where organization_id = ${organizationId} and ${f.chave} is not null`.execute(trx);
    for (const r of rows) usadas.add(r.chave);
  }
  await sql`select set_config('app.privacy_operation', '', true)`.execute(trx);
  return [...usadas].filter((id) => !tem.has(id)).sort();
}

/** Quanto texto da organização ainda está em claro, por coluna cifrada. */
export async function contarEmClaro(
  db: Kysely<Database>,
  organizationId: string,
): Promise<Record<ColunaCifrada, number>> {
  return comoPrivacidade(db, organizationId, async (trx) => {
    const org = await sql`select 1 from organizations where id = ${organizationId}`.execute(trx);
    if (!org.rows.length) throw new Error(`organização não encontrada: ${organizationId}`);
    const contagem = {} as Record<ColunaCifrada, number>;
    for (const c of COLUNAS_CIFRADAS) {
      const { rows } = await sql<{ n: number }>`select count(*)::int as n from ${sql.table(c.table)}
        where cifra_chave is null and ${sql.ref(c.column)} is not null`.execute(trx);
      contagem[c.coluna] = rows[0]!.n;
    }
    for (const c of CAMPOS_CIFRADOS) {
      const { rows } = await sql<{ n: number }>`select count(*)::int as n from ${sql.table(c.table)}
        where ${sql.ref(c.column)}->>${c.campo}::text is not null
          and ${sql.ref(c.column)}->>${c.marca}::text is null`.execute(trx);
      contagem[c.coluna] = rows[0]!.n;
    }
    return contagem;
  });
}

/**
 * A chave do ambiente tem de abrir o que o aplicativo já cifrou, uma amostra por coluna e versão.
 * Sem nada cifrado não há o que comparar: devolve 0 e quem roda confere pelo roteiro.
 */
export async function conferirChaveDeMensagens(
  db: Kysely<Database>,
  organizationId: string,
): Promise<number> {
  cifrarTexto(organizationId, "team_letters.envelope", organizationId, "conferência");
  return comoPrivacidade(db, organizationId, async (trx) => {
    let conferidas = 0;
    const fontes = [
      ...COLUNAS_CIFRADAS.map((c) => ({
        coluna: c.coluna,
        table: c.table,
        texto: sql`${sql.ref(c.column)}`,
        chave: sql`cifra_chave`,
      })),
      ...CAMPOS_CIFRADOS.map((c) => ({
        coluna: c.coluna,
        table: c.table,
        texto: sql`${sql.ref(c.column)}->>${c.campo}::text`,
        chave: sql`${sql.ref(c.column)}->>${c.marca}::text`,
      })),
    ];
    for (const f of fontes) {
      // Várias amostras por versão: uma linha estragada não bloqueia a instalação inteira.
      const { rows } = await sql<{ id: string; texto: string; chave: string }>`
        select id, texto, chave from (
          select id, ${f.texto} as texto, ${f.chave} as chave,
                 row_number() over (partition by ${f.chave} order by id) as n
            from ${sql.table(f.table)}
           where ${f.chave} is not null and ${f.texto} is not null) a
         where n <= 5 order by chave, n`.execute(trx);
      for (const chave of new Set(rows.map((r) => r.chave))) {
        let falha: unknown;
        const abriu = rows
          .filter((r) => r.chave === chave)
          .some((l) => {
            try {
              decifrarTexto(organizationId, f.coluna, l.id, l.texto, l.chave);
              return true;
            } catch (erro) {
              falha = erro;
              return false;
            }
          });
        if (!abriu) throw falha;
        conferidas += 1;
      }
    }
    return conferidas;
  });
}

/**
 * Cifra o que foi gravado antes da cifra, numa organização. Idempotente e retomável (um commit por
 * lote). Confere a chave antes de gravar e FALHA se sobrar texto em claro. Não roda sozinha: quem
 * instala chama por `scripts/cifrar-mensagens.ts`.
 */
export async function cifrarMensagensAntigas(
  db: Kysely<Database>,
  organizationId: string,
  lote = 500,
): Promise<number> {
  await conferirChaveDeMensagens(db, organizationId);
  let total = 0;
  for (const c of COLUNAS_CIFRADAS) {
    for (;;) {
      const n = await comoPrivacidade(db, organizationId, async (trx) => {
        const linhas = await sql<{ id: string; texto: string }>`
          select id, ${sql.ref(c.column)} as texto from ${sql.table(c.table)}
          where cifra_chave is null and ${sql.ref(c.column)} is not null
          order by id limit ${lote} for update`.execute(trx);
        for (const l of linhas.rows) {
          const { valor, chave } = cifrarTexto(organizationId, c.coluna, l.id, l.texto);
          const r = await sql`update ${sql.table(c.table)} set ${sql.ref(c.column)} = ${valor},
            cifra_chave = ${chave} where id = ${l.id}`.execute(trx);
          if (r.numAffectedRows !== 1n)
            throw new Error(`cifra não gravada em ${c.coluna}: o banco recusou a escrita`);
        }
        return linhas.rows.length;
      });
      total += n;
      if (n < lote) break;
    }
  }
  for (const c of CAMPOS_CIFRADOS) {
    for (;;) {
      const n = await comoPrivacidade(db, organizationId, async (trx) => {
        const linhas = await sql<{ id: string; json: Record<string, unknown> }>`
          select id, ${sql.ref(c.column)} as json from ${sql.table(c.table)}
          where ${sql.ref(c.column)}->>${c.campo}::text is not null
            and ${sql.ref(c.column)}->>${c.marca}::text is null
          order by id limit ${lote} for update`.execute(trx);
        for (const l of linhas.rows) {
          const novo = JSON.stringify(fecharCampo(organizationId, c.table, l.id, l.json));
          const r = await sql`update ${sql.table(c.table)} set ${sql.ref(c.column)} = ${novo}::jsonb
            where id = ${l.id}`.execute(trx);
          if (r.numAffectedRows !== 1n)
            throw new Error(`cifra não gravada em ${c.coluna}: o banco recusou a escrita`);
        }
        return linhas.rows.length;
      });
      total += n;
      if (n < lote) break;
    }
  }
  const sobrou = Object.entries(await contarEmClaro(db, organizationId)).filter(([, n]) => n > 0);
  if (sobrou.length) {
    const resto = sobrou.map((par) => par.join("=")).join(", ");
    throw new Error(`ainda há texto em claro: ${resto}`);
  }
  return total;
}

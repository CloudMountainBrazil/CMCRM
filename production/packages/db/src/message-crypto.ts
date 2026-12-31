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
  "opportunity_messages.body" | "opportunity_message_threads.preview" | "team_letters.envelope";

export class ChaveDeMensagensError extends Error {
  constructor(motivo: string) {
    super(`cifra das mensagens indisponível: ${motivo}`);
    this.name = "ChaveDeMensagensError";
  }
}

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
  if (!achada) throw new ChaveDeMensagensError("versão de chave desconhecida");
  const bruto = Buffer.from(valor, "base64");
  try {
    const d = createDecipheriv(
      "aes-256-gcm",
      derivada(achada.chave, organizationId),
      bruto.subarray(0, 12),
    );
    d.setAAD(vinculo(organizationId, coluna, linha, chaveId));
    d.setAuthTag(bruto.subarray(12, 28));
    return Buffer.concat([d.update(bruto.subarray(28)), d.final()]).toString("utf8");
  } catch {
    throw new ChaveDeMensagensError("conteúdo não confere com a chave");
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
    for (const c of COLUNAS_CIFRADAS) {
      const { rows } = await sql<{ id: string; texto: string; chave: string }>`
        select distinct on (cifra_chave) id, ${sql.ref(c.column)} as texto, cifra_chave as chave
          from ${sql.table(c.table)}
         where cifra_chave is not null and ${sql.ref(c.column)} is not null
         order by cifra_chave`.execute(trx);
      for (const l of rows) {
        decifrarTexto(organizationId, c.coluna, l.id, l.texto, l.chave);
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
  const sobrou = Object.entries(await contarEmClaro(db, organizationId)).filter(([, n]) => n > 0);
  if (sobrou.length) {
    const resto = sobrou.map((par) => par.join("=")).join(", ");
    throw new Error(`ainda há texto em claro: ${resto}`);
  }
  return total;
}

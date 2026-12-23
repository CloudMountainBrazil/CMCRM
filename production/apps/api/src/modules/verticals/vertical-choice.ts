/**
 * As regras de ESCOLHA da vertical numa oportunidade, num lugar só: cadastro/edição, envio ao
 * CMPCP, projeto nascido no CMPCP e sugestão da IA. Funções de transação (sem DI) para nenhum
 * módulo precisar importar outro por causa delas.
 */
import { BadRequestException, UnprocessableEntityException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { chaveDoNome, type Database } from "db";

export interface Escolha {
  verticalId: string | null;
  subverticalId: string | null;
}

export interface ItemDoCatalogo {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder?: number;
}

export const SEM_VERTICAL = "sem";

/** `sort_order` é `bigint` e chega como texto. */
const comOrdem = <T extends { sortOrder: string }>(linhas: T[]) =>
  linhas.map((linha) => ({ ...linha, sortOrder: Number(linha.sortOrder) }));

export async function listarVerticais(trx: Transaction<Database>): Promise<ItemDoCatalogo[]> {
  return comOrdem(
    await trx
      .selectFrom("verticals")
      .select(["id", "name", "is_active as isActive", "sort_order as sortOrder"])
      .orderBy("sort_order")
      .orderBy("name")
      .execute(),
  );
}

export async function listarSubverticais(
  trx: Transaction<Database>,
): Promise<(ItemDoCatalogo & { verticalId: string })[]> {
  return comOrdem(
    await trx
      .selectFrom("subverticals")
      .select([
        "id",
        "vertical_id as verticalId",
        "name",
        "is_active as isActive",
        "sort_order as sortOrder",
      ])
      .orderBy("sort_order")
      .orderBy("name")
      .execute(),
  );
}

async function buscarVertical(trx: Transaction<Database>, id: string) {
  return trx
    .selectFrom("verticals")
    .select(["id", "name", "is_active as isActive"])
    .where("id", "=", id)
    .executeTakeFirst();
}

async function buscarSubvertical(trx: Transaction<Database>, verticalId: string, id: string) {
  return trx
    .selectFrom("subverticals")
    .select(["id", "name", "is_active as isActive"])
    .where("vertical_id", "=", verticalId)
    .where("id", "=", id)
    .executeTakeFirst();
}

/**
 * Valida o que o cadastro/edição pede contra o catálogo da organização e devolve o par a gravar.
 * `undefined` = não mexer; `null` = limpar. Trocar a vertical sem dizer a subvertical limpa a
 * subvertical. Item desativado que já está na oportunidade continua salvável.
 */
export async function resolverEscolha(
  trx: Transaction<Database>,
  pedido: { verticalId?: string | null; subverticalId?: string | null },
  atual: Escolha = { verticalId: null, subverticalId: null },
): Promise<Escolha | undefined> {
  if (pedido.verticalId === undefined && pedido.subverticalId === undefined) return undefined;
  const verticalId = pedido.verticalId === undefined ? atual.verticalId : pedido.verticalId;
  const mudouVertical = verticalId !== atual.verticalId;
  let subverticalId =
    pedido.subverticalId === undefined
      ? mudouVertical
        ? null
        : atual.subverticalId
      : pedido.subverticalId;

  if (verticalId === null) {
    if (pedido.subverticalId) {
      throw new BadRequestException("escolha a vertical antes da subvertical");
    }
    subverticalId = null;
  } else if (mudouVertical) {
    const vertical = await buscarVertical(trx, verticalId);
    if (!vertical) throw new BadRequestException("vertical inválida");
    if (!vertical.isActive) throw new BadRequestException("esta vertical está desativada");
  }

  if (verticalId !== null && subverticalId !== null) {
    if (mudouVertical || subverticalId !== atual.subverticalId) {
      const sub = await buscarSubvertical(trx, verticalId, subverticalId);
      if (!sub) throw new BadRequestException("subvertical inválida para a vertical escolhida");
      if (!sub.isActive) throw new BadRequestException("esta subvertical está desativada");
    }
  }
  return { verticalId, subverticalId };
}

export interface VerticalDoEnvio {
  verticalId: string;
  vertical: string;
  subverticalId: string | null;
  subvertical: string | null;
}

export const VERTICAL_CATALOG_EMPTY = "VERTICAL_CATALOG_EMPTY";
export const VERTICAL_REQUIRED = "VERTICAL_REQUIRED";

/**
 * A vertical é obrigatória para ENVIAR ao CMPCP (só aí). Precedência: o `id` escolhido na ficha;
 * o texto da ficha igual a um item (a tela de texto livre continua funcionando); a da
 * oportunidade, quando a ficha vem vazia. O que for escolhido grava na oportunidade.
 */
export async function verticalParaEnvio(
  trx: Transaction<Database>,
  opportunityId: string,
  ficha: {
    vertical?: string;
    vertical_id?: string;
    subvertical?: string;
    subvertical_id?: string;
  },
): Promise<VerticalDoEnvio> {
  const verticais = await listarVerticais(trx);
  if (!verticais.some((v) => v.isActive)) {
    throw new UnprocessableEntityException({
      code: VERTICAL_CATALOG_EMPTY,
      message:
        "Antes de enviar, cadastre a primeira vertical em Administração › Comercial e Cadastros › Verticais. Só o administrador da organização cadastra.",
    });
  }
  const atual = await trx
    .selectFrom("opportunities")
    .select(["vertical_id as verticalId", "subvertical_id as subverticalId"])
    .where("id", "=", opportunityId)
    .executeTakeFirstOrThrow();

  const texto = ficha.vertical?.trim() ?? "";
  const escolhida = ficha.vertical_id
    ? verticais.find((v) => v.id === ficha.vertical_id)
    : texto
      ? verticais.find((v) => chaveDoNome(v.name) === chaveDoNome(texto))
      : verticais.find((v) => v.id === atual.verticalId);
  if (!escolhida || (!escolhida.isActive && escolhida.id !== atual.verticalId)) {
    throw new UnprocessableEntityException({
      code: VERTICAL_REQUIRED,
      message: `Escolha a vertical para enviar ao Pré-vendas. Opções: ${verticais
        .filter((v) => v.isActive)
        .map((v) => v.name)
        .join(", ")}.`,
    });
  }

  const subs = (await listarSubverticais(trx)).filter((s) => s.verticalId === escolhida.id);
  const textoSub = ficha.subvertical?.trim() ?? "";
  const herdada =
    atual.verticalId === escolhida.id ? subs.find((s) => s.id === atual.subverticalId) : undefined;
  let sub = herdada;
  if (ficha.subvertical_id) sub = subs.find((s) => s.id === ficha.subvertical_id);
  else if (textoSub) sub = subs.find((s) => chaveDoNome(s.name) === chaveDoNome(textoSub));
  if ((ficha.subvertical_id || textoSub) && (!sub || (!sub.isActive && sub !== herdada))) {
    throw new UnprocessableEntityException({
      code: VERTICAL_REQUIRED,
      message: `A subvertical informada não pertence à vertical "${escolhida.name}" ou está desativada.`,
    });
  }

  if (escolhida.id !== atual.verticalId || (sub?.id ?? null) !== atual.subverticalId) {
    await trx
      .updateTable("opportunities")
      .set({ vertical_id: escolhida.id, subvertical_id: sub?.id ?? null })
      .where("id", "=", opportunityId)
      .execute();
  }
  return {
    verticalId: escolhida.id,
    vertical: escolhida.name,
    subverticalId: sub?.id ?? null,
    subvertical: sub?.name ?? null,
  };
}

/**
 * Projeto nascido no CMPCP (contrato §7): liga pelo `id` (mesmo desativado) e, sem `id`
 * conhecido, pelo nome. Nunca recusa: sem igual, guarda o texto e fica "Sem vertical".
 */
export async function verticalRecebida(
  trx: Transaction<Database>,
  recebida: {
    vertical_id?: string;
    vertical?: string;
    subvertical_id?: string;
    subvertical?: string;
  },
): Promise<Escolha & { texto: string | null }> {
  const casa = <T extends ItemDoCatalogo>(itens: T[], id?: string, nome?: string) =>
    itens.find((i) => i.id === id?.toLowerCase()) ??
    (nome ? itens.find((i) => chaveDoNome(i.name) === chaveDoNome(nome)) : undefined);
  const vertical = casa(await listarVerticais(trx), recebida.vertical_id, recebida.vertical);
  if (!vertical) {
    return { verticalId: null, subverticalId: null, texto: recebida.vertical ?? null };
  }
  const subs = (await listarSubverticais(trx)).filter((s) => s.verticalId === vertical.id);
  const sub = casa(subs, recebida.subvertical_id, recebida.subvertical);
  return { verticalId: vertical.id, subverticalId: sub?.id ?? null, texto: null };
}

/** Condição de filtro de lista: um `id`, ou `sem` para "Sem vertical". */
export function filtroDeVertical(coluna: "vertical_id" | "subvertical_id", valor: string) {
  const ref = sql.ref(`opportunities.${coluna}`);
  if (valor === SEM_VERTICAL) return sql<boolean>`${ref} is null`;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(valor)) {
    throw new BadRequestException("filtro de vertical inválido");
  }
  return sql<boolean>`${ref} = ${valor}`;
}

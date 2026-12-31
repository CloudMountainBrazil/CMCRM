import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { type Kysely, sql, type Transaction } from "kysely";
import {
  ChaveDeMensagensError,
  cifrarTexto,
  decifrarTexto,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type {
  ChangeTeamMembers,
  CreateTeamGroup,
  FindLetters,
  LetterTarget,
  SendLetter,
} from "./team-inbox.dto.js";

type Tx = Transaction<Database>;

const PAGE = 40;
/** A busca decifra em lotes até encher a página: nunca devolve página vazia com mais adiante. */
const SCAN = 200;
const MAX_MEMBERS = 50;
const COLUMN = "team_letters.envelope" as const;

export interface TeamPerson {
  id: string;
  name: string;
  active: boolean;
  last: Date | null;
}
export interface TeamGroup {
  id: string;
  name: string;
  last: Date | null;
  canManage: boolean;
  members: Array<{ id: string; name: string; active: boolean }>;
}
export interface TeamLetter {
  id: string;
  mine: boolean;
  author: string;
  sentAt: Date;
  text: string;
}

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();

/** Falha de chave vira 503 sem detalhe: nem texto, nem envelope, nem nome da variável. */
function withKey<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof ChaveDeMensagensError) {
      throw new ServiceUnavailableException("Mensagens indisponíveis no momento.");
    }
    throw error;
  }
}

async function identity(trx: Tx, context: TenantContext): Promise<string> {
  if (!context.actorUserId) throw new ForbiddenException();
  const me = await trx
    .selectFrom("users")
    .select("id")
    .where("id", "=", context.actorUserId)
    .where("organization_id", "=", context.organizationId)
    .where("status", "=", "ativo")
    .executeTakeFirst();
  if (!me) throw new ForbiddenException();
  return me.id;
}

/** Todos os ids são colegas ativos desta organização. */
async function requireActive(trx: Tx, context: TenantContext, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const found = await trx
    .selectFrom("users")
    .select("id")
    .where("id", "in", ids)
    .where("organization_id", "=", context.organizationId)
    .where("status", "=", "ativo")
    .forShare()
    .execute();
  if (found.length !== ids.length) throw new NotFoundException("Participante indisponível.");
}

/** Grupo em que `me` está agora. Quem não está recebe o mesmo 404 de um grupo que não existe. */
async function memberGroup(
  trx: Tx,
  context: TenantContext,
  me: string,
  groupId: string,
  lock: "share" | "update",
): Promise<{ id: string; owner_id: string }> {
  const group = await trx
    .selectFrom("team_groups")
    .select(["id", "owner_id"])
    .where("id", "=", groupId)
    .where("organization_id", "=", context.organizationId)
    .$call((q) => (lock === "update" ? q.forUpdate() : q.forShare()))
    .executeTakeFirst();
  const member =
    group &&
    (await trx
      .selectFrom("team_group_members")
      .select("id")
      .where("group_id", "=", groupId)
      .where("user_id", "=", me)
      .where("left_at", "is", null)
      .executeTakeFirst());
  if (!group || !member) throw new NotFoundException("Grupo indisponível.");
  return group;
}

function oneTarget(target: LetterTarget): void {
  if (Boolean(target.peer) === Boolean(target.group)) {
    throw new BadRequestException("Escolha um colega ou um grupo.");
  }
}

/** Recorte da conversa. O RLS ainda limita o grupo ao que chegou depois da entrada. */
const scope = (me: string, target: LetterTarget) =>
  target.group
    ? sql`group_id = ${target.group}`
    : sql`group_id is null and ((sender = ${me} and recipient = ${target.peer})
        or (sender = ${target.peer} and recipient = ${me}))`;

async function isManager(trx: Tx, me: string, ownerId: string): Promise<boolean> {
  if (me === ownerId) return true;
  const owner = await trx
    .selectFrom("users")
    .select("status")
    .where("id", "=", ownerId)
    .executeTakeFirst();
  return owner?.status !== "ativo";
}

interface StoredLetter {
  seq: string;
  sender: string;
  name: string;
  sent_at: Date;
  envelope: string;
  cifra_chave: string;
  id: string;
}

/**
 * Decifra em lotes, do mais novo para o mais antigo, até achar uma além da página (é ela que diz
 * que há mais) ou a conversa acabar.
 */
async function scan(
  trx: Tx,
  input: { org: string; me: string; target: LetterTarget; terms: string[]; before?: string },
): Promise<TeamLetter[]> {
  const { org, me, target, terms } = input;
  const size = terms.length ? SCAN : PAGE + 1;
  const found: TeamLetter[] = [];
  let cursor = input.before;
  for (;;) {
    const older = cursor ? sql`and seq < ${cursor}` : sql``;
    const batch = await sql<StoredLetter>`
      select l.id, l.seq, l.sender, u.name, l.sent_at, l.envelope, l.cifra_chave
      from (select * from team_letters
        where organization_id = ${org} and ${scope(me, target)} ${older}) l
      join users u on u.id = l.sender
      order by l.seq desc limit ${size}`.execute(trx);
    for (const row of batch.rows) {
      const letter = open(org, me, row);
      const folded = terms.length ? fold(letter.text) : "";
      if (terms.every((term) => folded.includes(term))) found.push(letter);
      if (found.length > PAGE) return found;
    }
    if (batch.rows.length < size) return found;
    cursor = batch.rows[batch.rows.length - 1]!.seq;
  }
}

function open(org: string, me: string, row: StoredLetter): TeamLetter {
  const text = withKey(() => decifrarTexto(org, COLUMN, row.id, row.envelope, row.cifra_chave))!;
  return {
    id: row.seq,
    mine: row.sender === me,
    author: row.name,
    sentAt: row.sent_at,
    text,
  };
}

@Injectable()
export class TeamInboxService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Colegas ativos, mais os desativados com quem já houve conversa (R11-02), e os meus grupos. */
  overview(context: TenantContext): Promise<{ people: TeamPerson[]; groups: TeamGroup[] }> {
    const org = context.organizationId;
    return withTenant(this.db, context, async (trx) => {
      const me = await identity(trx, context);
      const people = await sql<TeamPerson>`
        select u.id, u.name, u.status = 'ativo' as active, l.sent_at as last
        from users u left join lateral (
          select sent_at from team_letters where organization_id = ${org} and group_id is null
            and ((sender = u.id and recipient = ${me}) or (sender = ${me} and recipient = u.id))
          order by seq desc limit 1) l on true
        where u.organization_id = ${org} and u.id <> ${me}
          and (u.status = 'ativo' or l.sent_at is not null)
        order by l.sent_at desc nulls last, u.name, u.id`.execute(trx);
      const groups = await sql<{
        id: string;
        name: string;
        owner: string;
        owner_active: boolean;
        last: Date | null;
      }>`
        select g.id, g.name, g.owner_id as owner, o.status = 'ativo' as owner_active, l.sent_at as last
        from team_groups g
        join team_group_members m on m.group_id = g.id and m.user_id = ${me} and m.left_at is null
        join users o on o.id = g.owner_id
        left join lateral (select sent_at from team_letters where organization_id = ${org}
          and group_id = g.id order by seq desc limit 1) l on true
        where g.organization_id = ${org}
        order by l.sent_at desc nulls last, g.name, g.id`.execute(trx);
      const members = groups.rows.length
        ? await trx
            .selectFrom("team_group_members as m")
            .innerJoin("users as u", "u.id", "m.user_id")
            .select(["m.group_id", "u.id", "u.name", "u.status"])
            .where("m.organization_id", "=", org)
            .where("m.left_at", "is", null)
            .where(
              "m.group_id",
              "in",
              groups.rows.map((g) => g.id),
            )
            .orderBy("u.name")
            .execute()
        : [];
      return {
        people: people.rows,
        groups: groups.rows.map((g) => ({
          id: g.id,
          name: g.name,
          last: g.last,
          canManage: g.owner === me || !g.owner_active,
          members: members
            .filter((m) => m.group_id === g.id)
            .map((m) => ({ id: m.id, name: m.name, active: m.status === "ativo" })),
        })),
      };
    });
  }

  send(context: TenantContext, dto: SendLetter): Promise<{ id: string }> {
    oneTarget(dto);
    const org = context.organizationId;
    const body = dto.text.trim();
    if (!body || body.length > 4000 || body.includes("\0")) {
      throw new BadRequestException("Mensagem inválida.");
    }
    return withTenant(this.db, context, async (trx) => {
      const me = await identity(trx, context);
      let recipients: string[];
      if (dto.group) {
        await memberGroup(trx, context, me, dto.group, "share");
        const others = await trx
          .selectFrom("team_group_members as m")
          .innerJoin("users as u", "u.id", "m.user_id")
          .select("u.id")
          .where("m.group_id", "=", dto.group)
          .where("m.left_at", "is", null)
          .where("u.status", "=", "ativo")
          .where("u.id", "<>", me)
          .execute();
        recipients = others.map((u) => u.id);
      } else {
        if (dto.peer === me) throw new BadRequestException("Escolha outro participante.");
        await requireActive(trx, context, [dto.peer!]);
        recipients = [dto.peer!];
      }
      // O id nasce aqui: ele entra no dado autenticado da cifra.
      const cartaId = randomUUID();
      const { valor, chave } = withKey(() => cifrarTexto(org, COLUMN, cartaId, body));
      const inserted = await sql<{ seq: string }>`
        insert into team_letters
          (id, organization_id, sender, recipient, group_id, request_id, envelope, cifra_chave)
        values (${cartaId}, ${org}, ${me}, ${dto.peer ?? null}, ${dto.group ?? null}, ${dto.requestId},
          ${valor}, ${chave})
        on conflict (organization_id, sender, request_id) do nothing returning seq`.execute(trx);
      const id = inserted.rows[0]?.seq;
      if (id) {
        if (recipients.length) {
          await trx
            .insertInto("notifications")
            .values(
              recipients.map((userId) => ({
                organization_id: org,
                user_id: userId,
                kind: "team_message",
                title: "Nova mensagem interna",
                body: "Abra Mensagens para ler a conversa.",
                route: "/app/messages?aba=equipe",
                source_table: "team_letters",
                source_id: dto.requestId,
              })),
            )
            .execute();
        }
        return { id };
      }
      // Reenvio do mesmo pedido: só vale se for para o mesmo destino e com o mesmo texto.
      const previous = (
        await sql<{ id: string; seq: string; envelope: string; cifra_chave: string }>`
          select id, seq, envelope, cifra_chave from team_letters
          where organization_id = ${org} and sender = ${me} and request_id = ${dto.requestId}
            and ${scope(me, dto)}`.execute(trx)
      ).rows[0];
      if (
        !previous ||
        withKey(() =>
          decifrarTexto(org, COLUMN, previous.id, previous.envelope, previous.cifra_chave),
        ) !== body
      ) {
        throw new ConflictException("Pedido de envio já utilizado.");
      }
      return { id: previous.seq };
    });
  }

  find(
    context: TenantContext,
    dto: FindLetters,
  ): Promise<{ rows: TeamLetter[]; before: string | null }> {
    oneTarget(dto);
    const org = context.organizationId;
    const terms = fold(dto.query ?? "")
      .split(" ")
      .filter(Boolean);
    return withTenant(this.db, context, async (trx) => {
      const me = await identity(trx, context);
      if (dto.group) await memberGroup(trx, context, me, dto.group, "share");
      else {
        // Colega desativado continua legível (R11-02); só o envio é recusado.
        const peer = await trx
          .selectFrom("users")
          .select("id")
          .where("id", "=", dto.peer!)
          .where("id", "<>", me)
          .where("organization_id", "=", org)
          .executeTakeFirst();
        if (!peer) throw new NotFoundException("Participante indisponível.");
      }
      const found = await scan(trx, { org, me, target: dto, terms, before: dto.before });
      const page = found.slice(0, PAGE);
      const before = found.length > PAGE ? page[page.length - 1]!.id : null;
      return { rows: page.reverse(), before };
    });
  }

  createGroup(context: TenantContext, dto: CreateTeamGroup): Promise<{ id: string }> {
    const org = context.organizationId;
    const name = dto.name.trim();
    return withTenant(this.db, context, async (trx) => {
      const me = await identity(trx, context);
      const others = [...new Set(dto.members)].filter((id) => id !== me);
      if (!name || others.length === 0) {
        throw new BadRequestException("Informe o nome e pelo menos um colega.");
      }
      if (others.length >= MAX_MEMBERS) throw new BadRequestException("Grupo grande demais.");
      await requireActive(trx, context, others);
      const group = await trx
        .insertInto("team_groups")
        .values({ organization_id: org, name, owner_id: me })
        .returning("id")
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("team_group_members")
        .values(
          [me, ...others].map((userId) => ({
            organization_id: org,
            group_id: group.id,
            user_id: userId,
          })),
        )
        .execute();
      return group;
    });
  }

  /** O dono entra e tira gente; qualquer participante sai sozinho. */
  changeMembers(context: TenantContext, groupId: string, dto: ChangeTeamMembers): Promise<void> {
    const org = context.organizationId;
    const add = [...new Set(dto.add ?? [])];
    const remove = [...new Set(dto.remove ?? [])];
    return withTenant(this.db, context, async (trx) => {
      const me = await identity(trx, context);
      const group = await memberGroup(trx, context, me, groupId, "update");
      const onlyLeaving = add.length === 0 && remove.every((id) => id === me);
      if (!onlyLeaving && !(await isManager(trx, me, group.owner_id))) {
        throw new ForbiddenException("Só quem criou o grupo muda os participantes.");
      }
      if (add.some((id) => remove.includes(id))) {
        throw new BadRequestException("Participante em entrada e saída.");
      }
      await requireActive(trx, context, add);
      for (const userId of add) {
        // Quem volta lê só dali em diante: a entrada é refeita.
        await sql`insert into team_group_members (organization_id, group_id, user_id)
          values (${org}, ${groupId}, ${userId})
          on conflict (organization_id, group_id, user_id)
          do update set joined_at = now(), left_at = null
          where team_group_members.left_at is not null`.execute(trx);
      }
      // A própria saída por último: antes dela, quem remove ainda é o dono.
      for (const userId of [...remove].sort((a) => (a === me ? 1 : -1))) {
        await trx
          .updateTable("team_group_members")
          .set({ left_at: sql<Date>`now()` })
          .where("group_id", "=", groupId)
          .where("user_id", "=", userId)
          .where("left_at", "is", null)
          .execute();
      }
      const members = await trx
        .selectFrom("team_group_members as m")
        .innerJoin("users as u", "u.id", "m.user_id")
        .select(["u.id", "u.status"])
        .where("m.group_id", "=", groupId)
        .where("m.left_at", "is", null)
        .orderBy("m.joined_at")
        .orderBy("u.id")
        .execute();
      if (members.length > MAX_MEMBERS) throw new BadRequestException("Grupo grande demais.");
      if (remove.includes(group.owner_id)) {
        const heir = members.find((m) => m.status === "ativo");
        if (heir) {
          await trx
            .updateTable("team_groups")
            .set({ owner_id: heir.id })
            .where("id", "=", groupId)
            .execute();
        }
      }
    });
  }
}

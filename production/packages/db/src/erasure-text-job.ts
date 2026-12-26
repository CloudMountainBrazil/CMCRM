import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";
import { withTenant } from "./tenant-context.js";
import {
  buildMatcher,
  checkStep,
  scrubBatch,
  SCRUB_STEPS,
  type Mention,
  type SubjectIdentifiers,
} from "./erasure-text-scrub.js";
import { alcancePorNomes } from "./erasure-alcance.js";

/**
 * Troca de texto do esquecimento em segundo plano (volume grande). Cada lote é uma transação que
 * trava o trabalho, troca e avança o cursor juntos: cai no meio e retoma do ponto; rodar duas vezes
 * não duplica. Só vira `concluido` depois de CONFERIR que nada trocável ainda cita o titular.
 *
 * A coluna `spec` guarda os identificadores que se procura, só até concluir (a linha do cadastro já
 * foi anonimizada). A tabela não tem gatilho de auditoria, para não copiá-los para a trilha.
 */
export interface TrabalhoDeTexto {
  id: string;
  subjectKind: "pessoa" | "lead" | "usuario";
  status: "pendente" | "andando" | "concluido" | "incompleto" | "falhou";
  /** Andamento: passo atual e total (troca + conferência). */
  passo: number;
  total: number;
  trocas: Mention[];
  restam: Mention[];
  duvidas: Mention[];
  /** Demandas não entregues ao CMPCP cuja cópia só muda depois da entrega. */
  aguardandoEntrega: number;
  /** Registros já trocados e quantos havia na contagem feita ao pedir. */
  feitos: number;
  registros: number;
  /** Sem andar: falhou, sobrou citação, ou está há mais de 2 minutos sem avançar. */
  parado: boolean;
  /** Pedido do titular (nulo na remoção de usuário) e o que ele avisou que pode ter ficado. */
  pedidoId: string | null;
  avisos: string[];
  criadoEm: string;
  concluidoEm: string | null;
}

interface Estado {
  trocas: Record<string, number>;
  restam: Record<string, number>;
  duvidas: Record<string, number>;
  volta: number;
  /** Demandas não entregues cuja cópia limpa este trabalho guardou. */
  demandas?: string[];
  feitos?: number;
  registros?: number;
  /** Falta o worker contar o alcance (registros e o que pode ficar), antes do primeiro lote. */
  contar?: boolean;
  avisos?: string[];
  /** A passada da trilha no fim da troca já rodou. */
  reocultado?: boolean;
  avisado?: boolean;
}

const TOTAL = SCRUB_STEPS.length * 2;
const VOLTAS = 3;
const zerado = (): Estado => ({ trocas: {}, restam: {}, duvidas: {}, volta: 1 });
const lista = (m: Record<string, number>): Mention[] =>
  Object.entries(m).map(([lugar, vezes]) => ({ lugar, vezes }));

export async function criarTrabalhoDeTexto(
  trx: Transaction<Database>,
  organizationId: string,
  input: {
    kind: TrabalhoDeTexto["subjectKind"];
    subjectId: string;
    actorUserId: string | null;
    ids: SubjectIdentifiers;
  },
): Promise<string> {
  const r = await sql<{ id: string }>`
    insert into erasure_text_jobs
      (organization_id, subject_kind, subject_id, actor_user_id, spec, state)
    values (${organizationId}, ${input.kind}, ${input.subjectId}, ${input.actorUserId},
      ${JSON.stringify(input.ids)}::jsonb, ${JSON.stringify({ ...zerado(), contar: true })}::jsonb)
    returning id`.execute(trx);
  return r.rows[0]!.id;
}

interface Linha {
  id: string;
  subject_id: string;
  subject_kind: TrabalhoDeTexto["subjectKind"];
  status: TrabalhoDeTexto["status"];
  step: number;
  after_id: string | null;
  spec: SubjectIdentifiers | null;
  state: Estado;
  actor_user_id: string | null;
  created_at: Date;
  finished_at: Date | null;
  updated_at: Date;
}

async function pedidoDo(trx: Transaction<Database>, jobId: string): Promise<Pedido | undefined> {
  const r = await sql<Pedido>`
    select id, result->'podeFicar' as "podeFicar" from data_subject_requests
    where result->>'textoJobId' = ${jobId} limit 1`.execute(trx);
  return r.rows[0];
}

/** Só as demandas que citam o titular deste trabalho e ainda esperam a entrega. */
async function aguardando(trx: Transaction<Database>, ids: string[] = []): Promise<number> {
  if (ids.length === 0) return 0;
  const r = await sql<{ n: string }>`
    select count(*)::text as n from erasure_demand_envelopes
    where demand_id in (${sql.join(ids)})`.execute(trx);
  return Number(r.rows[0]?.n ?? 0);
}

const PARADO_APOS_MS = 2 * 60_000;

interface Pedido {
  id: string;
  podeFicar: string[] | null;
}

const publico = (l: Linha, aguardandoEntrega: number, pedido?: Pedido): TrabalhoDeTexto => ({
  id: l.id,
  subjectKind: l.subject_kind,
  status: l.status,
  passo: l.step,
  total: TOTAL,
  trocas: lista(l.state.trocas),
  restam: lista(l.state.restam),
  duvidas: lista(l.state.duvidas),
  aguardandoEntrega,
  feitos: l.state.feitos ?? 0,
  registros: l.state.registros ?? 0,
  parado:
    l.status === "falhou" ||
    l.status === "incompleto" ||
    (l.status !== "concluido" && Date.now() - new Date(l.updated_at).getTime() > PARADO_APOS_MS),
  pedidoId: pedido?.id ?? null,
  avisos: pedido?.podeFicar ?? [],
  criadoEm: new Date(l.created_at).toISOString(),
  concluidoEm: l.finished_at ? new Date(l.finished_at).toISOString() : null,
});

export async function lerTrabalhoDeTexto(
  trx: Transaction<Database>,
  jobId: string,
): Promise<TrabalhoDeTexto | null> {
  const r = await sql<Linha>`select * from erasure_text_jobs where id = ${jobId}`.execute(trx);
  if (!r.rows[0]) return null;
  return publico(
    r.rows[0],
    await aguardando(trx, r.rows[0].state.demandas),
    await pedidoDo(trx, jobId),
  );
}

export async function listarTrabalhosDeTexto(
  trx: Transaction<Database>,
): Promise<TrabalhoDeTexto[]> {
  const r = await sql<Linha>`
    select * from erasure_text_jobs order by (status = 'concluido'), created_at desc limit 20
  `.execute(trx);
  const trabalhos: TrabalhoDeTexto[] = [];
  for (const l of r.rows)
    trabalhos.push(publico(l, await aguardando(trx, l.state.demandas), await pedidoDo(trx, l.id)));
  return trabalhos;
}

export async function marcarReocultado(trx: Transaction<Database>, jobId: string): Promise<void> {
  await sql`update erasure_text_jobs
    set state = state || '{"reocultado":true}'::jsonb, updated_at = now()
    where id = ${jobId}`.execute(trx);
}

/** O titular do trabalho já concluído, se nenhum outro trabalho dele ainda está aberto. */
export async function titularSemTrocaAberta(
  trx: Transaction<Database>,
  jobId: string,
): Promise<string | null> {
  const r = await sql<{ subject_id: string }>`
    select j.subject_id from erasure_text_jobs j
    where j.id = ${jobId} and j.status = 'concluido'
      and not exists (select 1 from erasure_text_jobs o
        where o.subject_id = j.subject_id and o.status <> 'concluido')`.execute(trx);
  return r.rows[0]?.subject_id ?? null;
}

/** `true` uma única vez por trabalho parado: quem recebe `true` avisa os administradores. */
export async function marcarAvisoDeParada(
  trx: Transaction<Database>,
  jobId: string,
): Promise<boolean> {
  const r = await sql`update erasure_text_jobs set state = state || '{"avisado":true}'::jsonb
    where id = ${jobId} and status in ('incompleto', 'falhou') and not (state ? 'avisado')
    returning id`.execute(trx);
  return r.rows.length > 0;
}

const MINUTOS_SEM_ANDAR = 10;

/**
 * Trabalho sem andar (worker fora do ar, início que falhou) não tem atividade que avise: quem lê o
 * sino da organização avisa os administradores, uma vez por trabalho e por retomada. `skip locked`:
 * trabalho com lote em curso não segura a leitura.
 */
export async function avisarTrocasParadas(
  trx: Transaction<Database>,
  organizationId: string,
): Promise<void> {
  const parados = await sql<{ id: string }>`
    update erasure_text_jobs set state = state || '{"avisado":true}'::jsonb
    where id in (
      select id from erasure_text_jobs
      where organization_id = ${organizationId} and status <> 'concluido'
        and not (state ? 'avisado')
        and greatest(updated_at, (state->>'retomadoEm')::timestamptz)
          < now() - make_interval(mins => ${MINUTOS_SEM_ANDAR})
      for update skip locked)
    returning id`.execute(trx);
  for (const { id } of parados.rows) {
    await sql`
      insert into notifications
        (organization_id, user_id, kind, title, body, route, source_table, source_id)
      select ${organizationId}, u.id, 'privacidade',
        'A troca de texto de um esquecimento não terminou',
        'Abra Dados e retenção e use Continuar a troca.',
        '/app/admin/data-retention', 'erasure_text_jobs', ${id}
      from users u where u.organization_id = ${organizationId} and u.role = 'org_admin'`.execute(
      trx,
    );
  }
}

/** `incompleto` recomeça a conferência; `falhou` e `pendente` retomam do ponto. */
export async function repetirTrabalhoDeTexto(
  trx: Transaction<Database>,
  jobId: string,
): Promise<void> {
  // Retomada de trabalho já avisado: se parar de novo, avisa de novo.
  await sql`
    update erasure_text_jobs
    set state = (state - 'avisado') || jsonb_build_object('retomadoEm', now())
    where id = ${jobId} and status <> 'concluido' and state ? 'avisado'`.execute(trx);
  await sql`
    update erasure_text_jobs set status = 'pendente', step = 0, after_id = null,
      state = state || '{"restam":{},"duvidas":{},"volta":1}'::jsonb, updated_at = now()
    where id = ${jobId} and status = 'incompleto'`.execute(trx);
}

/** Um lote (ou a conferência de uma coluna). Devolve `true` enquanto houver o que fazer. */
async function avancar(
  trx: Transaction<Database>,
  organizationId: string,
  jobId: string,
  lote: number,
): Promise<boolean | "purgar"> {
  const r = await sql<Linha>`
    select * from erasure_text_jobs where id = ${jobId} for update`.execute(trx);
  const job = r.rows[0];
  if (!job || job.status === "concluido" || job.status === "incompleto" || !job.spec) return false;
  const matcher = buildMatcher(job.spec);
  const estado = job.state;
  if (estado.contar) {
    const nomes = (job.spec.names ?? []).map((n) => n ?? null);
    const nomesEmDuvida = (job.spec.doubtNames ?? []).map((n) => n ?? null);
    const alcance = await alcancePorNomes(trx, organizationId, {
      id: job.subject_id,
      nome: nomes[0] ?? nomesEmDuvida[0] ?? null,
      emails: (job.spec.emails ?? []).filter((e): e is string => Boolean(e)),
      telefones: (job.spec.phones ?? []).filter((e): e is string => Boolean(e)),
      nomes,
      nomesEmDuvida,
      emailsEmDuvida: (job.spec.doubtEmails ?? []).filter((e): e is string => Boolean(e)),
      telefonesEmDuvida: (job.spec.doubtPhones ?? []).filter((e): e is string => Boolean(e)),
    });
    delete estado.contar;
    estado.registros = alcance.registros;
    estado.avisos = alcance.podeFicar;
    await sql`update erasure_text_jobs set status = 'andando',
      state = ${JSON.stringify(estado)}::jsonb, updated_at = now() where id = ${jobId}`.execute(
      trx,
    );
    return true;
  }
  let passo = job.step;
  let depois = job.after_id;
  const soma = (m: Record<string, number>, lugar: string, n: number) => {
    if (n > 0) m[lugar] = (m[lugar] ?? 0) + n;
  };

  if (passo < SCRUB_STEPS.length) {
    const step = SCRUB_STEPS[passo]!;
    const b = await scrubBatch(trx, organizationId, matcher, step, depois, lote);
    soma(estado.trocas, step.lugar, b.hits);
    estado.feitos = (estado.feitos ?? 0) + b.rows;
    if (b.retidas?.length) {
      estado.demandas = [...new Set([...(estado.demandas ?? []), ...b.retidas])];
    }
    depois = b.next;
    if (b.next === null) passo++;
  } else if (passo < TOTAL) {
    const step = SCRUB_STEPS[passo - SCRUB_STEPS.length]!;
    const c = await checkStep(trx, organizationId, matcher, step);
    soma(estado.restam, step.lugar, c.restam);
    soma(estado.duvidas, step.lugar, c.duvidas);
    passo++;
  }

  let status: TrabalhoDeTexto["status"] = "andando";
  if (passo >= TOTAL) {
    const sobrou = Object.keys(estado.restam).length > 0;
    if (sobrou && estado.volta < VOLTAS) {
      // Alguém salvou texto com o nome depois da troca daquela coluna: mais uma volta.
      estado.volta++;
      estado.restam = {};
      estado.duvidas = {};
      passo = 0;
    } else {
      status = sobrou ? "incompleto" : "concluido";
    }
  }
  // A trilha do titular já saiu no pedido. Esta passada, depois da troca e antes de concluir,
  // alcança as linhas que nasceram no meio.
  const purgar = status === "concluido" && !estado.reocultado;
  if (purgar) status = "andando";
  await sql`
    update erasure_text_jobs set status = ${status}, step = ${passo}, after_id = ${depois},
      state = ${JSON.stringify(estado)}::jsonb, updated_at = now(),
      spec = case when ${status} = 'concluido' then null else spec end,
      finished_at = case when ${status} in ('concluido', 'incompleto') then now() else null end
    where id = ${jobId}`.execute(trx);
  if (status === "concluido") {
    // O pedido do titular só é concluído agora, com o texto já conferido.
    await sql`
      update data_subject_requests set status = 'concluido', executed_at = now(),
        executed_by_user_id = ${job.actor_user_id},
        result = (result - 'fase') || jsonb_build_object(
          'trocas', ${JSON.stringify(lista(estado.trocas))}::jsonb,
          'podeFicar', ${JSON.stringify(estado.avisos ?? [])}::jsonb,
          'conferidoEm', to_jsonb(now()))
      where status = 'pendente' and result->>'textoJobId' = ${jobId}`.execute(trx);
  }
  return purgar ? "purgar" : status === "andando";
}

export async function rodarTrabalhoDeTexto(
  db: Kysely<Database>,
  organizationId: string,
  jobId: string,
  opts: {
    lote?: number;
    aCadaLote?: () => void | Promise<void>;
    /** Segunda passada na trilha; se falhar, o trabalho fica `falhou` e não conclui. */
    purgar?: () => Promise<void>;
  } = {},
): Promise<TrabalhoDeTexto | null> {
  const ctx = { organizationId };
  try {
    for (;;) {
      const r = await withTenant(db, ctx, (trx) =>
        avancar(trx, organizationId, jobId, opts.lote ?? 500),
      );
      if (!r) break;
      if (r === "purgar") {
        await opts.purgar?.();
        await withTenant(db, ctx, (trx) => marcarReocultado(trx, jobId));
      }
      await opts.aCadaLote?.();
    }
  } catch (erro) {
    // O lote desfez sozinho; o cursor aponta para o último que entrou.
    await withTenant(db, ctx, (trx) =>
      sql`update erasure_text_jobs set status = 'falhou', updated_at = now()
        where id = ${jobId} and status <> 'concluido'`.execute(trx),
    );
    throw erro;
  }
  return withTenant(db, ctx, (trx) => lerTrabalhoDeTexto(trx, jobId));
}

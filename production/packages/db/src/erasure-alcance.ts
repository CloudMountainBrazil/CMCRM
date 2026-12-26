import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "./types.js";
import { avisoDeDemandas } from "./erasure-demands.js";
import { buildSubjectPatterns, identificaContato } from "./erasure-text-match.js";
import {
  contarDemandasQueCitam,
  countNamesakes,
  findSubjectMentions,
  type Mention,
} from "./erasure-text-scrub.js";

export interface AlcanceNoTexto {
  /** Nome completo só entra quando ninguém mais na organização se chama igual. */
  nomes: Array<string | null>;
  /** Com homônimo, o nome é só procurado e contado. */
  nomesEmDuvida: Array<string | null>;
  registros: number;
  trocas: Mention[];
  podeFicar: string[];
  /**
   * Trechos onde o nome ficou em dúvida. TÊM o nome (e o de terceiros): vão só na resposta da
   * prévia, nunca para `data_subject_requests.result`, que a trilha copia.
   */
  formas: string[];
}

export interface ContatosDoTitular {
  emails: string[];
  telefones: string[];
  emailsEmDuvida: string[];
  telefonesEmDuvida: string[];
}

/** Outro cadastro ativo (pessoa, usuário, lead de outro nome, dado da empresa) tem este contato? */
async function outroCadastroTem(
  trx: Transaction<Database>,
  organizationId: string,
  titular: { id: string; nome: string | null },
  patterns: string[],
): Promise<boolean> {
  if (patterns.length === 0) return false;
  const tem = (v: RawBuilder<unknown>) =>
    sql.join(
      patterns.map((p) => sql`${v} ~* ${p}`),
      sql` or `,
    );
  const nome = (titular.nome ?? "").trim().toLowerCase();
  // Campo solto (personalizado, enriquecido) só é cadastro do contato quando É o contato: um texto
  // que apenas o menciona é anotação, e anotação se troca.
  const inteiros = patterns.map((p) => `^[^[:alnum:]]*(?:${p})[^[:alnum:]]*$`);
  const eh = (v: RawBuilder<unknown>) =>
    sql.join(
      inteiros.map((p) => sql`${v} ~* ${p}`),
      sql` or `,
    );
  const r = await sql<{ tem: boolean }>`
    select (
      exists (select 1 from people where organization_id = ${organizationId}
        and id <> ${titular.id} and anonymized_at is null
        and (${tem(sql`concat_ws(' ; ', array_to_string(emails, ' ; '),
          array_to_string(phones, ' ; '), assistant_email, assistant_phone)`)}))
      or exists (select 1 from users where organization_id = ${organizationId}
        and id <> ${titular.id} and status <> 'removido'
        and (${tem(sql`concat_ws(' ; ', email, phone)`)}))
      -- Lead com o mesmo nome (ou sem nome) é o próprio titular, não "outro cadastro".
      or exists (select 1 from leads where organization_id = ${organizationId}
        and id <> ${titular.id} and anonymized_at is null
        and lower(trim(contact_name)) <> ${nome}
        and (${tem(sql`channel_handle`)}))
      or exists (select 1 from company_enrichment_fields where organization_id = ${organizationId}
        and ((${eh(sql`value::text`)}) or (${eh(sql`suggested_value::text`)})))
      or exists (select 1 from custom_field_values where organization_id = ${organizationId}
        and entity_id <> ${titular.id} and (${eh(sql`value_text`)}))
    ) as tem`.execute(trx);
  return r.rows[0]?.tem === true;
}

/**
 * Separa o contato que só o titular tem (troca) do compartilhado, como o telefone geral ou
 * contato@empresa (dúvida: trocar apagaria o dado da anotação de outra pessoa). Valor que não
 * identifica ninguém (vazio, ramal) também fica em dúvida: nunca é exclusivo.
 */
export async function separarContatos(
  trx: Transaction<Database>,
  organizationId: string,
  titular: { id: string; nome: string | null; emails: string[]; telefones: string[] },
): Promise<ContatosDoTitular> {
  const out: ContatosDoTitular = {
    emails: [],
    telefones: [],
    emailsEmDuvida: [],
    telefonesEmDuvida: [],
  };
  for (const e of titular.emails) {
    const dele = buildSubjectPatterns({ emails: [e] });
    const outro = dele.length === 0 || (await outroCadastroTem(trx, organizationId, titular, dele));
    (outro ? out.emailsEmDuvida : out.emails).push(e);
  }
  for (const t of titular.telefones) {
    const dele = buildSubjectPatterns({ phones: [t] });
    const outro = dele.length === 0 || (await outroCadastroTem(trx, organizationId, titular, dele));
    (outro ? out.telefonesEmDuvida : out.telefones).push(t);
  }
  return out;
}

const vezes = (n: number) => (n === 1 ? "1 vez" : `${n} vezes`);
const registros = (n: number) => (n === 1 ? "1 registro" : `${n} registros`);

/** O valor não entra no aviso: o resultado do pedido é copiado para a trilha. */
async function avisoDeContatoSemDono(
  trx: Transaction<Database>,
  organizationId: string,
  titularId: string,
  valores: string[],
): Promise<string> {
  const preenchidos = valores.filter((v) => v.trim() !== "");
  let n = 0;
  if (preenchidos.length > 0) {
    const lista = sql.join(preenchidos);
    const r = await sql<{ n: number }>`
      select count(*)::int as n from communications
      where organization_id = ${organizationId} and person_id is distinct from ${titularId}
        and (contact_email in (${lista}) or contact_phone in (${lista}))`.execute(trx);
    n = r.rows[0]?.n ?? 0;
  }
  return `E-mail ou telefone em branco ou incompleto (ramal, por exemplo) não identifica uma pessoa só: não foi usado para apagar conversas nem para trocar textos. Conversas sem vínculo com este cadastro gravadas com esse valor: ${n} (decida à mão).`;
}

/** Onde o titular aparece em texto e onde pode continuar aparecendo. Não devolve o nome. */
export async function alcanceNoTexto(
  trx: Transaction<Database>,
  organizationId: string,
  titular: {
    id: string;
    nome: string | null;
    emails: string[];
    telefones: string[];
    /** Só na prévia: conversas que o pedido vai apagar (na execução elas já saíram). */
    conversas?: string[];
  },
): Promise<AlcanceNoTexto> {
  const homonimos = await countNamesakes(trx, organizationId, {
    id: titular.id,
    name: titular.nome,
    contacts: [...titular.emails, ...titular.telefones],
  });
  const contatos = await separarContatos(trx, organizationId, titular);
  return alcancePorNomes(trx, organizationId, {
    ...titular,
    ...contatos,
    nomes: homonimos > 0 ? [] : [titular.nome],
    nomesEmDuvida: homonimos > 0 ? [titular.nome] : [],
  });
}

/** Qual nome pode ser trocado: só quando ninguém mais na organização se chama igual. */
export async function nomesDoTitular(
  trx: Transaction<Database>,
  organizationId: string,
  titular: { id: string; nome: string | null; emails: string[]; telefones: string[] },
): Promise<
  ContatosDoTitular & { nomes: Array<string | null>; nomesEmDuvida: Array<string | null> }
> {
  const homonimos = await countNamesakes(trx, organizationId, {
    id: titular.id,
    name: titular.nome,
    contacts: [...titular.emails, ...titular.telefones],
  });
  return {
    ...(await separarContatos(trx, organizationId, titular)),
    nomes: homonimos > 0 ? [] : [titular.nome],
    nomesEmDuvida: homonimos > 0 ? [titular.nome] : [],
  };
}

/** O alcance com a escolha do nome já feita (o worker a recebe no trabalho). */
export async function alcancePorNomes(
  trx: Transaction<Database>,
  organizationId: string,
  titular: {
    id: string;
    nome: string | null;
    emails: string[];
    telefones: string[];
    emailsEmDuvida?: string[];
    telefonesEmDuvida?: string[];
    conversas?: string[];
    nomes: Array<string | null>;
    nomesEmDuvida: Array<string | null>;
  },
): Promise<AlcanceNoTexto> {
  const { nomes, nomesEmDuvida } = titular;
  const homonimos = nomesEmDuvida.length;
  const achados = await findSubjectMentions(
    trx,
    organizationId,
    {
      emails: titular.emails,
      phones: titular.telefones,
      names: nomes,
      doubtNames: nomesEmDuvida,
      doubtEmails: titular.emailsEmDuvida,
      doubtPhones: titular.telefonesEmDuvida,
    },
    titular.nome,
    { id: titular.id, deletedCommunications: titular.conversas },
  );
  const podeFicar: string[] = [];
  if (homonimos > 0) {
    podeFicar.push(
      "O nome não foi trocado nos textos: há outro cadastro com o mesmo nome (ou um nome maior que o contém). Só e-mail e telefone saem; revise à mão.",
    );
  }
  if ((titular.nome ?? "").trim().split(/\s+/).length < 2) {
    podeFicar.push("Nome de uma palavra só não é procurado nos textos: pode ser outra pessoa.");
  }
  const emDuvida = [
    ...(titular.emailsEmDuvida ?? []).map((v) => ({ v, ok: identificaContato("email", v) })),
    ...(titular.telefonesEmDuvida ?? []).map((v) => ({ v, ok: identificaContato("telefone", v) })),
  ];
  const semDono = emDuvida.filter((c) => !c.ok).map((c) => c.v);
  if (semDono.length > 0) {
    podeFicar.push(await avisoDeContatoSemDono(trx, organizationId, titular.id, semDono));
  }
  const compartilhados = emDuvida.length - semDono.length;
  if (compartilhados > 0) {
    podeFicar.push(
      "E-mail ou telefone que outro cadastro ativo também tem não é trocado nos textos, e as conversas sem vínculo com este cadastro que o usam não são apagadas. No cadastro desta pessoa ele sai.",
    );
  }
  for (const m of achados.contatos) {
    podeFicar.push(
      `${m.lugar}: ${vezes(m.vezes)} com e-mail ou telefone que outro cadastro também tem (não trocado; decida à mão).`,
    );
  }
  for (const m of achados.duvidas) {
    podeFicar.push(
      `${m.lugar}: ${vezes(m.vezes)} em que o nome pode ser de outra pessoa (não trocado; decida à mão).`,
    );
  }
  const demandas = await contarDemandasQueCitam(trx, organizationId, {
    emails: titular.emails,
    phones: titular.telefones,
    names: nomes,
  });
  if (demandas > 0) podeFicar.push(avisoDeDemandas(demandas));
  for (const m of achados.primeiroNome) {
    podeFicar.push(`${m.lugar}: ${registros(m.vezes)} com o primeiro nome sozinho (não trocado).`);
  }
  for (const m of achados.soAviso) podeFicar.push(`${m.lugar}: ${vezes(m.vezes)} (não trocado).`);
  podeFicar.push(
    "CPF, CNPJ, RG e outros números de documento escritos em texto livre não são procurados nem trocados.",
    "Arquivos anexados, gravações e PDFs, inclusive propostas já geradas, não são abertos nem alterados.",
    "Cópias já enviadas ao CMPCP, por e-mail ou exportadas não mudam: peça a eliminação a quem recebeu.",
    "A trilha de auditoria não é alterada e pode guardar o texto anterior; só a rotina de retenção o anonimiza, no prazo.",
  );
  return {
    nomes,
    nomesEmDuvida,
    registros: achados.registros,
    trocas: achados.trocas,
    podeFicar,
    formas: achados.formas,
  };
}

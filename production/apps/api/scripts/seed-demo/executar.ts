import { randomInt, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { INestApplicationContext } from "@nestjs/common";
import { ConflictException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import {
  createDb,
  createPool,
  withScheduler,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_BOOTSTRAP_DB, KYSELY_DB } from "../../src/db/db.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import { ApprovalsService } from "../../src/modules/approvals/approvals.service.js";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { CalendarEventsService } from "../../src/modules/calendar-events/calendar-events.service.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { isValidCnpj } from "../../src/modules/cnpj-enrichment/cnpj.util.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { OrganizationsService } from "../../src/modules/organizations/organizations.service.js";
import { insertTaxonomySeeds } from "../../src/modules/organizations/taxonomy.seed.js";
import {
  POLITICA_PADRAO,
  violacoesDaPolitica,
} from "../../src/modules/password-policy/password-policy.core.js";
import { insertApprovalTierSeeds } from "../../src/modules/permissions/approval-tiers.seed.js";
import { PermissionProfilesService } from "../../src/modules/permissions/permission-profiles.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { PipelinesService } from "../../src/modules/pipelines/pipelines.service.js";
import { ProductsService } from "../../src/modules/products/products.service.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
import { SalesTargetsService } from "../../src/modules/sales-targets/sales-targets.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  CONTATOS,
  DOCUMENTOS,
  EMPRESAS,
  EQUIPES,
  EVENTOS,
  FUNIL_RENOVACAO,
  FUNIL_VENDAS,
  GESTOR_DA_EQUIPE,
  LEADS,
  META_DO_VISUALIZADOR,
  METAS_DO_MES,
  METAS_PESSOAIS,
  REUNIAO_DE_HOJE,
  OPORTUNIDADES,
  OPORTUNIDADE_DO_LEAD_CONVERTIDO,
  ORGANIZACAO,
  PRODUTOS,
  PROPOSTAS,
  SLUG_DA_ORGANIZACAO,
  TAREFAS_FIXAS,
  USUARIOS,
  type ChaveDeUsuario,
  type OportunidadeDeDemo,
} from "./dados.js";
import { gerarPdfFicticio } from "./pdf-ficticio.js";

/**
 * K-CRM-SEED (07/12/2026) — a semente fictícia de demonstração do CMCRM.
 *
 * Tudo passa pelos SERVIÇOS do produto, no contexto de cada pessoa (mesmo `viewerEmail` e mesmo
 * `TenantContext` que o guard HTTP monta), então RLS, escopo por perfil, alçada de desconto, trilha
 * de auditoria e automações valem como em produção. SQL direto existe em dois lugares e só neles,
 * ambos sob `withTenant` (RLS ligada) e ambos declarados:
 *   1. ativar a conta convidada (`convite-pendente` -> `ativo`): o produto ativa no primeiro
 *      acesso, e a semente simula esse aceite;
 *   2. RETRODATAR carimbos (`created_at`, `changed_at`, `completed_at`...) para os relatórios
 *      terem curva de 60 dias: os serviços carimbam "agora" e nenhum aceita data passada.
 *
 * Idempotência: cada entidade tem chave natural (e-mail, nome, título...) e só é criada se não
 * existir; a retrodatação só roda sobre o que esta execução criou. A segunda execução não grava nada.
 */

const DIA_MS = 86_400_000;
const TZ_SP_OFFSET_H = 3;

export interface OpcoesDaSemente {
  /**
   * Organização EXISTENTE (a pareada com o PreSales). Com ela, a semente roda em modo "usuários do
   * IdP": não cria conta nem senha, resolve cada personagem pelo e-mail e semeia dentro da
   * organização. Sem ela, é o modo local (organização nova + contas locais com senha).
   */
  organizacaoId?: string;
  /** Modo local: arquivo 0600 onde ficam as senhas das contas CRIADAS nesta execução. */
  arquivoDeSenhas?: string;
  /** "Hoje". Padrão: agora. */
  agora?: Date;
  log?: (linha: string) => void;
}

export interface ContagemPorEntidade {
  criados: number;
  existentes: number;
}

export interface RelatorioDaSemente {
  organizacaoId: string;
  organizacaoCriada: boolean;
  modo: "idp" | "local";
  contas: Array<{ email: string; perfil: string }>;
  /** Modo IdP: personagens sem usuário (ativo) na organização; seus registros ficam para a próxima rodada. */
  faltantes: Array<{ email: string; nome: string; perfil: string; motivo: string }>;
  /** Modo IdP: quantos registros de cada entidade esperam por um personagem faltante. */
  adiados: Record<string, number>;
  contagens: Record<string, ContagemPorEntidade>;
  avisos: string[];
}

type Id = { id: string };
interface Conta {
  id: string;
  email: string;
}

// ----------------------------------------------------------------------------- utilidades

export function digitoVerificadorCnpj(base: number[]): number {
  const pesos =
    base.length === 12
      ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
      : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const soma = base.reduce((acc, n, i) => acc + n * pesos[i]!, 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** CNPJ de filial 0001 com os dois dígitos verificadores calculados, formatado. */
export function cnpjFicticio(raiz: string): string {
  const base = [...raiz, "0", "0", "0", "1"].map(Number);
  const d1 = digitoVerificadorCnpj(base);
  const d2 = digitoVerificadorCnpj([...base, d1]);
  const n = [...base, d1, d2].join("");
  const formatado = `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
  if (!isValidCnpj(formatado)) throw new Error(`CNPJ fictício inválido para a raiz ${raiz}`);
  return formatado;
}

function sortearSenha(): string {
  const MAIUSCULAS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const MINUSCULAS = "abcdefghijkmnpqrstuvwxyz";
  const NUMEROS = "23456789";
  const ESPECIAIS = "!@#$%&*+-=?";
  const sortear = (conjunto: string): string => conjunto.charAt(randomInt(conjunto.length));
  const todos = MAIUSCULAS + MINUSCULAS + NUMEROS + ESPECIAIS;
  const caracteres = [
    sortear(MAIUSCULAS),
    sortear(MINUSCULAS),
    sortear(NUMEROS),
    sortear(ESPECIAIS),
  ];
  while (caracteres.length < 24) caracteres.push(sortear(todos));
  const senha = caracteres
    .map((caractere) => ({ caractere, chave: randomInt(2 ** 31) }))
    .sort((a, b) => a.chave - b.chave)
    .map((item) => item.caractere)
    .join("");
  if (violacoesDaPolitica(senha, POLITICA_PADRAO).length > 0)
    throw new Error("a senha sorteada não cumpriu a política padrão");
  return senha;
}

function slugDe(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** Hash simples e estável de texto, só para espalhar horários sem usar acaso. */
function espalhar(texto: string, modulo: number): number {
  let h = 0;
  for (const c of texto) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % modulo;
}

function dataRelativa(agora: Date, diasAtras: number, semente: string): Date {
  const base = new Date(agora.getTime() - diasAtras * DIA_MS);
  // 09h-17h de São Paulo (12h-20h UTC), espalhado por semente para não empilhar tudo no mesmo minuto.
  base.setUTCHours(12 + espalhar(semente, 8), espalhar(`${semente}m`, 60), 0, 0);
  return base.getTime() > agora.getTime() ? new Date(agora.getTime() - 3_600_000) : base;
}

function soData(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ----------------------------------------------------------------------------- execução

export async function semearDemo(
  app: INestApplicationContext,
  opcoes: OpcoesDaSemente,
): Promise<RelatorioDaSemente> {
  const agora = opcoes.agora ?? new Date();
  const log = opcoes.log ?? (() => undefined);
  const db = app.get<Kysely<Database>>(KYSELY_DB, { strict: false });
  const bootstrapDb = app.get<Kysely<Database>>(KYSELY_BOOTSTRAP_DB, { strict: false });
  // Retrodatação exige o dono das tabelas (o papel da aplicação não altera `opportunity_stage_history`
  // nem carimbos): usa `MIGRATOR_DATABASE_URL`, que a instalação já tem para migrar. Sem ela, o
  // cenário sai igual, só que com tudo carimbado "agora" (aviso no relatório).
  const urlDoOperador = process.env.MIGRATOR_DATABASE_URL;
  const operador = urlDoOperador ? createDb(createPool(urlDoOperador, 2)) : null;
  const retrodatar = async (fn: (trx: Kysely<Database>) => Promise<unknown>): Promise<void> => {
    if (operador) await fn(operador);
  };
  const get = <T>(token: new (...args: never[]) => T): T => app.get(token, { strict: false });

  const auth = get(AuthService);
  const usersTeams = get(UsersTeamsService);
  const pipelines = get(PipelinesService);
  const perfis = get(PermissionProfilesService);
  const products = get(ProductsService);
  const companies = get(CompaniesService);
  const people = get(PeopleService);
  const leads = get(LeadsService);
  const opportunities = get(OpportunitiesService);
  const proposals = get(ProposalsService);
  const approvals = get(ApprovalsService);
  const targets = get(SalesTargetsService);
  const calendar = get(CalendarEventsService);
  const tasks = get(TasksService);
  const meetings = get(MeetingsService);
  const activities = get(ActivitiesService);
  const documents = get(DocumentsService);
  const automations = get(AutomationRulesService);

  // Nada do que a semente grava pode sair para a internet: o enriquecimento por CNPJ consultaria
  // uma fonte pública com CNPJs que não existem. O enriquecimento do vídeo é feito ao vivo.
  (get(CnpjEnrichmentService) as unknown as { tryEnrich: () => Promise<null> }).tryEnrich =
    async () => null;

  const relatorio: RelatorioDaSemente = {
    organizacaoId: "",
    organizacaoCriada: false,
    modo: opcoes.organizacaoId ? "idp" : "local",
    contas: [],
    faltantes: [],
    adiados: {},
    contagens: {},
    avisos: [],
  };
  const contar = (entidade: string, criado: boolean): void => {
    const c = (relatorio.contagens[entidade] ??= { criados: 0, existentes: 0 });
    if (criado) c.criados++;
    else c.existentes++;
  };

  const modoIdp = relatorio.modo === "idp";
  const adiar = (entidade: string): void => {
    relatorio.adiados[entidade] = (relatorio.adiados[entidade] ?? 0) + 1;
  };

  // ------------------------------------------------------------------ organização
  const existente = await withScheduler(db, (trx) =>
    modoIdp
      ? trx
          .selectFrom("organizations")
          .select("id")
          .where("id", "=", opcoes.organizacaoId!)
          .executeTakeFirst()
      : trx
          .selectFrom("organizations")
          .select("id")
          .where("slug", "=", SLUG_DA_ORGANIZACAO)
          .executeTakeFirst(),
  );
  if (modoIdp && !existente)
    throw new Error(`organização ${opcoes.organizacaoId} não existe nesta instalação`);
  const senhasNovas: Array<{ email: string; perfil: string; senha: string }> = [];
  let orgId: string;
  if (existente) {
    orgId = existente.id;
    contar("organizacoes", false);
  } else {
    orgId = randomUUID();
    const admin = USUARIOS.find((u) => u.chave === "admin")!;
    await withTenant(bootstrapDb, { organizationId: orgId }, async (trx) => {
      await trx
        .insertInto("organizations")
        .values({
          id: orgId,
          name: ORGANIZACAO.nomeExibicao,
          slug: SLUG_DA_ORGANIZACAO,
          legal_name: ORGANIZACAO.razaoSocial,
          tax_id: cnpjFicticio(ORGANIZACAO.cnpjRaiz),
          country: ORGANIZACAO.pais,
          timezone: ORGANIZACAO.fusoHorario,
          currency: ORGANIZACAO.moeda,
          cnae_secondary: JSON.stringify([]),
        })
        .execute();
      await perfis.insertSystemProfiles(trx, orgId);
      // Hash descartável: a senha de verdade entra logo abaixo por `definirSenha`, o caminho único.
      await usersTeams.insertAdminUser(trx, {
        organizationId: orgId,
        email: admin.email,
        name: admin.nome,
        passwordHash: await hashPassword(sortearSenha()),
      });
      await usersTeams.insertTeams(trx, orgId, [...EQUIPES]);
      await pipelines.seedDefaultPipeline(trx, orgId);
      await insertApprovalTierSeeds(trx, orgId);
      await insertTaxonomySeeds(trx, orgId);
    });
    relatorio.organizacaoCriada = true;
    contar("organizacoes", true);
  }
  relatorio.organizacaoId = orgId;

  // ------------------------------------------------------------------ usuários
  const contexto = (conta?: Conta): TenantContext => ({
    organizationId: orgId,
    userId: conta?.id,
    actorUserId: conta?.id,
  });
  const lerConta = (email: string): Promise<Conta | undefined> =>
    withTenant(db, { organizationId: orgId }, (trx) =>
      trx.selectFrom("users").select(["id", "email"]).where("email", "=", email).executeTakeFirst(),
    );

  const contas = new Map<ChaveDeUsuario, Conta>();
  const adminDef = USUARIOS.find((u) => u.chave === "admin")!;
  const lerContaAtiva = (email: string) =>
    withTenant(db, { organizationId: orgId }, (trx) =>
      trx
        .selectFrom("users")
        .select(["id", "email", "status", "team_id as teamId"])
        .where("email", "=", email)
        .executeTakeFirst(),
    );
  const equipesDosUsuarios = new Map<ChaveDeUsuario, string | null>();

  if (modoIdp) {
    // Usuários do IdP: as contas já existem (criadas no CMIaM). Nada de conta nem senha aqui.
    for (const def of USUARIOS) {
      const achada = await lerContaAtiva(def.email);
      if (achada && achada.status === "ativo") {
        contas.set(def.chave, { id: achada.id, email: achada.email });
        equipesDosUsuarios.set(def.chave, achada.teamId ?? null);
        contar("usuarios", false);
      } else {
        relatorio.faltantes.push({
          email: def.email,
          nome: def.nome,
          perfil: def.rotuloDoPerfil,
          motivo: achada
            ? `usuário na organização com status "${achada.status}"`
            : "usuário inexistente",
        });
      }
    }
    if (!contas.has("admin"))
      throw new Error(
        `o administrador da organização (${adminDef.email}) não existe ativo na organização ${orgId}: sem ele a semente não roda`,
      );
  } else {
    const adminConta = (await lerConta(adminDef.email))!;
    contas.set("admin", adminConta);
  }
  const ctxAdmin = contexto(contas.get("admin"));

  if (!modoIdp) {
    const adminConta = contas.get("admin")!;
    if (relatorio.organizacaoCriada) {
      const senha = sortearSenha();
      await auth.definirSenha(ctxAdmin, { id: adminConta.id, organization_id: orgId }, senha, {
        exigirTrocaDepois: false,
      });
      senhasNovas.push({ email: adminDef.email, perfil: adminDef.rotuloDoPerfil, senha });
    }
    contar("usuarios", relatorio.organizacaoCriada);
  }
  if (modoIdp || relatorio.organizacaoCriada) {
    // A demo fica de pé por semanas: sem isto, o varredor de SLA (alerta aos 7 dias, reatribuição
    // aos 14) passaria a mexer nos donos e a notificar sobre oportunidades que a semente mantém abertas.
    await get(OrganizationsService).updateOperationalSettings(ctxAdmin, {
      slaAlertThresholdDays: 30,
      slaReassignThresholdDays: 60,
    } as never);
  }

  let equipes = await usersTeams.listTeams(ctxAdmin);
  // Equipe de cada papel da demo. No modo local a semente cria as equipes pelo nome. No modo IdP a
  // equipe é do CRM e pode já existir com outro nome (ex.: "Comercial", provisionada com os usuários):
  // vale a equipe em que os personagens JÁ estão; criar uma paralela deixaria o gestor sem ninguém
  // sob ele e o produto, com razão, negaria a ele as alçadas dos executivos.
  const equipeDoPapel = new Map<string, string>();
  if (modoIdp) {
    // CRM-SEED6: a equipe do papel é decidida pelos MEMBROS (onde os personagens já estão), nunca
    // primeiro pelo nome: uma rodada parcial anterior pode ter criado, pelo nome, uma equipe vazia, e
    // a semente passaria a ignorar a equipe real. Uma equipe só serve a um papel; o nome (equipe
    // vazia de rodada anterior, mantida pela trilha) e a criação ficam como último recurso.
    const emUso = new Set<string>();
    for (const nome of EQUIPES) {
      const votos = new Map<string, number>();
      for (const def of USUARIOS) {
        const t = def.equipe === nome ? equipesDosUsuarios.get(def.chave) : null;
        if (t && !emUso.has(t)) votos.set(t, (votos.get(t) ?? 0) + 1);
      }
      const maisVotada = [...votos.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
      const porNome = equipes.find((e) => e.name === nome && !emUso.has(e.id as string));
      const escolhida = maisVotada ?? (porNome?.id as string | undefined);
      if (escolhida) {
        equipeDoPapel.set(nome, escolhida);
        emUso.add(escolhida);
        continue;
      }
      await usersTeams.createTeam(ctxAdmin, { name: nome });
      equipes = await usersTeams.listTeams(ctxAdmin);
      const criada = equipes.find((e) => e.name === nome)!.id as string;
      equipeDoPapel.set(nome, criada);
      emUso.add(criada);
    }
    equipes = await usersTeams.listTeams(ctxAdmin);
  }
  const equipePorNome = modoIdp
    ? equipeDoPapel
    : new Map(equipes.map((e) => [e.name, e.id as string]));
  if (modoIdp) {
    for (const def of USUARIOS) {
      const c = contas.get(def.chave);
      if (!c || !def.equipe || equipesDosUsuarios.get(def.chave)) continue;
      try {
        await usersTeams.updateUserAssignment(ctxAdmin, c.id, {
          teamId: equipePorNome.get(def.equipe)!,
        });
      } catch (erro) {
        relatorio.avisos.push(
          `equipe de ${def.email} não atribuída: ${(erro as Error).message.slice(0, 100)}`,
        );
      }
    }
  }
  for (const def of modoIdp ? [] : USUARIOS.filter((u) => u.chave !== "admin")) {
    const ja = await lerConta(def.email);
    if (ja) {
      contas.set(def.chave, ja);
      contar("usuarios", false);
      continue;
    }
    const convite = await usersTeams.inviteUser(ctxAdmin, {
      name: def.nome,
      email: def.email,
      permissionProfileSlug: def.perfil!,
      teamId: def.equipe ? equipePorNome.get(def.equipe) : undefined,
    });
    const senha = sortearSenha();
    await auth.definirSenha(ctxAdmin, { id: convite.id, organization_id: orgId }, senha, {
      exigirTrocaDepois: false,
    });
    await withTenant(db, ctxAdmin, (trx) =>
      trx.updateTable("users").set({ status: "ativo" }).where("id", "=", convite.id).execute(),
    );
    contas.set(def.chave, { id: convite.id, email: def.email });
    senhasNovas.push({ email: def.email, perfil: def.rotuloDoPerfil, senha });
    contar("usuarios", true);
  }
  for (const def of USUARIOS)
    if (contas.has(def.chave))
      relatorio.contas.push({ email: def.email, perfil: def.rotuloDoPerfil });

  // As senhas só existem aqui e no arquivo 0600; nunca na saída (só no modo local).
  if (senhasNovas.length > 0) {
    const destino = opcoes.arquivoDeSenhas;
    if (!destino) throw new Error("modo local exige arquivoDeSenhas");
    mkdirSync(dirname(destino), { recursive: true, mode: 0o700 });
    const linhas = senhasNovas.map((s) => `${s.email}\t${s.perfil}\t${s.senha}\n`).join("");
    appendFileSync(destino, linhas, { mode: 0o600 });
    chmodSync(destino, 0o600);
  } else if (!modoIdp) {
    relatorio.avisos.push(
      "nenhuma conta nova: as senhas criadas na primeira execução não são recuperáveis; redefina pela tela de Usuários se precisar",
    );
  }

  const tem = (...chaves: ChaveDeUsuario[]): boolean => chaves.every((c) => contas.has(c));
  const conta = (chave: ChaveDeUsuario): Conta => contas.get(chave)!;
  const ctx = (chave: ChaveDeUsuario): TenantContext => contexto(conta(chave));
  const mail = (chave: ChaveDeUsuario): string => conta(chave).email;

  // Gestor das equipes
  for (const nome of EQUIPES) {
    const equipe = equipes.find((e) => e.id === equipePorNome.get(nome));
    const gestor = GESTOR_DA_EQUIPE[nome];
    if (!equipe || !gestor || !tem(gestor)) continue;
    if (!equipe.managerUserId) {
      await usersTeams.updateTeam(ctxAdmin, equipe.id as string, {
        managerUserId: conta(gestor).id,
      });
    } else if (equipe.managerUserId !== conta(gestor).id) {
      relatorio.avisos.push(
        `a equipe "${equipe.name}" já tem outro gestor; ${conta(gestor).email} não decide a alçada dela`,
      );
    }
  }

  // ------------------------------------------------------------------ funis
  const funilExistente = await withTenant(db, ctxAdmin, (trx) =>
    trx
      .selectFrom("pipelines")
      .select("id")
      .where("name", "=", FUNIL_RENOVACAO.nome)
      .executeTakeFirst(),
  );
  if (funilExistente) {
    contar("funis", false);
  } else {
    const funil = (await pipelines.createPipeline(ctxAdmin, {
      name: FUNIL_RENOVACAO.nome,
      dealType: FUNIL_RENOVACAO.dealType,
    })) as unknown as Id;
    for (const etapa of FUNIL_RENOVACAO.etapas) {
      await pipelines.createStage(ctxAdmin, funil.id, {
        name: etapa.nome,
        type: etapa.tipo,
        suggestedProbability: etapa.probabilidade,
      });
    }
    contar("funis", true);
  }
  contar("funis", false); // o padrão "Vendas Diretas" nasceu com a organização
  const etapas = await withTenant(db, ctxAdmin, (trx) =>
    trx
      .selectFrom("stages")
      .innerJoin("pipelines", "pipelines.id", "stages.pipeline_id")
      .select(["stages.id as id", "stages.name as nome", "pipelines.name as funil"])
      .execute(),
  );
  const etapaId = (nomeDaEtapa: string, renovacao: boolean): string => {
    const funil = renovacao ? FUNIL_RENOVACAO.nome : FUNIL_VENDAS;
    const achada = etapas.find((e) => e.funil === funil && e.nome === nomeDaEtapa);
    if (!achada) throw new Error(`etapa "${nomeDaEtapa}" não existe no funil "${funil}"`);
    return achada.id;
  };

  // ------------------------------------------------------------------ catálogo
  const produtoId = new Map<string, string>();
  for (const p of PRODUTOS) {
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx.selectFrom("products").select("id").where("code", "=", p.codigo).executeTakeFirst(),
    );
    if (ja) {
      produtoId.set(p.codigo, ja.id);
      contar("produtos", false);
      continue;
    }
    const criado = (await products.create(ctxAdmin, {
      code: p.codigo,
      name: p.nome,
      category: p.categoria,
      unit: p.unidade,
      referencePrice: p.preco,
      currency: "BRL",
      status: "ativo",
      tags: ["demo-ficticio"],
    })) as unknown as Id;
    produtoId.set(p.codigo, criado.id);
    contar("produtos", true);
  }

  // ------------------------------------------------------------------ empresas e pessoas
  const empresaId = new Map<string, string>();
  const pessoaId = new Map<string, string>();
  for (const [indice, e] of EMPRESAS.entries()) {
    const dono = e.dono;
    if (!tem(dono)) {
      adiar("empresas");
      continue;
    }
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx.selectFrom("companies").select("id").where("name", "=", e.nome).executeTakeFirst(),
    );
    let id: string;
    if (ja) {
      id = ja.id;
      contar("empresas", false);
    } else {
      const criada = (await companies.create(ctx(dono), mail(dono), {
        name: e.nome,
        legalName: e.nome,
        taxId: cnpjFicticio(e.raiz),
        domain: `${slugDe(e.chave)}.exemplo.invalid`,
        sector: e.setor,
        segment: e.segmento,
        type: e.tipo,
        ownerUserId: conta(dono).id,
        relationshipStatus: e.tipo === "cliente" ? "ativo" : "em prospecção",
        potential: e.potencial,
        origin: "Carteira da equipe comercial",
        tags: ["demo-ficticio", e.cidade],
      })) as unknown as Id;
      id = criada.id;
      contar("empresas", true);
    }
    empresaId.set(e.chave, id);

    for (const [i, cargo] of e.cargos.entries()) {
      const nome = CONTATOS[indice * 2 + i]!;
      const pj = await withTenant(db, ctxAdmin, (trx) =>
        trx.selectFrom("people").select("id").where("name", "=", nome).executeTakeFirst(),
      );
      if (pj) {
        pessoaId.set(`${e.chave}:${i}`, pj.id);
        contar("pessoas", false);
        continue;
      }
      const [primeiro, ...resto] = nome.split(" ");
      const local = slugDe(`${primeiro}.${resto[resto.length - 1]}`).replace(/-/g, ".");
      const criada = (await people.create(
        ctx(dono),
        {
          name: nome,
          title: cargo,
          emails: [`${local}@exemplo.invalid`],
          phones: [`+55 47 5550-01${String(indice * 2 + i + 10).padStart(2, "0")}`],
          influence: i === 0 ? "alta" : "media",
          decisionRole: i === 0 ? "decisor-economico" : "decisor-tecnico",
          ownerUserId: conta(dono).id,
          companyId: id,
          status: "ativo",
          preferredChannel: i === 0 ? "telefone" : "email",
          language: "pt",
          notes: "Contato principal da conta.",
        },
        mail(dono),
      )) as unknown as Id;
      pessoaId.set(`${e.chave}:${i}`, criada.id);
      contar("pessoas", true);
    }
  }

  // ------------------------------------------------------------------ oportunidades
  const oportunidadeId = new Map<string, string>();
  const donoDaOportunidade = new Map<string, ChaveDeUsuario>();
  for (const o of OPORTUNIDADES) {
    donoDaOportunidade.set(o.nome, o.dono);
    if (!tem(o.dono) || (o.presales && !tem("presales")) || !empresaId.has(o.empresa)) {
      adiar("oportunidades");
      continue;
    }
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx
        .selectFrom("opportunities")
        .select("id")
        .where("name", "=", o.nome)
        .where("company_id", "=", empresaId.get(o.empresa)!)
        .where("deleted_at", "is", null)
        .executeTakeFirst(),
    );
    if (ja) {
      oportunidadeId.set(o.nome, ja.id);
      contar("oportunidades", false);
      continue;
    }
    const id = await criarOportunidade(o);
    oportunidadeId.set(o.nome, id);
    contar("oportunidades", true);
  }

  async function criarOportunidade(o: OportunidadeDeDemo): Promise<string> {
    const renovacao = o.tipo === "renovacao";
    const criada = (await opportunities.create(ctx(o.dono), mail(o.dono), {
      name: o.nome,
      companyId: empresaId.get(o.empresa)!,
      dealType: o.tipo,
      ownerUserId: conta(o.dono).id,
      presalesUserId: o.presales ? conta("presales").id : undefined,
      origin: o.origem,
      value: o.valor,
      currency: "BRL",
      nextAction: o.proximaAcao,
      risks: o.riscos,
      expectedCloseDate: o.fechaEmDias
        ? soData(new Date(agora.getTime() + o.fechaEmDias * DIA_MS))
        : undefined,
    })) as unknown as Id;

    for (const m of o.movimentos) {
      const dataDoMovimento = dataRelativa(agora, m.diasAtras, `${o.nome}${m.etapa}${m.diasAtras}`);
      const fechamento = m.etapa === "Ganha" || m.etapa === "Renovado";
      const perda = m.etapa === "Perdida" || m.etapa === "Não Renovado";
      await opportunities.moveStage(ctx(o.dono), mail(o.dono), criada.id, {
        stageId: etapaId(m.etapa, renovacao),
        nextAction: fechamento || perda ? undefined : (o.proximaAcao ?? "Acompanhar a negociação"),
        expectedCloseDate:
          fechamento || perda
            ? soData(dataDoMovimento)
            : soData(new Date(agora.getTime() + (o.fechaEmDias ?? 20) * DIA_MS)),
        outcomeReason: perda ? (m.motivoDaPerda ?? "Motivo não informado") : undefined,
      });
    }

    // Retrodatação: um carimbo por linha do histórico, na ordem em que foram gravadas.
    const datas = [
      dataRelativa(agora, o.criadaHa, `${o.nome}criada`),
      ...o.movimentos.map((m) =>
        dataRelativa(agora, m.diasAtras, `${o.nome}${m.etapa}${m.diasAtras}`),
      ),
    ];
    for (let i = 1; i < datas.length; i++) {
      if (datas[i]!.getTime() <= datas[i - 1]!.getTime())
        datas[i] = new Date(datas[i - 1]!.getTime() + 3_600_000);
    }
    const ultima = o.movimentos[o.movimentos.length - 1];
    const fechada =
      ultima?.etapa === "Ganha" ||
      ultima?.etapa === "Perdida" ||
      ultima?.etapa === "Renovado" ||
      ultima?.etapa === "Não Renovado";
    await retrodatar(async (trx) => {
      const historico = await trx
        .selectFrom("opportunity_stage_history")
        .select("id")
        .where("opportunity_id", "=", criada.id)
        .orderBy("changed_at", "asc")
        .execute();
      for (const [i, linha] of historico.entries()) {
        await trx
          .updateTable("opportunity_stage_history")
          .set({ changed_at: datas[i]!.toISOString() } as never)
          .where("id", "=", linha.id)
          .execute();
      }
      await trx
        .updateTable("opportunities")
        .set({
          created_at: datas[0]!.toISOString(),
          // Aberta com contato recente: o varredor de SLA reatribui oportunidade parada e alerta o dono.
          last_contact_at: (fechada
            ? datas[datas.length - 1]!
            : dataRelativa(agora, 1 + espalhar(o.nome, 5), `${o.nome}contato`)
          ).toISOString(),
        } as never)
        .where("id", "=", criada.id)
        .execute();
    });
    return criada.id;
  }

  // ------------------------------------------------------------------ propostas e alçadas
  for (const p of PROPOSTAS) {
    const oppId = oportunidadeId.get(p.oportunidade);
    if (!oppId) {
      if (!modoIdp)
        throw new Error(`proposta aponta para oportunidade inexistente: ${p.oportunidade}`);
      adiar("propostas");
      continue;
    }
    const jaTem = await withTenant(db, ctxAdmin, (trx) =>
      trx
        .selectFrom("proposals")
        .select("id")
        .where("opportunity_id", "=", oppId)
        .executeTakeFirst(),
    );
    const donoChave = donoDaOportunidade.get(p.oportunidade)!;
    // Quem decide a alçada é o gestor DIRETO de quem criou a proposta (ou o Administrador, que o
    // produto também autoriza). Na organização real o gestor da equipe pode ser outra pessoa que não
    // a gestora da semente; então decide quem de fato tem esse papel agora: a gestora, se ela é o
    // gestor da equipe do dono; senão o Administrador. Nunca se troca o gestor da equipe.
    const decisor = async (): Promise<ChaveDeUsuario> => {
      const gestorDaEquipe = await withTenant(db, ctxAdmin, (trx) =>
        trx
          .selectFrom("users")
          .innerJoin("teams", "teams.id", "users.team_id")
          .select("teams.manager_user_id as gestorId")
          .where("users.id", "=", conta(donoChave).id)
          .executeTakeFirst(),
      );
      return tem("gestora") && gestorDaEquipe?.gestorId === conta("gestora").id
        ? "gestora"
        : "admin";
    };
    const decidirPendentes = async (aprovacaoId: string, itens: Id[]) => {
      const quem = await decisor();
      for (const item of itens) {
        await approvals.decideItem(ctx(quem), mail(quem), aprovacaoId, item.id, {
          decision: "aprovado",
          justification: "Desconto dentro da alçada da gestão, cliente estratégico da região.",
        });
      }
    };
    if (jaTem) {
      // Retomada: uma rodada interrompida pode ter deixado a alçada pendente; decide o que falta.
      if (p.desfecho === "aprovada-e-enviada") {
        const pendente = await withTenant(db, ctxAdmin, (trx) =>
          trx
            .selectFrom("approvals")
            .select("id")
            .where("related_proposal_id", "=", jaTem.id)
            .where("status", "in", ["pendente", "parcial"])
            .executeTakeFirst(),
        );
        if (pendente) {
          const itens = await withTenant(db, ctxAdmin, (trx) =>
            trx
              .selectFrom("approval_items")
              .select("id")
              .where("approval_id", "=", pendente.id)
              .where("status", "=", "pendente")
              .execute(),
          );
          await decidirPendentes(pendente.id, itens as unknown as Id[]);
          contar("propostas", true);
          continue;
        }
      }
      contar("propostas", false);
      continue;
    }
    const criada = (await proposals.create(ctx(donoChave), mail(donoChave), {
      opportunityId: oppId,
      currency: "BRL",
      validUntil: soData(new Date(agora.getTime() + 30 * DIA_MS)),
      conditions: p.condicoes,
      responsibleUserId: conta(donoChave).id,
      items: p.itens.map((i) => ({
        productId: produtoId.get(i.produto)!,
        quantity: i.quantidade,
        discountPercent: i.desconto ?? 0,
      })),
    })) as unknown as Id;

    const enviar = () => approvals.submitProposal(ctx(donoChave), mail(donoChave), criada.id);
    const resultado = (await enviar()) as unknown as {
      requiresApproval: boolean;
      approval?: { id: string; items: Id[] };
    };

    if (p.desfecho === "aprovada-e-enviada") {
      const aprovacao = resultado.approval!;
      await decidirPendentes(aprovacao.id, aprovacao.items);
      // Decididos todos os itens, o produto envia a proposta sozinho (ver `ApprovalsService.decideItem`).
    } else if (p.desfecho === "aceita" || p.desfecho === "recusada") {
      await proposals.update(ctx(donoChave), mail(donoChave), criada.id, {
        status: p.desfecho,
      } as never);
    } else if (p.desfecho === "enviada" && resultado.requiresApproval) {
      relatorio.avisos.push(
        `proposta de "${p.oportunidade}" caiu em alçada; esperado envio direto`,
      );
    }

    const criadaEm = dataRelativa(agora, p.criadaHa, `${p.oportunidade}proposta`);
    await retrodatar(async (trx) => {
      await trx
        .updateTable("proposals")
        .set({
          created_at: criadaEm.toISOString(),
          sent_at: sql`case when sent_at is null then null else ${new Date(criadaEm.getTime() + 2 * 3_600_000).toISOString()}::timestamptz end`,
        } as never)
        .where("id", "=", criada.id)
        .execute();
      await trx
        .updateTable("approvals")
        .set({ created_at: new Date(criadaEm.getTime() + 3_600_000).toISOString() } as never)
        .where("related_proposal_id", "=", criada.id)
        .execute();
      // Alçada pendente não escala sozinha antes da gravação do vídeo (o varredor sobe de nível no prazo).
      await trx
        .updateTable("approvals")
        .set({ deadline_at: new Date(agora.getTime() + 21 * DIA_MS).toISOString() } as never)
        .where("related_proposal_id", "=", criada.id)
        .where("status", "=", "pendente")
        .execute();
      const aprovacoes = await trx
        .selectFrom("approvals")
        .select("id")
        .where("related_proposal_id", "=", criada.id)
        .execute();
      if (aprovacoes.length > 0) {
        await trx
          .updateTable("approval_items")
          .set({ decided_at: new Date(criadaEm.getTime() + 5 * 3_600_000).toISOString() } as never)
          .where("decided_at", "is not", null)
          .where(
            "approval_id",
            "in",
            aprovacoes.map((a) => a.id),
          )
          .execute();
      }
    });
    contar("propostas", true);
  }

  // ------------------------------------------------------------------ leads
  for (const [i, l] of LEADS.entries()) {
    if (
      !tem(l.dono) ||
      (l.status === "convertido" && !empresaId.has(OPORTUNIDADE_DO_LEAD_CONVERTIDO.empresa))
    ) {
      adiar("leads");
      continue;
    }
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx.selectFrom("leads").select("id").where("channel_handle", "=", l.canal).executeTakeFirst(),
    );
    if (ja) {
      contar("leads", false);
      continue;
    }
    const criado = (await leads.create(
      ctx(l.dono),
      {
        contactName: l.contato,
        origin: l.origem,
        channelHandle: l.canal,
        message: l.mensagem,
        ownerUserId: conta(l.dono).id,
      },
      mail(l.dono),
    )) as unknown as Id;
    if (l.status === "convertido") {
      const alvo = OPORTUNIDADE_DO_LEAD_CONVERTIDO;
      await leads.convert(ctx(l.dono), mail(l.dono), criado.id, {
        companyId: empresaId.get(alvo.empresa)!,
        opportunityName: alvo.nome,
        value: alvo.valor,
        ownerUserId: conta(l.dono).id,
      });
    } else if (l.status !== "novo") {
      await leads.update(ctx(l.dono), mail(l.dono), criado.id, {
        status: l.status,
        ...(l.status === "descartado" ? { statusReason: "Sem projeto definido" } : {}),
      });
    }
    await retrodatar((trx) =>
      trx
        .updateTable("leads")
        .set({
          created_at: dataRelativa(agora, 3 + i * 6, `lead${l.canal}`).toISOString(),
        } as never)
        .where("id", "=", criado.id)
        .execute(),
    );
    contar("leads", true);
  }

  // ------------------------------------------------------------------ atividades (histórico)
  const KINDS = ["ligacao", "reuniao", "email", "reuniao", "nota"] as const;
  for (const o of OPORTUNIDADES) {
    const oppId = oportunidadeId.get(o.nome);
    if (!oppId) {
      adiar("atividades");
      continue;
    }
    const marcos = [
      { etapa: "Abertura", dias: o.criadaHa },
      ...o.movimentos.map((m) => ({ etapa: m.etapa as string, dias: m.diasAtras })),
    ];
    for (const [i, marco] of marcos.entries()) {
      const kind = KINDS[(i + espalhar(o.nome, 5)) % KINDS.length]!;
      const assunto = `${marco.etapa} — ${o.nome.slice(0, 52)}`;
      const ja = await withTenant(db, ctxAdmin, (trx) =>
        trx
          .selectFrom("activities")
          .select("id")
          .where("opportunity_id", "=", oppId)
          .where("subject", "=", assunto)
          .executeTakeFirst(),
      );
      if (ja) {
        contar("atividades", false);
        continue;
      }
      await activities.create(ctx(o.dono), mail(o.dono), {
        kind,
        subject: assunto,
        notes:
          kind === "reuniao"
            ? "Reunião de acompanhamento com o cliente."
            : "Contato de acompanhamento com o cliente.",
        occurredAt: dataRelativa(agora, marco.dias, `${assunto}${kind}`).toISOString(),
        companyId: empresaId.get(o.empresa)!,
        opportunityId: oppId,
        personId: pessoaId.get(`${o.empresa}:${i % 2}`),
      });
      contar("atividades", true);
    }
  }

  // ------------------------------------------------------------------ tarefas
  const todasAsTarefas = [
    ...TAREFAS_FIXAS,
    ...OPORTUNIDADES.filter((o) => o.proximaAcao).map((o, i) => ({
      titulo: `Próximo passo: ${o.proximaAcao}`.slice(0, 120),
      responsavel: o.dono,
      venceEmDias: 2 + (i % 9),
      prioridade: (i % 3 === 0 ? "alta" : "media") as "alta" | "media",
      oportunidade: o.nome,
      concluidaHa: undefined as number | undefined,
    })),
  ];
  for (const t of todasAsTarefas) {
    const optDono = t.oportunidade
      ? OPORTUNIDADES.find((o) => o.nome === t.oportunidade)?.dono
      : undefined;
    if (
      !tem(t.responsavel) ||
      (optDono && !tem(optDono)) ||
      (t.oportunidade && !oportunidadeId.has(t.oportunidade))
    ) {
      adiar("tarefas");
      continue;
    }
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx
        .selectFrom("tasks")
        .select("id")
        .where("title", "=", t.titulo)
        .where("assignee_user_id", "=", conta(t.responsavel).id)
        .executeTakeFirst(),
    );
    if (ja) {
      contar("tarefas", false);
      continue;
    }
    const oppId = t.oportunidade ? oportunidadeId.get(t.oportunidade) : undefined;
    const opp = t.oportunidade ? OPORTUNIDADES.find((o) => o.nome === t.oportunidade) : undefined;
    // Quem cadastra é o dono da oportunidade (o único com escopo sobre ela); o responsável é só o destino.
    const autor = opp ? opp.dono : t.responsavel;
    const vence = new Date(agora.getTime() + t.venceEmDias * DIA_MS);
    vence.setUTCHours(20, 0, 0, 0);
    const criada = (await tasks.create(ctx(autor), mail(autor), {
      title: t.titulo,
      description: "Acompanhamento comercial da oportunidade.",
      assigneeUserId: conta(t.responsavel).id,
      priority: t.prioridade,
      dueAt: vence.toISOString(),
      opportunityId: oppId,
      companyId: opp ? empresaId.get(opp.empresa) : undefined,
      origin: "manual",
    })) as unknown as Id;
    if (t.concluidaHa !== undefined) {
      // Quem conclui é quem enxerga a tarefa: o responsável (o escopo de tarefa é do responsável;
      // o dono da oportunidade, que só a cadastrou, não a vê e receberia 404).
      await tasks.complete(ctx(t.responsavel), mail(t.responsavel), criada.id);
      const concluida = dataRelativa(agora, t.concluidaHa, `${t.titulo}concluida`);
      await retrodatar((trx) =>
        trx
          .updateTable("tasks")
          .set({
            completed_at: concluida.toISOString(),
            created_at: new Date(concluida.getTime() - 3 * DIA_MS).toISOString(),
          } as never)
          .where("id", "=", criada.id)
          .execute(),
      );
    }
    contar("tarefas", true);
  }

  // ------------------------------------------------------------------ agenda da semana
  const spAgora = new Date(agora.getTime() - TZ_SP_OFFSET_H * 3_600_000);
  const diaSp = spAgora.getUTCDay() === 0 ? 7 : spAgora.getUTCDay();
  const segunda = Date.UTC(
    spAgora.getUTCFullYear(),
    spAgora.getUTCMonth(),
    spAgora.getUTCDate() - (diaSp - 1),
  );
  for (const ev of EVENTOS) {
    if (!tem(ev.organizador, ...ev.participantes)) {
      adiar("eventos"); // o evento nasce completo, com todos os participantes
      continue;
    }
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx
        .selectFrom("calendar_events")
        .select("id")
        .where("title", "=", ev.titulo)
        .executeTakeFirst(),
    );
    if (ja) {
      contar("eventos", false);
      continue;
    }
    const inicio = new Date(
      segunda +
        (ev.diaDaSemana - 1) * DIA_MS +
        (ev.hora + TZ_SP_OFFSET_H) * 3_600_000 +
        ev.minuto * 60_000,
    );
    await calendar.create(ctx(ev.organizador), mail(ev.organizador), {
      title: ev.titulo,
      description: "Compromisso da agenda comercial da semana.",
      location: ev.local,
      startsAt: inicio.toISOString(),
      endsAt: new Date(inicio.getTime() + ev.duracaoMin * 60_000).toISOString(),
      timezone: ORGANIZACAO.fusoHorario,
      attendeeUserIds: ev.participantes.map((p) => conta(p).id),
    });
    contar("eventos", true);
  }

  // ------------------------------------------------------------------ metas do mês
  const ano = spAgora.getUTCFullYear();
  const mes = spAgora.getUTCMonth();
  const periodStart = soData(new Date(Date.UTC(ano, mes, 1)));
  const periodEnd = soData(new Date(Date.UTC(ano, mes + 1, 0)));
  const acharMeta = (metricKey: string, userId: string | null, teamId: string | null) =>
    withTenant(db, ctxAdmin, async (trx) => {
      let q = trx
        .selectFrom("sales_targets")
        .select("id")
        .where("metric_key", "=", metricKey)
        .where("period_start", "=", periodStart as never);
      q = userId ? q.where("user_id", "=", userId) : q.where("user_id", "is", null);
      q = teamId ? q.where("team_id", "=", teamId) : q.where("team_id", "is", null);
      return q.executeTakeFirst();
    });
  const garantirMeta = async (
    metricKey: string,
    valor: number,
    alvo: { userId?: string; teamId?: string },
    pai?: string,
    rotulo?: string,
    /** Meta PESSOAL (`source = "pessoal"`): quem a cadastra é o próprio dono; sem pai na cascata. */
    pessoal?: ChaveDeUsuario,
  ): Promise<string> => {
    const ja = await acharMeta(metricKey, alvo.userId ?? null, alvo.teamId ?? null);
    if (ja) {
      contar("metas", false);
      return ja.id;
    }
    try {
      const autor: ChaveDeUsuario = pessoal ?? "diretora";
      const criada = (await targets.create(ctx(autor), mail(autor), {
        metricKey,
        periodStart,
        periodEnd,
        targetValue: valor,
        userId: pessoal ? undefined : alvo.userId,
        teamId: alvo.teamId,
        parentTargetId: pai,
        label: rotulo,
        currency: "BRL",
        ...(pessoal ? { source: "pessoal" } : {}),
      } as never)) as unknown as Id;
      contar("metas", true);
      return criada.id;
    } catch (erro) {
      if (erro instanceof ConflictException) {
        const apos = await acharMeta(metricKey, alvo.userId ?? null, alvo.teamId ?? null);
        if (apos) {
          contar("metas", false);
          return apos.id;
        }
      }
      throw erro;
    }
  };
  if (!tem("diretora")) {
    adiar("metas"); // a diretora comercial é quem cadastra as metas
  } else {
    const equipeComercial = equipePorNome.get(EQUIPES[0])!;
    const metaOrg = await garantirMeta(
      "receita_ganha",
      METAS_DO_MES.organizacao.receita,
      {},
      undefined,
      "Receita do mês — organização",
    );
    const metaEquipe = await garantirMeta(
      "receita_ganha",
      METAS_DO_MES.equipe.receita,
      { teamId: equipeComercial },
      metaOrg,
      "Receita do mês — equipe comercial",
    );
    await garantirMeta(
      "negocios_ganhos",
      METAS_DO_MES.organizacao.negocios,
      {},
      undefined,
      "Negócios ganhos — organização",
    );
    for (const pessoa of METAS_DO_MES.pessoas) {
      if (!tem(pessoa.chave)) {
        adiar("metas");
        continue;
      }
      await garantirMeta(
        "receita_ganha",
        pessoa.receita,
        { userId: conta(pessoa.chave).id },
        metaEquipe,
        "Receita do mês",
      );
      await garantirMeta(
        "reunioes_realizadas",
        pessoa.reunioes,
        { userId: conta(pessoa.chave).id },
        undefined,
        "Reuniões do mês",
      );
    }
    // CRM-VIDEO1 D3: a tela "Minhas metas pessoais" lista só `source = "pessoal"`; as metas que a
    // diretora cadastra para os executivos são de liderança. Cada executivo cadastra a sua.
    for (const m of METAS_PESSOAIS) {
      if (!tem(m.chave)) {
        adiar("metas");
        continue;
      }
      await garantirMeta(
        m.metricKey,
        m.valor,
        { userId: conta(m.chave).id },
        undefined,
        m.rotulo,
        m.chave,
      );
    }
    // CRM-L3b: a Visualizadora lê só a PRÓPRIA meta; a diretora cadastra uma para ela.
    if (!tem(META_DO_VISUALIZADOR.chave)) {
      adiar("metas");
    } else {
      await garantirMeta(
        META_DO_VISUALIZADOR.metricKey,
        META_DO_VISUALIZADOR.valor,
        { userId: conta(META_DO_VISUALIZADOR.chave).id },
        undefined,
        META_DO_VISUALIZADOR.rotulo,
      );
    }
  }

  // ------------------------------------------------------------------ reunião do dia do Diego
  // CRM-VIDEO1 D3: "Reuniões de hoje" do Meu Dia lê `meetings` (não a agenda). Relativa ao dia em que
  // a semente roda; idempotente por título + dia + criador.
  {
    const r = REUNIAO_DE_HOJE;
    const oppId = oportunidadeId.get(r.oportunidade);
    if (!tem(r.dono) || !oppId) {
      adiar("reunioes");
    } else {
      const quando = new Date(
        Date.UTC(
          spAgora.getUTCFullYear(),
          spAgora.getUTCMonth(),
          spAgora.getUTCDate(),
          r.hora + TZ_SP_OFFSET_H,
          r.minuto,
        ),
      );
      const inicioDoDia = new Date(
        quando.getTime() - (r.hora + TZ_SP_OFFSET_H) * 3_600_000 - r.minuto * 60_000,
      );
      const jaHoje = await withTenant(db, ctxAdmin, (trx) =>
        trx
          .selectFrom("meetings")
          .select("id")
          .where("title", "=", r.titulo)
          .where("created_by_user_id", "=", conta(r.dono).id)
          .where("scheduled_at", ">=", inicioDoDia.toISOString() as never)
          .where(
            "scheduled_at",
            "<",
            new Date(inicioDoDia.getTime() + DIA_MS).toISOString() as never,
          )
          .executeTakeFirst(),
      );
      if (jaHoje) {
        contar("reunioes", false);
      } else {
        await meetings.create(ctx(r.dono), mail(r.dono), {
          title: r.titulo,
          kind: "externa",
          companyId: empresaId.get(OPORTUNIDADES.find((o) => o.nome === r.oportunidade)!.empresa),
          opportunityId: oppId,
          scheduledAt: quando.toISOString(),
          attendeeNames: r.participantes,
        } as never);
        contar("reunioes", true);
      }
    }
  }

  // ------------------------------------------------------------------ documentos fictícios
  for (const d of DOCUMENTOS) {
    const oppId = oportunidadeId.get(d.oportunidade);
    if (!oppId) {
      if (!modoIdp)
        throw new Error(`documento aponta para oportunidade inexistente: ${d.oportunidade}`);
      adiar("documentos");
      continue;
    }
    const ja = await withTenant(db, ctxAdmin, (trx) =>
      trx
        .selectFrom("documents")
        .select("id")
        .where("opportunity_id", "=", oppId)
        .where("file_name", "=", d.arquivo)
        .executeTakeFirst(),
    );
    if (ja) {
      contar("documentos", false);
      continue;
    }
    const donoChave = donoDaOportunidade.get(d.oportunidade)!;
    try {
      await documents.upload(ctx(donoChave), mail(donoChave), {
        fileName: d.arquivo,
        declaredMimeType: "application/pdf",
        data: gerarPdfFicticio(d.titulo),
        companyId: empresaId.get(OPORTUNIDADES.find((o) => o.nome === d.oportunidade)!.empresa),
        opportunityId: oppId,
      });
    } catch (erro) {
      // O arquivo e a linha já existem; o que falha sem o worker é só o disparo do processamento.
      relatorio.avisos.push(`documento ${d.arquivo}: ${(erro as Error).message.slice(0, 120)}`);
    }
    const gravado = await withTenant(db, ctxAdmin, (trx) =>
      trx
        .selectFrom("documents")
        .select("id")
        .where("opportunity_id", "=", oppId)
        .where("file_name", "=", d.arquivo)
        .executeTakeFirst(),
    );
    if (gravado) {
      await retrodatar((trx) =>
        trx
          .updateTable("documents")
          .set({ created_at: dataRelativa(agora, 10, d.arquivo).toISOString() } as never)
          .where("id", "=", gravado.id)
          .execute(),
      );
      contar("documentos", true);
    }
  }

  // ------------------------------------------------------------------ automações (por último: não disparam sobre a própria semente)
  const regras = await automations.list(ctxAdmin);
  const nomesDasRegras = new Set(regras.map((r) => r.name));
  const modelos = [
    {
      name: "Nova oportunidade: qualificar e levantar requisitos",
      entityType: "opportunity" as const,
      triggerType: "registro_criado" as const,
      actionType: "criar_tarefa" as const,
      actionPayload: {
        title: "Qualificar a oportunidade e levantar requisitos",
        priority: "media",
      },
      enabled: true,
    },
    {
      name: "Mudança de etapa: avisar os administradores",
      entityType: "opportunity" as const,
      triggerType: "mudanca_etapa" as const,
      actionType: "notificar" as const,
      actionPayload: {
        target: "org_admins",
        title: "Uma oportunidade mudou de etapa",
        route: "/app/opportunities",
      },
      enabled: false,
    },
  ];
  for (const m of modelos) {
    if (nomesDasRegras.has(m.name)) {
      contar("automacoes", false);
      continue;
    }
    await automations.create(ctxAdmin, m as never);
    contar("automacoes", true);
  }

  await operador?.destroy();
  if (!operador)
    relatorio.avisos.push(
      "MIGRATOR_DATABASE_URL ausente: as datas não foram retrodatadas (tudo carimbado agora)",
    );
  log(`semente concluída (organização ${orgId})`);
  return relatorio;
}

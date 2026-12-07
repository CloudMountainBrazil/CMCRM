/**
 * Dados FICTÍCIOS da semente de demonstração (K-CRM-SEED, 07/12/2026).
 *
 * Nenhum nome, empresa, órgão, CNPJ, e-mail ou telefone aqui existe. Regras da casa para este
 * arquivo (conferidas por `test/integration/seed-demo.spec.ts`):
 *  - e-mails sempre `@exemplo.invalid` (TLD reservado, nunca resolve);
 *  - CNPJ com dígitos verificadores válidos (o produto valida), na raiz `99.9xx.xxx`, fora da
 *    numeração emitida pela Receita, e cada empresa leva a tag `demo-ficticio`;
 *  - telefones no bloco `5550-01xx`, que não é atribuído a assinante;
 *  - as três pessoas da equipe vendedora que aparecem no vídeo (Rafael Albuquerque, Mariana Costa,
 *    Helena Duarte) nunca figuram como contato de cliente;
 *  - o Instituto Municipal de Gestão Urbana de Serra Lunar NÃO existe aqui: é o caso "projeto que
 *    chega ao pré-vendas sem cliente nem oportunidade no CRM", feito ao vivo no vídeo.
 *
 * Todo prazo é relativo a "hoje": `diasAtras: 12` é doze dias antes do dia em que o comando roda.
 */

export const SLUG_DA_ORGANIZACAO = "serra-alta-demo";
export const DOMINIO_DE_EMAIL = "exemplo.invalid";

export const ORGANIZACAO = {
  nomeExibicao: "CloudMountain Demonstração",
  razaoSocial: "Serra Alta Integração de Sistemas Ltda",
  /** Fictício, DV válido. */
  cnpjRaiz: "99900001",
  pais: "BR",
  fusoHorario: "America/Sao_Paulo",
  moeda: "BRL",
};

export const EQUIPES = ["Comercial Corporativo e Governo", "Engenharia de Pré-venda"] as const;

export type ChaveDeUsuario =
  "admin" | "diretora" | "gestora" | "exec1" | "exec2" | "presales" | "visualizador";

export interface UsuarioDeDemo {
  chave: ChaveDeUsuario;
  nome: string;
  email: string;
  /** Slug do perfil de acesso de sistema; `null` = administrador (papel `org_admin`). */
  perfil: string | null;
  equipe: (typeof EQUIPES)[number] | null;
  rotuloDoPerfil: string;
}

const email = (local: string) => `${local}@${DOMINIO_DE_EMAIL}`;

export const USUARIOS: UsuarioDeDemo[] = [
  {
    chave: "admin",
    nome: "Henrique Tavares",
    email: email("henrique.tavares"),
    perfil: null,
    equipe: null,
    rotuloDoPerfil: "Administrador da organização",
  },
  {
    chave: "diretora",
    nome: "Helena Duarte",
    email: email("helena.duarte"),
    perfil: "diretor-comercial",
    equipe: null,
    rotuloDoPerfil: "Diretor Comercial",
  },
  {
    chave: "gestora",
    nome: "Mariana Costa",
    email: email("mariana.costa"),
    perfil: "gestor-comercial",
    equipe: EQUIPES[0],
    rotuloDoPerfil: "Gestor Comercial",
  },
  {
    chave: "exec1",
    nome: "Thiago Nogueira",
    email: email("thiago.nogueira"),
    perfil: "executivo-comercial",
    equipe: EQUIPES[0],
    rotuloDoPerfil: "Executivo Comercial",
  },
  {
    chave: "exec2",
    nome: "Camila Brandão",
    email: email("camila.brandao"),
    perfil: "executivo-comercial",
    equipe: EQUIPES[0],
    rotuloDoPerfil: "Executivo Comercial",
  },
  {
    chave: "presales",
    nome: "Rafael Albuquerque",
    email: email("rafael.albuquerque"),
    perfil: "pre-vendas",
    equipe: EQUIPES[1],
    rotuloDoPerfil: "Pré-vendas (Engenheiro de Pré-venda)",
  },
  {
    chave: "visualizador",
    nome: "Patrícia Moreira",
    email: email("patricia.moreira"),
    perfil: "visualizador",
    equipe: null,
    rotuloDoPerfil: "Visualizador",
  },
];

/** Gestor de cada equipe (a equipe da Mariana tem os dois executivos). */
export const GESTOR_DA_EQUIPE: Record<(typeof EQUIPES)[number], ChaveDeUsuario> = {
  [EQUIPES[0]]: "gestora",
  [EQUIPES[1]]: "presales",
};

// ----------------------------------------------------------------------------- catálogo

export interface ProdutoDeDemo {
  codigo: string;
  nome: string;
  categoria: string;
  unidade: string;
  preco: number;
}

export const PRODUTOS: ProdutoDeDemo[] = [
  {
    codigo: "CFTV-CAM-IP4",
    nome: "Câmera IP 4 MP fixa, uso externo",
    categoria: "CFTV",
    unidade: "un",
    preco: 1850,
  },
  {
    codigo: "CFTV-CAM-PTZ",
    nome: "Câmera PTZ 30x, uso externo",
    categoria: "CFTV",
    unidade: "un",
    preco: 9400,
  },
  {
    codigo: "CFTV-NVR64",
    nome: "Gravador de vídeo em rede, 64 canais",
    categoria: "CFTV",
    unidade: "un",
    preco: 28500,
  },
  {
    codigo: "CFTV-VMS-CH",
    nome: "Licença de software de gerenciamento de vídeo, por canal",
    categoria: "CFTV",
    unidade: "canal",
    preco: 420,
  },
  {
    codigo: "ACE-LEITOR-FAC",
    nome: "Leitor de controle de acesso com reconhecimento facial",
    categoria: "Controle de acesso",
    unidade: "un",
    preco: 5600,
  },
  {
    codigo: "ACE-CTRL-4P",
    nome: "Controladora de acesso, 4 portas",
    categoria: "Controle de acesso",
    unidade: "un",
    preco: 3900,
  },
  {
    codigo: "NET-SW-POE24",
    nome: "Switch PoE gerenciável, 24 portas",
    categoria: "Rede",
    unidade: "un",
    preco: 7900,
  },
  {
    codigo: "NET-SW-CORE10",
    nome: "Switch de núcleo 10 GbE, 24 portas",
    categoria: "Rede",
    unidade: "un",
    preco: 41000,
  },
  {
    codigo: "NET-CABO-PT",
    nome: "Ponto de cabeamento estruturado certificado",
    categoria: "Rede",
    unidade: "ponto",
    preco: 380,
  },
  {
    codigo: "ENE-NOBREAK20",
    nome: "Nobreak 20 kVA trifásico",
    categoria: "Energia",
    unidade: "un",
    preco: 38000,
  },
  {
    codigo: "CLI-PRECISAO",
    nome: "Condicionador de ar de precisão, 24.000 BTU/h",
    categoria: "Climatização",
    unidade: "un",
    preco: 24500,
  },
  {
    codigo: "SRV-INSTALA-H",
    nome: "Instalação e comissionamento, hora técnica",
    categoria: "Serviços",
    unidade: "h",
    preco: 190,
  },
  {
    codigo: "SRV-SLA-CAM",
    nome: "Manutenção e suporte 8x5, mensal por câmera",
    categoria: "Serviços",
    unidade: "mês",
    preco: 38,
  },
];

// ----------------------------------------------------------------------------- funis

export interface EtapaDeDemo {
  nome: string;
  tipo: "aberta" | "ganha" | "perdida";
  probabilidade: number;
}

/** O funil padrão ("Vendas Diretas", 7 etapas) já nasce com a organização; este é o segundo. */
export const FUNIL_RENOVACAO = {
  nome: "Renovações e Contratos Recorrentes",
  dealType: "renovacao" as const,
  etapas: [
    { nome: "Contrato a Vencer", tipo: "aberta", probabilidade: 30 },
    { nome: "Proposta de Renovação", tipo: "aberta", probabilidade: 60 },
    { nome: "Aceite do Cliente", tipo: "aberta", probabilidade: 85 },
    { nome: "Renovado", tipo: "ganha", probabilidade: 100 },
    { nome: "Não Renovado", tipo: "perdida", probabilidade: 0 },
  ] as EtapaDeDemo[],
};

export const FUNIL_VENDAS = "Vendas Diretas";

// ----------------------------------------------------------------------------- empresas

export interface EmpresaDeDemo {
  chave: string;
  nome: string;
  cidade: string;
  tipo: "prospect" | "cliente" | "parceiro" | "distribuidor" | "orgao-publico";
  setor: string;
  segmento: string;
  potencial: "alto" | "medio" | "baixo";
  dono: ChaveDeUsuario;
  /** Raiz de 8 dígitos; o resto do CNPJ (filial 0001 + DVs) é calculado. */
  raiz: string;
  /** Cargo do decisor e do contato técnico/compras (duas pessoas por empresa). */
  cargos: [string, string];
  estrategica?: boolean;
}

export const EMPRESAS: EmpresaDeDemo[] = [
  {
    chave: "apvs",
    nome: "Autoridade Portuária de Vila Serena (APVS)",
    cidade: "Vila Serena/SC",
    tipo: "orgao-publico",
    setor: "Administração pública",
    segmento: "Autarquia municipal — porto",
    potencial: "alto",
    dono: "exec1",
    raiz: "99910001",
    cargos: ["Diretor de Operações Portuárias", "Gerente de Tecnologia e Infraestrutura"],
    estrategica: true,
  },
  {
    chave: "pedra-alva",
    nome: "Prefeitura Municipal de Pedra Alva",
    cidade: "Pedra Alva/SC",
    tipo: "orgao-publico",
    setor: "Administração pública",
    segmento: "Prefeitura",
    potencial: "alto",
    dono: "gestora",
    raiz: "99910002",
    cargos: ["Secretário Municipal de Administração", "Coordenadora de Tecnologia da Informação"],
  },
  {
    chave: "sanelunar",
    nome: "Companhia de Saneamento de Serra Lunar (Sanelunar)",
    cidade: "Serra Lunar/SC",
    tipo: "cliente",
    setor: "Saneamento",
    segmento: "Empresa pública de água e esgoto",
    potencial: "alto",
    dono: "exec1",
    raiz: "99910003",
    cargos: ["Diretor de Operações", "Gerente de Suprimentos"],
  },
  {
    chave: "baia-serena",
    nome: "Terminal Logístico Baía Serena S.A.",
    cidade: "Vila Serena/SC",
    tipo: "cliente",
    setor: "Logística",
    segmento: "Terminal de contêineres",
    potencial: "alto",
    dono: "exec2",
    raiz: "99910004",
    cargos: ["Diretor de Operações", "Gerente de Segurança Patrimonial"],
  },
  {
    chave: "santa-clara",
    nome: "Hospital Santa Clara de Vila Serena",
    cidade: "Vila Serena/SC",
    tipo: "cliente",
    setor: "Saúde",
    segmento: "Hospital privado",
    potencial: "alto",
    dono: "exec2",
    raiz: "99910005",
    cargos: ["Diretor Administrativo", "Coordenador de Infraestrutura Hospitalar"],
  },
  {
    chave: "monte-azul",
    nome: "Indústria Metalúrgica Monte Azul S.A.",
    cidade: "Monte Azul/SC",
    tipo: "cliente",
    setor: "Indústria",
    segmento: "Metalurgia",
    potencial: "medio",
    dono: "exec1",
    raiz: "99910006",
    cargos: ["Diretor Industrial", "Gerente de Manutenção e Utilidades"],
  },
  {
    chave: "rio-claro",
    nome: "Frigorífico Vale do Rio Claro Ltda",
    cidade: "Rio Claro do Sul/SC",
    tipo: "prospect",
    setor: "Agroindústria",
    segmento: "Frigorífico",
    potencial: "medio",
    dono: "exec2",
    raiz: "99910007",
    cargos: ["Diretor Executivo", "Gerente de Qualidade e Segurança"],
  },
  {
    chave: "uniserra",
    nome: "Centro Universitário Serra Lunar (UniSerra)",
    cidade: "Serra Lunar/SC",
    tipo: "prospect",
    setor: "Educação",
    segmento: "Ensino superior privado",
    potencial: "medio",
    dono: "gestora",
    raiz: "99910008",
    cargos: ["Pró-reitor Administrativo", "Gerente de Redes e Infraestrutura"],
  },
  {
    chave: "ponta-verde",
    nome: "Rede de Supermercados Ponta Verde Ltda",
    cidade: "Ponta Verde/SC",
    tipo: "cliente",
    setor: "Varejo",
    segmento: "Supermercados",
    potencial: "alto",
    dono: "exec1",
    raiz: "99910009",
    cargos: ["Diretor de Operações de Lojas", "Gerente de Prevenção de Perdas"],
  },
  {
    chave: "porto-brisa",
    nome: "Secretaria Municipal de Segurança de Porto Brisa",
    cidade: "Porto Brisa/SC",
    tipo: "orgao-publico",
    setor: "Administração pública",
    segmento: "Segurança pública municipal",
    potencial: "alto",
    dono: "gestora",
    raiz: "99910010",
    cargos: ["Secretário Municipal de Segurança", "Chefe da Central de Monitoramento"],
  },
  {
    chave: "campo-largo",
    nome: "Cooperativa Agroindustrial Campo Largo",
    cidade: "Campo Largo do Sul/SC",
    tipo: "prospect",
    setor: "Agroindústria",
    segmento: "Cooperativa agrícola",
    potencial: "baixo",
    dono: "exec2",
    raiz: "99910011",
    cargos: ["Diretor-presidente", "Gerente de Infraestrutura"],
  },
  {
    chave: "porto-aguas",
    nome: "Condomínio Empresarial Porto das Águas",
    cidade: "Vila Serena/SC",
    tipo: "cliente",
    setor: "Imobiliário",
    segmento: "Condomínio corporativo",
    potencial: "medio",
    dono: "exec2",
    raiz: "99910012",
    cargos: ["Síndico profissional", "Gerente predial"],
  },
  {
    chave: "atlas",
    nome: "Distribuidora Atlas Tecnologia Ltda",
    cidade: "Serra Lunar/SC",
    tipo: "distribuidor",
    setor: "Tecnologia",
    segmento: "Distribuição de equipamentos de segurança",
    potencial: "medio",
    dono: "gestora",
    raiz: "99910013",
    cargos: ["Diretor Comercial", "Gerente de Produtos"],
  },
  {
    chave: "vertente",
    nome: "Vertente Energia Solar Ltda",
    cidade: "Pedra Alva/SC",
    tipo: "parceiro",
    setor: "Energia",
    segmento: "Geração solar",
    potencial: "medio",
    dono: "exec2",
    raiz: "99910014",
    cargos: ["Sócio-diretor", "Engenheiro de Projetos"],
  },
];

/** Nomes dos contatos dos clientes: duas pessoas por empresa, na ordem de `EMPRESAS`. */
export const CONTATOS: string[] = [
  "Osvaldo Peixoto",
  "Letícia Barreto",
  "Dirceu Fontoura",
  "Neusa Camargo",
  "Wagner Teles",
  "Aline Prado",
  "Ricardo Menezes",
  "Fabiana Vasconcelos",
  "Eduardo Rangel",
  "Simone Queiroz",
  "Renato Ferraz",
  "Cláudia Arruda",
  "Márcio Bittencourt",
  "Vanessa Cardoso",
  "Leandro Dantas",
  "Tatiane Esteves",
  "Rogério Figueiredo",
  "Priscila Guimarães",
  "Fernando Holanda",
  "Adriana Jardim",
  "Cássio Lacerda",
  "Bianca Macedo",
  "Murilo Nunes",
  "Daniela Ribeiro",
  "Sérgio Siqueira",
  "Juliana Lima Pires",
  "Otávio Valadares",
  "Larissa Zanetti",
];

// ----------------------------------------------------------------------------- oportunidades

export type EtapaDeVendas =
  | "Novo Lead"
  | "Qualificação"
  | "Diagnóstico"
  | "Proposta Enviada"
  | "Negociação"
  | "Ganha"
  | "Perdida";

export type EtapaDeRenovacao =
  "Contrato a Vencer" | "Proposta de Renovação" | "Aceite do Cliente" | "Renovado" | "Não Renovado";

export interface MovimentoDeDemo {
  etapa: EtapaDeVendas | EtapaDeRenovacao;
  diasAtras: number;
  motivoDaPerda?: string;
}

export interface OportunidadeDeDemo {
  nome: string;
  empresa: string;
  dono: ChaveDeUsuario;
  presales?: boolean;
  valor: number;
  origem: "indicacao" | "evento" | "email" | "formulario" | "manual" | "api" | "integracao";
  tipo: "nova_venda" | "renovacao";
  criadaHa: number;
  /** Etapas percorridas depois da inicial (a primeira etapa do funil é a de criação). */
  movimentos: MovimentoDeDemo[];
  /** Previsão de fechamento, em dias a partir de hoje (só para as abertas). */
  fechaEmDias?: number;
  proximaAcao?: string;
  riscos?: string[];
}

const M = (
  etapa: MovimentoDeDemo["etapa"],
  diasAtras: number,
  motivoDaPerda?: string,
): MovimentoDeDemo => ({ etapa, diasAtras, motivoDaPerda });

export const NOME_DO_CIO =
  "Centro Integrado de Operações (CIO) e modernização tecnológica do Terminal Multiuso";

export const OPORTUNIDADES: OportunidadeDeDemo[] = [
  {
    nome: NOME_DO_CIO,
    empresa: "apvs",
    dono: "exec1",
    presales: true,
    valor: 4850000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 21,
    movimentos: [M("Qualificação", 18), M("Diagnóstico", 9)],
    fechaEmDias: 75,
    proximaAcao:
      "Reunir o edital do Pregão Eletrônico nº 014/2026 (processo 2026/0387-APVS) e enviar ao Pré-vendas para análise e dimensionamento",
    riscos: [
      "Prazo de proposta curto (pregão eletrônico)",
      "Exigência de equivalência técnica para as 348 câmeras",
    ],
  },
  {
    nome: "Videomonitoramento urbano e rede óptica",
    empresa: "pedra-alva",
    dono: "gestora",
    presales: true,
    valor: 2380000,
    origem: "evento",
    tipo: "nova_venda",
    criadaHa: 52,
    movimentos: [M("Qualificação", 47), M("Diagnóstico", 38), M("Proposta Enviada", 14)],
    fechaEmDias: 30,
    proximaAcao: "Apresentar a proposta à comissão técnica",
  },
  {
    nome: "Ampliação do CFTV e do controle de acesso do hospital",
    empresa: "santa-clara",
    dono: "exec2",
    valor: 1240000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 44,
    movimentos: [
      M("Qualificação", 40),
      M("Diagnóstico", 31),
      M("Proposta Enviada", 20),
      M("Negociação", 6),
    ],
    fechaEmDias: 18,
    proximaAcao: "Fechar escopo da fase 2 com a diretoria",
  },
  {
    nome: "Telemetria e automação das estações de tratamento",
    empresa: "sanelunar",
    dono: "exec1",
    presales: true,
    valor: 3150000,
    origem: "formulario",
    tipo: "nova_venda",
    criadaHa: 26,
    movimentos: [M("Qualificação", 19)],
    fechaEmDias: 90,
    proximaAcao: "Levantar pontos de medição com a operação",
  },
  {
    nome: "Wi-Fi e rede do pátio de contêineres",
    empresa: "baia-serena",
    dono: "exec2",
    presales: true,
    valor: 1780000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 49,
    movimentos: [
      M("Qualificação", 45),
      M("Diagnóstico", 36),
      M("Proposta Enviada", 22),
      M("Negociação", 9),
    ],
    fechaEmDias: 21,
    proximaAcao: "Responder à contraproposta de desconto",
  },
  {
    nome: "Retrofit de CFTV da planta industrial",
    empresa: "monte-azul",
    dono: "exec1",
    valor: 920000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 58,
    movimentos: [
      M("Qualificação", 53),
      M("Diagnóstico", 44),
      M("Proposta Enviada", 31),
      M("Negociação", 19),
      M("Ganha", 12),
    ],
  },
  {
    nome: "Câmeras e controle de acesso da planta frigorífica",
    empresa: "rio-claro",
    dono: "exec2",
    valor: 610000,
    origem: "email",
    tipo: "nova_venda",
    criadaHa: 23,
    movimentos: [M("Qualificação", 20), M("Diagnóstico", 11)],
    fechaEmDias: 60,
    proximaAcao: "Agendar visita técnica à planta",
  },
  {
    nome: "Rede do campus e videomonitoramento",
    empresa: "uniserra",
    dono: "gestora",
    valor: 1450000,
    origem: "evento",
    tipo: "nova_venda",
    criadaHa: 37,
    movimentos: [M("Qualificação", 33), M("Diagnóstico", 25), M("Proposta Enviada", 8)],
    fechaEmDias: 35,
    proximaAcao: "Retomar com o pró-reitor após o conselho",
  },
  {
    nome: "CFTV e prevenção de perdas em 14 lojas",
    empresa: "ponta-verde",
    dono: "exec1",
    valor: 1980000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 60,
    movimentos: [
      M("Qualificação", 56),
      M("Diagnóstico", 49),
      M("Proposta Enviada", 40),
      M("Negociação", 33),
      M("Ganha", 27),
    ],
  },
  {
    nome: "Centro de monitoramento de segurança urbana",
    empresa: "porto-brisa",
    dono: "gestora",
    presales: true,
    valor: 5200000,
    origem: "evento",
    tipo: "nova_venda",
    criadaHa: 17,
    movimentos: [M("Qualificação", 12)],
    fechaEmDias: 120,
    proximaAcao: "Mapear o termo de referência da secretaria",
  },
  {
    nome: "Controle de acesso e telemetria dos silos",
    empresa: "campo-largo",
    dono: "exec2",
    valor: 430000,
    origem: "formulario",
    tipo: "nova_venda",
    criadaHa: 5,
    movimentos: [],
    fechaEmDias: 70,
    proximaAcao: "Primeiro contato e qualificação",
  },
  {
    nome: "Climatização e nobreak da sala técnica",
    empresa: "porto-aguas",
    dono: "exec1",
    valor: 275000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 34,
    movimentos: [
      M("Qualificação", 31),
      M("Diagnóstico", 24),
      M("Proposta Enviada", 16),
      M("Negociação", 10),
      M("Ganha", 3),
    ],
  },
  {
    nome: "Parceria de distribuição de câmeras IP",
    empresa: "atlas",
    dono: "gestora",
    valor: 380000,
    origem: "manual",
    tipo: "nova_venda",
    criadaHa: 9,
    movimentos: [],
    fechaEmDias: 45,
    proximaAcao: "Enviar tabela de preços para parceiros",
  },
  {
    nome: "Usina solar e energia ininterrupta para o CFTV",
    empresa: "vertente",
    dono: "exec2",
    valor: 690000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 28,
    movimentos: [M("Qualificação", 22)],
    fechaEmDias: 55,
    proximaAcao: "Dimensionar a carga crítica",
  },
  {
    nome: "Expansão do controle de acesso do terminal",
    empresa: "baia-serena",
    dono: "exec1",
    valor: 840000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 57,
    movimentos: [
      M("Qualificação", 52),
      M("Diagnóstico", 43),
      M("Proposta Enviada", 32),
      M("Perdida", 20, "Preço acima do orçamento aprovado"),
    ],
  },
  {
    nome: "Rede e CFTV da unidade de diagnóstico",
    empresa: "santa-clara",
    dono: "exec2",
    valor: 520000,
    origem: "email",
    tipo: "nova_venda",
    criadaHa: 59,
    movimentos: [
      M("Qualificação", 55),
      M("Diagnóstico", 48),
      M("Proposta Enviada", 41),
      M("Perdida", 33, "Concorrente com menor preço"),
    ],
  },
  {
    nome: "Climatização do data center",
    empresa: "monte-azul",
    dono: "exec1",
    valor: 760000,
    origem: "formulario",
    tipo: "nova_venda",
    criadaHa: 30,
    movimentos: [
      M("Qualificação", 26),
      M("Diagnóstico", 19),
      M("Perdida", 8, "Projeto adiado pelo cliente"),
    ],
  },
  {
    nome: "Videoporteiro e CFTV do condomínio, fase 2",
    empresa: "porto-aguas",
    dono: "exec2",
    valor: 360000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 56,
    movimentos: [
      M("Qualificação", 52),
      M("Diagnóstico", 48),
      M("Proposta Enviada", 46),
      M("Ganha", 41),
    ],
  },
  {
    nome: "Segurança perimetral da central de distribuição",
    empresa: "ponta-verde",
    dono: "exec1",
    presales: true,
    valor: 1120000,
    origem: "evento",
    tipo: "nova_venda",
    criadaHa: 41,
    movimentos: [
      M("Qualificação", 37),
      M("Diagnóstico", 29),
      M("Proposta Enviada", 17),
      M("Negociação", 5),
    ],
    fechaEmDias: 14,
    proximaAcao: "Aprovação do desconto pela diretoria",
  },
  {
    nome: "Cabeamento estruturado do novo bloco",
    empresa: "uniserra",
    dono: "exec2",
    valor: 580000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 60,
    movimentos: [
      M("Qualificação", 58),
      M("Diagnóstico", 55),
      M("Proposta Enviada", 53),
      M("Negociação", 51),
      M("Ganha", 50),
    ],
  },
  {
    nome: "Monitoramento da rede de adutoras",
    empresa: "sanelunar",
    dono: "gestora",
    presales: true,
    valor: 2640000,
    origem: "formulario",
    tipo: "nova_venda",
    criadaHa: 39,
    movimentos: [M("Qualificação", 35), M("Diagnóstico", 27), M("Proposta Enviada", 12)],
    fechaEmDias: 40,
    proximaAcao: "Acompanhar a análise técnica da companhia",
  },
  {
    nome: "CFTV do pátio e da balança rodoviária",
    empresa: "rio-claro",
    dono: "exec1",
    valor: 470000,
    origem: "email",
    tipo: "nova_venda",
    criadaHa: 55,
    movimentos: [
      M("Qualificação", 50),
      M("Diagnóstico", 42),
      M("Proposta Enviada", 34),
      M("Negociação", 24),
      M("Perdida", 15, "Orçamento não aprovado"),
      M("Negociação", 4),
    ],
    fechaEmDias: 25,
    proximaAcao: "Nova rodada de preço após revisão do orçamento do cliente",
  },
  {
    nome: "Interfonia e controle de acesso das torres",
    empresa: "porto-aguas",
    dono: "exec2",
    valor: 205000,
    origem: "indicacao",
    tipo: "nova_venda",
    criadaHa: 4,
    movimentos: [],
    fechaEmDias: 50,
    proximaAcao: "Visita para levantamento",
  },
  {
    nome: "Rede de campo e telemetria solar",
    empresa: "vertente",
    dono: "gestora",
    valor: 330000,
    origem: "api",
    tipo: "nova_venda",
    criadaHa: 20,
    movimentos: [M("Qualificação", 15), M("Diagnóstico", 7)],
    fechaEmDias: 40,
    proximaAcao: "Validar premissas de conectividade",
  },
  {
    nome: "Renovação do contrato de manutenção de CFTV",
    empresa: "santa-clara",
    dono: "exec1",
    valor: 310000,
    origem: "manual",
    tipo: "renovacao",
    criadaHa: 33,
    movimentos: [M("Proposta de Renovação", 9)],
    fechaEmDias: 26,
    proximaAcao: "Enviar a minuta de renovação",
  },
  {
    nome: "Renovação do suporte da rede do terminal",
    empresa: "baia-serena",
    dono: "exec2",
    valor: 540000,
    origem: "manual",
    tipo: "renovacao",
    criadaHa: 12,
    movimentos: [],
    fechaEmDias: 48,
    proximaAcao: "Levantar o inventário do contrato atual",
  },
  {
    nome: "Renovação do contrato de monitoramento",
    empresa: "monte-azul",
    dono: "exec1",
    valor: 270000,
    origem: "manual",
    tipo: "renovacao",
    criadaHa: 48,
    movimentos: [M("Proposta de Renovação", 40), M("Aceite do Cliente", 22), M("Renovado", 10)],
  },
];

// O executivo só enxerga as empresas e oportunidades que são dele (escopo por perfil), então a
// oportunidade sempre fica com o responsável da empresa; é o que o produto exige para registrar
// atividades e tarefas em nome de quem vende.
for (const o of OPORTUNIDADES) o.dono = EMPRESAS.find((e) => e.chave === o.empresa)!.dono;

// ----------------------------------------------------------------------------- propostas

export interface ItemDeProposta {
  produto: string;
  quantidade: number;
  desconto?: number;
}

export type DesfechoDaProposta =
  | "enviada"
  | "pendente-gestor"
  | "pendente-diretoria"
  | "aprovada-e-enviada"
  | "aceita"
  | "recusada";

export interface PropostaDeDemo {
  oportunidade: string;
  desfecho: DesfechoDaProposta;
  criadaHa: number;
  itens: ItemDeProposta[];
  condicoes: string;
}

const COND =
  "Pagamento em 30 dias após o aceite; garantia de 12 meses; validade de 30 dias. Proposta fictícia de demonstração.";

export const PROPOSTAS: PropostaDeDemo[] = [
  {
    oportunidade: "Videomonitoramento urbano e rede óptica",
    desfecho: "enviada",
    criadaHa: 14,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-IP4", quantidade: 420, desconto: 8 },
      { produto: "CFTV-CAM-PTZ", quantidade: 36, desconto: 8 },
      { produto: "CFTV-NVR64", quantidade: 8, desconto: 5 },
      { produto: "NET-SW-POE24", quantidade: 30, desconto: 5 },
    ],
  },
  {
    oportunidade: "Wi-Fi e rede do pátio de contêineres",
    desfecho: "pendente-gestor",
    criadaHa: 9,
    condicoes: COND,
    itens: [
      { produto: "NET-SW-CORE10", quantidade: 6, desconto: 22 },
      { produto: "NET-SW-POE24", quantidade: 40, desconto: 10 },
      { produto: "NET-CABO-PT", quantidade: 900 },
      { produto: "SRV-INSTALA-H", quantidade: 640 },
    ],
  },
  {
    oportunidade: "Segurança perimetral da central de distribuição",
    desfecho: "pendente-diretoria",
    criadaHa: 5,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-PTZ", quantidade: 40, desconto: 38 },
      { produto: "CFTV-VMS-CH", quantidade: 120, desconto: 12 },
      { produto: "SRV-INSTALA-H", quantidade: 320 },
    ],
  },
  {
    oportunidade: "Ampliação do CFTV e do controle de acesso do hospital",
    desfecho: "aprovada-e-enviada",
    criadaHa: 6,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-IP4", quantidade: 110, desconto: 18 },
      { produto: "ACE-LEITOR-FAC", quantidade: 28, desconto: 10 },
      { produto: "ACE-CTRL-4P", quantidade: 12 },
      { produto: "CFTV-VMS-CH", quantidade: 110, desconto: 5 },
    ],
  },
  {
    oportunidade: "Monitoramento da rede de adutoras",
    desfecho: "enviada",
    criadaHa: 12,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-IP4", quantidade: 180, desconto: 12 },
      { produto: "NET-SW-POE24", quantidade: 22, desconto: 6 },
      { produto: "ENE-NOBREAK20", quantidade: 10 },
    ],
  },
  {
    oportunidade: "Rede do campus e videomonitoramento",
    desfecho: "enviada",
    criadaHa: 8,
    condicoes: COND,
    itens: [
      { produto: "NET-SW-POE24", quantidade: 48, desconto: 4 },
      { produto: "CFTV-CAM-IP4", quantidade: 160, desconto: 6 },
      { produto: "NET-CABO-PT", quantidade: 1200 },
    ],
  },
  {
    oportunidade: "Retrofit de CFTV da planta industrial",
    desfecho: "aceita",
    criadaHa: 31,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-IP4", quantidade: 280, desconto: 9 },
      { produto: "CFTV-NVR64", quantidade: 4, desconto: 5 },
      { produto: "SRV-INSTALA-H", quantidade: 400 },
    ],
  },
  {
    oportunidade: "CFTV e prevenção de perdas em 14 lojas",
    desfecho: "aceita",
    criadaHa: 40,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-IP4", quantidade: 640, desconto: 11 },
      { produto: "CFTV-VMS-CH", quantidade: 640, desconto: 10 },
      { produto: "SRV-SLA-CAM", quantidade: 640 },
    ],
  },
  {
    oportunidade: "Rede e CFTV da unidade de diagnóstico",
    desfecho: "recusada",
    criadaHa: 41,
    condicoes: COND,
    itens: [
      { produto: "CFTV-CAM-IP4", quantidade: 60, desconto: 7 },
      { produto: "NET-SW-POE24", quantidade: 8 },
      { produto: "NET-CABO-PT", quantidade: 220 },
    ],
  },
];

// ----------------------------------------------------------------------------- leads

export interface LeadDeDemo {
  contato: string;
  origem: "formulario" | "evento" | "email" | "indicacao" | "api";
  canal: string;
  mensagem: string;
  dono: ChaveDeUsuario;
  status: "novo" | "em-qualificacao" | "qualificado" | "descartado" | "convertido";
}

export const LEADS: LeadDeDemo[] = [
  {
    contato: "Breno Carvalhal Neto",
    origem: "formulario",
    canal: email("breno.neto"),
    mensagem: "Preciso de orçamento de câmeras para dois galpões.",
    dono: "exec1",
    status: "novo",
  },
  {
    contato: "Estela Moraes",
    origem: "evento",
    canal: email("estela.moraes"),
    mensagem: "Conheci a equipe na feira de segurança; quero saber sobre controle de acesso.",
    dono: "exec2",
    status: "novo",
  },
  {
    contato: "Hugo Sant'Anna",
    origem: "email",
    canal: email("hugo.santanna"),
    mensagem: "Solicito visita técnica para projeto de rede.",
    dono: "exec1",
    status: "em-qualificacao",
  },
  {
    contato: "Ingrid Teixeira",
    origem: "indicacao",
    canal: email("ingrid.teixeira"),
    mensagem: "Indicação do síndico do Porto das Águas.",
    dono: "exec2",
    status: "em-qualificacao",
  },
  {
    contato: "Jonas Bernardes",
    origem: "api",
    canal: email("jonas.bernardes"),
    mensagem: "Cotação de nobreak e climatização para sala de servidores.",
    dono: "exec1",
    status: "qualificado",
  },
  {
    contato: "Karen Ventura",
    origem: "formulario",
    canal: email("karen.ventura"),
    mensagem: "Pesquisa de preço sem projeto definido.",
    dono: "exec2",
    status: "descartado",
  },
  {
    contato: "Lauro Cavalcanti",
    origem: "email",
    canal: email("lauro.cavalcanti"),
    mensagem: "Câmeras para os armazéns da cooperativa.",
    dono: "exec2",
    status: "convertido",
  },
];

export const OPORTUNIDADE_DO_LEAD_CONVERTIDO = {
  empresa: "campo-largo",
  nome: "Câmeras para os armazéns da cooperativa",
  valor: 260000,
};

// ----------------------------------------------------------------------------- agenda

export interface EventoDeDemo {
  titulo: string;
  local?: string;
  /** 1 = segunda ... 5 = sexta, da semana de "hoje". */
  diaDaSemana: 1 | 2 | 3 | 4 | 5;
  /** Hora local de São Paulo (UTC-3) e duração em minutos. */
  hora: number;
  minuto: number;
  duracaoMin: number;
  organizador: ChaveDeUsuario;
  participantes: ChaveDeUsuario[];
}

export const EVENTOS: EventoDeDemo[] = [
  {
    titulo: "Reunião semanal de pipeline",
    local: "Sala Serra Alta",
    diaDaSemana: 1,
    hora: 9,
    minuto: 0,
    duracaoMin: 60,
    organizador: "gestora",
    participantes: ["exec1", "exec2", "presales", "diretora"],
  },
  {
    titulo: "Alinhamento de pré-venda — CIO da APVS",
    local: "Videoconferência",
    diaDaSemana: 1,
    hora: 14,
    minuto: 0,
    duracaoMin: 45,
    organizador: "exec1",
    participantes: ["presales", "gestora"],
  },
  {
    titulo: "Visita técnica — Terminal Logístico Baía Serena",
    local: "Vila Serena/SC",
    diaDaSemana: 2,
    hora: 10,
    minuto: 0,
    duracaoMin: 120,
    organizador: "exec2",
    participantes: ["presales"],
  },
  {
    titulo: "Demonstração do gerenciador de vídeo — Hospital Santa Clara",
    local: "Vila Serena/SC",
    diaDaSemana: 2,
    hora: 15,
    minuto: 30,
    duracaoMin: 60,
    organizador: "exec2",
    participantes: ["presales", "gestora"],
  },
  {
    titulo: "Revisão das alçadas de desconto",
    local: "Sala Serra Alta",
    diaDaSemana: 3,
    hora: 9,
    minuto: 30,
    duracaoMin: 45,
    organizador: "diretora",
    participantes: ["gestora", "admin"],
  },
  {
    titulo: "Negociação — pátio de contêineres",
    local: "Videoconferência",
    diaDaSemana: 3,
    hora: 14,
    minuto: 0,
    duracaoMin: 60,
    organizador: "exec2",
    participantes: ["gestora", "presales"],
  },
  {
    titulo: "Apresentação da proposta — Prefeitura de Pedra Alva",
    local: "Pedra Alva/SC",
    diaDaSemana: 4,
    hora: 10,
    minuto: 0,
    duracaoMin: 90,
    organizador: "gestora",
    participantes: ["exec1", "presales"],
  },
  {
    titulo: "Checkpoint das metas do mês",
    local: "Sala Serra Alta",
    diaDaSemana: 4,
    hora: 16,
    minuto: 0,
    duracaoMin: 45,
    organizador: "diretora",
    participantes: ["gestora", "exec1", "exec2", "admin"],
  },
  {
    titulo: "Treinamento interno: envio de oportunidades ao Pré-vendas",
    local: "Sala Serra Alta",
    diaDaSemana: 5,
    hora: 9,
    minuto: 0,
    duracaoMin: 60,
    organizador: "presales",
    participantes: ["exec1", "exec2", "gestora"],
  },
  {
    titulo: "Retrospectiva comercial da semana",
    local: "Sala Serra Alta",
    diaDaSemana: 5,
    hora: 11,
    minuto: 0,
    duracaoMin: 45,
    organizador: "diretora",
    participantes: ["gestora", "exec1", "exec2", "presales"],
  },
];

// ----------------------------------------------------------------------------- tarefas

export interface TarefaDeDemo {
  titulo: string;
  responsavel: ChaveDeUsuario;
  /** Dias a partir de hoje (negativo = vencida). */
  venceEmDias: number;
  prioridade: "alta" | "media" | "baixa";
  oportunidade?: string;
  /** Dias atrás em que foi concluída; ausente = aberta. */
  concluidaHa?: number;
}

export const TAREFAS_FIXAS: TarefaDeDemo[] = [
  {
    titulo: "Reunir o edital e os anexos do Pregão 014/2026 para o Pré-vendas",
    responsavel: "exec1",
    venceEmDias: 2,
    prioridade: "alta",
    oportunidade: NOME_DO_CIO,
  },
  {
    titulo: "Agendar visita técnica ao Terminal Multiuso",
    responsavel: "presales",
    venceEmDias: 5,
    prioridade: "media",
    oportunidade: NOME_DO_CIO,
  },
  {
    titulo: "Confirmar a janela de entrega de propostas com a comissão da APVS",
    responsavel: "exec1",
    venceEmDias: -2,
    prioridade: "alta",
    oportunidade: NOME_DO_CIO,
  },
  {
    titulo: "Revisar o desconto do pátio de contêineres com a gestão",
    responsavel: "exec2",
    venceEmDias: 1,
    prioridade: "alta",
    oportunidade: "Wi-Fi e rede do pátio de contêineres",
  },
  {
    titulo: "Preparar a apresentação para a prefeitura",
    responsavel: "gestora",
    venceEmDias: 3,
    prioridade: "media",
    oportunidade: "Videomonitoramento urbano e rede óptica",
  },
  {
    titulo: "Cobrar retorno da diretoria da rede de supermercados sobre o aditivo",
    responsavel: "exec1",
    venceEmDias: -4,
    prioridade: "media",
    oportunidade: "Segurança perimetral da central de distribuição",
  },
  {
    titulo: "Atualizar a tabela de preços de parceiros",
    responsavel: "gestora",
    venceEmDias: 6,
    prioridade: "baixa",
    oportunidade: "Parceria de distribuição de câmeras IP",
  },
  {
    titulo: "Fechar o relatório de metas do mês",
    responsavel: "diretora",
    venceEmDias: 7,
    prioridade: "media",
  },
  {
    titulo: "Revisar permissões da equipe comercial",
    responsavel: "admin",
    venceEmDias: 9,
    prioridade: "baixa",
  },
  {
    titulo: "Enviar certidões e atestados técnicos à universidade",
    responsavel: "exec2",
    venceEmDias: -1,
    prioridade: "alta",
    oportunidade: "Rede do campus e videomonitoramento",
  },
  {
    titulo: "Entregar o termo de aceite assinado do retrofit",
    responsavel: "exec1",
    venceEmDias: -9,
    prioridade: "media",
    oportunidade: "Retrofit de CFTV da planta industrial",
    concluidaHa: 8,
  },
  {
    titulo: "Consolidar o levantamento de câmeras das 14 lojas",
    responsavel: "exec1",
    venceEmDias: -35,
    prioridade: "alta",
    oportunidade: "CFTV e prevenção de perdas em 14 lojas",
    concluidaHa: 36,
  },
  {
    titulo: "Registrar a lição aprendida da perda no terminal",
    responsavel: "gestora",
    venceEmDias: -18,
    prioridade: "baixa",
    oportunidade: "Expansão do controle de acesso do terminal",
    concluidaHa: 17,
  },
  {
    titulo: "Validar o escopo do cabeamento com a TI da universidade",
    responsavel: "exec2",
    venceEmDias: -52,
    prioridade: "media",
    oportunidade: "Cabeamento estruturado do novo bloco",
    concluidaHa: 53,
  },
  {
    titulo: "Dimensionar o cabeamento das lojas",
    responsavel: "presales",
    venceEmDias: -45,
    prioridade: "media",
    oportunidade: "CFTV e prevenção de perdas em 14 lojas",
    concluidaHa: 46,
  },
  {
    titulo: "Levantar a carga térmica da sala técnica",
    responsavel: "presales",
    venceEmDias: -26,
    prioridade: "media",
    oportunidade: "Climatização e nobreak da sala técnica",
    concluidaHa: 27,
  },
  {
    titulo: "Preparar a minuta de renovação do monitoramento",
    responsavel: "exec1",
    venceEmDias: -14,
    prioridade: "baixa",
    oportunidade: "Renovação do contrato de monitoramento",
    concluidaHa: 15,
  },
  {
    titulo: "Reunião de kickoff com o condomínio",
    responsavel: "exec2",
    venceEmDias: -39,
    prioridade: "media",
    oportunidade: "Videoporteiro e CFTV do condomínio, fase 2",
    concluidaHa: 40,
  },
];

// ----------------------------------------------------------------------------- documentos

export interface DocumentoDeDemo {
  oportunidade: string;
  arquivo: string;
  titulo: string;
}

export const DOCUMENTOS: DocumentoDeDemo[] = [
  {
    oportunidade: "Videomonitoramento urbano e rede óptica",
    arquivo: "memorial-descritivo-demonstracao.pdf",
    titulo: "Memorial descritivo (documento fictício)",
  },
  {
    oportunidade: "Segurança perimetral da central de distribuição",
    arquivo: "planta-de-cobertura-demonstracao.pdf",
    titulo: "Planta de cobertura de câmeras (documento fictício)",
  },
  {
    oportunidade: "Retrofit de CFTV da planta industrial",
    arquivo: "termo-de-aceite-demonstracao.pdf",
    titulo: "Termo de aceite (documento fictício)",
  },
  {
    oportunidade: "Monitoramento da rede de adutoras",
    arquivo: "termo-de-referencia-demonstracao.pdf",
    titulo: "Termo de referência (documento fictício)",
  },
];

// ----------------------------------------------------------------------------- metas

export const METAS_DO_MES = {
  organizacao: { receita: 3200000, negocios: 7 },
  equipe: { receita: 2400000, negocios: 5 },
  pessoas: [
    { chave: "exec1" as ChaveDeUsuario, receita: 1000000, reunioes: 14 },
    { chave: "exec2" as ChaveDeUsuario, receita: 800000, reunioes: 12 },
    { chave: "gestora" as ChaveDeUsuario, receita: 600000, reunioes: 8 },
  ],
};

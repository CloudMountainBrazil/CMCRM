import type { SecaoDoTitular } from "./atendimento-titular.service.js";

/**
 * O arquivo de acesso é lido por uma pessoa: código e data do banco viram texto. Só a
 * apresentação muda; a portabilidade (JSON) sai com o valor gravado, para outro sistema ler.
 */
const SITUACAO: Record<string, string> = {
  agendada: "Agendada",
  realizada: "Realizada",
  nao_realizada: "Não realizada",
  cancelada: "Cancelada",
  aberta: "Aberta",
  "em-andamento": "Em andamento",
  aguardando: "Aguardando",
  concluida: "Concluída",
  ativo: "Ativo",
  inativo: "Inativo",
  "convite-pendente": "Convite pendente",
  removido: "Removido",
  pending: "Aguardando decisão",
  approved: "Registrado",
  rejected: "Descartado",
  superseded: "Substituído por versão mais nova",
  confirmado: "Confirmado",
  cancelado: "Cancelado",
};

const POR_CAMPO: Record<string, Record<string, string>> = {
  Situação: SITUACAO,
  Idioma: { pt: "Português", "pt-BR": "Português (Brasil)", en: "Inglês", es: "Espanhol" },
  "Canal preferido": {
    email: "E-mail",
    telefone: "Telefone",
    whatsapp: "WhatsApp",
    linkedin: "LinkedIn",
    presencial: "Presencial",
  },
  Influência: { alta: "Alta", media: "Média", baixa: "Baixa" },
  "Força do relacionamento": { forte: "Forte", media: "Média", fraca: "Fraca" },
  "Papel na decisão": {
    "decisor-economico": "Decisor econômico",
    "decisor-tecnico": "Decisor técnico",
    comprador: "Comprador",
    usuario: "Usuário",
    influenciador: "Influenciador",
    patrocinador: "Patrocinador orçamentário",
    detrator: "Detrator",
    juridico: "Jurídico",
    financeiro: "Financeiro",
    consultor: "Consultor",
    desconhecido: "Desconhecido",
  },
  Posição: {
    promotor: "Promotor",
    favoravel: "Favorável",
    neutro: "Neutro",
    cetico: "Cético",
    opositor: "Opositor",
    desconhecido: "Desconhecida",
  },
  Tipo: { ligacao: "Ligação", email: "E-mail", reuniao: "Reunião", nota: "Nota" },
  Sentido: { inbound: "Recebida", outbound: "Enviada", entrada: "Recebida", saida: "Enviada" },
  Origem: {
    whatsapp: "WhatsApp",
    formulario: "Formulário",
    email: "E-mail",
    evento: "Evento",
    indicacao: "Indicação",
    importacao: "Importação",
    api: "API",
    integracao: "Integração",
    licitacao: "Licitação",
    manual: "Manual",
  },
  Decisão: { aceita: "Aceita", rejeitada: "Recusada", approved: "Aceita", rejected: "Recusada" },
};
POR_CAMPO["Papel"] = POR_CAMPO["Papel na decisão"]!;
POR_CAMPO["Nível de decisão"] = {
  estrategico: "Estratégico",
  tatico: "Tático",
  operacional: "Operacional",
};

const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const SO_DATA = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00\.000Z)?$/;
const QUANDO = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "short",
});

export function valorLegivel(campo: string, valor: string): string {
  const data = SO_DATA.exec(valor);
  // Data sem hora não passa pelo fuso: voltaria um dia.
  if (data) return `${data[3]}/${data[2]}/${data[1]}`;
  if (INSTANTE.test(valor)) return QUANDO.format(new Date(valor));
  return POR_CAMPO[campo]?.[valor] ?? valor;
}

export function secoesLegiveis(secoes: SecaoDoTitular[]): SecaoDoTitular[] {
  return secoes.map((s) => ({
    titulo: s.titulo,
    registros: s.registros.map((r) =>
      r.map((p) => ({ campo: p.campo, valor: valorLegivel(p.campo, p.valor) })),
    ),
  }));
}

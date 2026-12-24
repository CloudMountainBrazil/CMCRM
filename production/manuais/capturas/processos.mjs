// Capturas dos processos do manual: o caso "Colégio Horizonte Azul" montado PELA TELA, em ordem.
// Precisa de pilha nova (pilha.sh subir): cada passo grava no banco descartável.
// uso: SENHAS=<arquivo> node processos.mjs [passo...]   (sem argumento: todos, na ordem)
import { abrirNavegador, entrar, ir, foto } from "./lib.mjs";

const navegador = await abrirNavegador();
const abertas = {};
const como = async (quem) => (abertas[quem] ??= await entrar(navegador, quem));
const botao = (p, name) => p.getByRole("button", { name, exact: true }).first();
const janela = (p) => p.getByRole("dialog").last();
const campo = (p, rotulo) => janela(p).getByLabel(rotulo, { exact: true });
const pausa = (p, ms = 2000) => p.waitForTimeout(ms);
// lista suspensa que não é <select> nativo
async function escolher(p, rotulo, opcao) {
  await campo(p, rotulo).click();
  await p.getByRole("option", { name: opcao }).first().click();
}
const EMPRESA = "Colégio Horizonte Azul";
const CONTATO = "Renata Siqueira";

async function abrirEmpresa(p) {
  await ir(p, "/app/companies");
  await p.getByRole("button", { name: EMPRESA, exact: true }).first().click();
  await pausa(p, 1500);
  const abrir = p.getByRole("button", { name: /Abrir 360/ }).or(p.getByRole("link", { name: /Abrir 360/ }));
  if (await abrir.count()) { await abrir.first().click(); await pausa(p); }
}

const NEGOCIO = "Câmeras e controle de acesso nos dois prédios";
async function abrirNegocio(p) {
  await ir(p, "/app/opportunities");
  await p.getByRole("button", { name: "Tabela", exact: true }).click();
  await pausa(p, 800);
  await p.getByRole("button", { name: NEGOCIO, exact: true }).first().click();
  await pausa(p, 1500);
  const abrir = p.getByRole("button", { name: /Abrir 360/ }).or(p.getByRole("link", { name: /Abrir 360/ }));
  if (await abrir.count()) { await abrir.first().click(); await pausa(p, 2500); }
}

const PASSOS = {
  async lead() {
    const p = await como("diego.pereira");
    await ir(p, "/app/leads");
    await foto(p, "p1-leads", botao(p, "+ Lead"));
    await botao(p, "+ Lead").click();
    await campo(p, "Nome do contato (opcional)").fill(CONTATO);
    await campo(p, "Origem").selectOption({ label: "Formulário" });
    await campo(p, "Canal / contato").fill("renata.siqueira@horizonteazul.example");
    await campo(p, "Mensagem (opcional)").fill("Precisamos de câmeras e controle de acesso nos dois prédios antes do ano letivo.");
    await foto(p, "p1-lead-preenchido", botao(p, "Criar lead"));
    await botao(p, "Criar lead").click();
    await pausa(p, 2500);
    await ir(p, "/app/leads");
    await foto(p, "p1-lead-na-lista", p.getByRole("row").filter({ hasText: CONTATO }).first());
  },
  async empresa() {
    const p = await como("diego.pereira");
    await ir(p, "/app/companies");
    await botao(p, "+ Empresa").click();
    await campo(p, "Nome").fill(EMPRESA);
    await campo(p, "Razão social (opcional)").fill("Colégio Horizonte Azul Ltda");
    await campo(p, "Domínio (opcional)").fill("horizonteazul.example");
    await campo(p, "Setor").fill("Educação");
    await campo(p, "Status do relacionamento (opcional)").fill("Em prospecção");
    await campo(p, "Responsável (opcional)").selectOption({ label: "Diego Matos Pereira" });
    await foto(p, "p1-empresa-preenchida", botao(p, "Criar empresa"));
    await botao(p, "Criar empresa").click();
    await pausa(p, 3000);
    await foto(p, "p1-empresa-criada");
  },
  async contato() {
    const p = await como("diego.pereira");
    await abrirEmpresa(p);
    await p.getByRole("tab", { name: "Pessoas" }).click();
    await pausa(p);
    await p.getByRole("tabpanel").getByRole("button", { name: "+ Pessoa" }).click();
    await campo(p, "Nome").fill(CONTATO);
    await campo(p, "E-mail (opcional)").fill("renata.siqueira@horizonteazul.example");
    await campo(p, "Telefone (opcional)").fill("(11) 5550-0142");
    await campo(p, "Cargo (opcional)").fill("Diretora administrativa");
    await campo(p, "Departamento (opcional)").fill("Administração");
    await foto(p, "p1-contato-preenchido", botao(p, "Criar pessoa"));
    await botao(p, "Criar pessoa").click();
    await pausa(p, 2500);
    await foto(p, "p1-contato-na-empresa", p.getByRole("tab", { name: "Pessoas" }));
  },
  async converter() {
    const p = await como("diego.pereira");
    await ir(p, "/app/leads");
    await p.getByRole("button", { name: CONTATO, exact: true }).click();
    await pausa(p);
    await foto(p, "p1-lead-ficha", botao(p, "Converter em oportunidade"));
    await botao(p, "Converter em oportunidade").click();
    await pausa(p, 800);
    await campo(p, "Empresa").fill("Horizonte");
    await pausa(p, 1200);
    await janela(p).getByText(EMPRESA, { exact: true }).first().click();
    await campo(p, "Nome da oportunidade").fill("Câmeras e controle de acesso nos dois prédios");
    await campo(p, "Valor (opcional)").fill("86.400,00");
    await foto(p, "p1-converter-preenchido", botao(p, "Converter"));
    await botao(p, "Converter").click();
    await pausa(p, 3000);
    await foto(p, "p1-lead-convertido");
    console.log((await p.getByRole("main").ariaSnapshot()).slice(0, 1500));
  },
  async negocio() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await foto(p, "p1-negocio-criado", botao(p, "Editar"));
  },
  async qualificar() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await botao(p, "Avançar").click();
    await pausa(p, 800);
    await foto(p, "p1-avancar", botao(p, "Confirmar"));
    await botao(p, "Confirmar").click();
    await pausa(p);
    await p.getByRole("tab", { name: "Stakeholders" }).click();
    await pausa(p, 1200);
    await foto(p, "p1-decisor-candidato", botao(p, "Confirmar como stakeholder"));
    await botao(p, "Confirmar como stakeholder").click();
    await pausa(p, 2000);
    await campo(p, "Papel na decisão").selectOption({ label: "Decisor econômico" });
    await campo(p, "Influência nesta oportunidade").selectOption({ label: "Alta" });
    await campo(p, "Interesse neste negócio").selectOption({ label: "Alto" });
    await campo(p, "Postura nesta oportunidade").selectOption({ label: "Favorável" });
    await foto(p, "p1-decisor-preenchido", botao(p, "Confirmar"));
    await botao(p, "Confirmar").click();
    await pausa(p, 2500);
    await foto(p, "p1-decisor-confirmado");
  },
  async contatoRegistrado() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Atividades" }).click();
    await pausa(p, 1000);
    await p.getByLabel("Tipo de atividade").selectOption({ label: "Ligação" });
    await p.getByLabel("Assunto da atividade").fill("Renata confirmou 2 prédios, 24 câmeras e controle nas 3 portarias. Decide com a direção em janeiro.");
    await foto(p, "p1-ligacao-preenchida", botao(p, "Registrar"));
    await botao(p, "Registrar").click();
    await pausa(p, 2500);
    await foto(p, "p1-ligacao-registrada");
  },
  async tarefa() {
    const p = await como("diego.pereira");
    await ir(p, "/app/tasks");
    await botao(p, "+ Tarefa").click();
    await pausa(p, 800);
    await campo(p, "Título").fill("Visita técnica nos dois prédios");
    await escolher(p, "Responsável (opcional)", "Diego Matos Pereira");
    await campo(p, "Descrição (opcional)").fill("Levantar pontos de câmera e as 3 portarias.");
    await escolher(p, "Prioridade", "Alta");
    await campo(p, "Prazo (opcional)").fill("2027-01-08");
    await escolher(p, "Empresa (opcional)", EMPRESA);
    await escolher(p, "Oportunidade (opcional)", new RegExp(NEGOCIO));
    await escolher(p, "Pessoa (opcional)", CONTATO);
    await foto(p, "p1-tarefa-preenchida", botao(p, "Criar tarefa"));
    await botao(p, "Criar tarefa").click();
    await pausa(p, 2500);
    await foto(p, "p1-tarefa-na-lista", p.getByRole("row").filter({ hasText: "Visita técnica nos dois prédios" }).first());
  },
  async diagnostico() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await botao(p, "Avançar").click();
    await pausa(p, 800);
    await botao(p, "Confirmar").click();
    await pausa(p, 2500);
    await foto(p, "p1-diagnostico", p.getByText(/^Diagnóstico · /).first());
  },
  async proposta() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await pausa(p, 1000);
    await botao(p, "+ Proposta").click();
    await pausa(p, 800);
    const itens = [["CFTV-CAM-IP4", "24", "18"], ["CFTV-NVR64", "1", "0"], ["ACE-CTRL-4P", "1", "0"], ["ACE-LEITOR-FAC", "3", "0"], ["SRV-INSTALA-H", "40", "0"]];
    for (const [i, [codigo, qtd, desc]] of itens.entries()) {
      if (i) await botao(p, "+ Item").click();
      await janela(p).getByLabel("Produto", { exact: true }).nth(i).click();
      await p.getByRole("option", { name: new RegExp(`^${codigo} `) }).click();
      await janela(p).getByLabel("Qtd.", { exact: true }).nth(i).fill(qtd);
      await janela(p).getByLabel("Desc. %", { exact: true }).nth(i).fill(desc);
    }
    await campo(p, "Condições (opcional)").fill("Pagamento em 3 parcelas. Instalação em até 45 dias após o aceite.");
    await campo(p, "Válida até (opcional)").fill("2027-01-29");
    await escolher(p, "Responsável (opcional)", "Diego Matos Pereira");
    await foto(p, "p3-proposta-preenchida", botao(p, "Criar proposta"), janela(p).getByLabel("Desc. %", { exact: true }).first());
    await botao(p, "Criar proposta").click();
    await pausa(p, 3000);
    await foto(p, "p3-proposta-rascunho", botao(p, "Marcar como enviada"));
  },
  async pedirAprovacao() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await pausa(p, 1200);
    await botao(p, "Marcar como enviada").click();
    await pausa(p, 2000);
    if (await p.getByRole("dialog").count()) console.log(await janela(p).ariaSnapshot());
    console.log((await p.getByRole("main").ariaSnapshot()).split("\n").slice(-25).join("\n"));
    await foto(p, "p3-aguardando-aprovacao", p.getByText("Aguardando aprovação").first());
  },
  async aprovacoes() {
    const p = await como("mariana.costa");
    await ir(p, "/app/today");
    await p.getByRole("button", { name: /^Notificações/ }).first().click();
    await pausa(p, 1500);
    await foto(p, "p3-aviso-da-gestora", p.getByText(/Aprovação pendente: .*/).first());
    await ir(p, "/app/approvals");
    const just = p.getByRole("textbox", { name: "Justificativa da decisão (obrigatória)" }).first();
    await just.fill("18% só nas 24 câmeras; o total do negócio mantém a margem. Aprovado.");
    await foto(p, "p3-gestora-decide", just, botao(p, "Aprovar"));
    await botao(p, "Aprovar").click();
    await pausa(p, 3000);
    await foto(p, "p3-aprovado", p.getByText("Aprovada", { exact: true }).first());
  },
  async depoisDaAprovacao() {
    const p = await como("diego.pereira");
    await ir(p, "/app/today");
    await p.getByRole("button", { name: /^Notificações/ }).first().click();
    await pausa(p, 1500);
    await foto(p, "p3-aviso-ao-vendedor");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await pausa(p, 1200);
    await foto(p, "p3-proposta-enviada", p.getByText("Enviada", { exact: true }).first());
    console.log((await p.getByRole("main").ariaSnapshot()).slice(0, 2000));
  },
  async negociar() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await botao(p, "Avançar").click();
    await pausa(p, 800);
    await botao(p, "Confirmar").click();
    await pausa(p, 2500);
    await botao(p, "Avançar").click();
    await pausa(p, 800);
    console.log(await janela(p).ariaSnapshot());
    await janela(p).getByLabel(/^Próxima ação/).fill("Reunião com a direção para fechar o desconto");
    await janela(p).locator('input[type="date"]').fill("2027-01-15");
    await foto(p, "p4-negociacao-campos", botao(p, "Confirmar"));
    await botao(p, "Confirmar").click();
    await pausa(p, 2500);
    await foto(p, "p4-em-negociacao", p.getByText(/^Negociação · /).first());
  },
  async contraproposta() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await pausa(p, 1000);
    await botao(p, "+ Proposta").click();
    await pausa(p, 800);
    await janela(p).getByLabel("Produto", { exact: true }).first().click();
    await p.getByRole("option", { name: /^CFTV-CAM-IP4 / }).click();
    await janela(p).getByLabel("Qtd.", { exact: true }).first().fill("24");
    await janela(p).getByLabel("Desc. %", { exact: true }).first().fill("22");
    await campo(p, "Condições (opcional)").fill("Contraproposta: somente as câmeras, a pedido da direção.");
    await foto(p, "p4-contraproposta", botao(p, "Criar proposta"), janela(p).getByLabel("Desc. %", { exact: true }).first());
    await botao(p, "Criar proposta").click();
    await pausa(p, 2500);
    await botao(p, "Marcar como enviada").click();
    await pausa(p, 2500);
    const m = await como("mariana.costa");
    await ir(m, "/app/approvals");
    const just = m.getByRole("textbox", { name: "Justificativa da decisão (obrigatória)" }).first();
    await just.fill("Acima de 18% a margem das câmeras não fecha. Manter a v1.");
    await foto(m, "p4-gestora-recusa", just, botao(m, "Rejeitar"));
    await botao(m, "Rejeitar").click();
    await pausa(m, 3000);
    await ir(p, "/app/opportunities");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await pausa(p, 1200);
    await foto(p, "p4-v2-volta-rascunho", p.getByText("Rascunho", { exact: true }).first());
    console.log((await p.getByRole("tabpanel").ariaSnapshot()).slice(0, 2000));
  },
  async tentarGanhar() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await botao(p, "Perder").click();
    await pausa(p, 800);
    console.log(await janela(p).ariaSnapshot());
    await janela(p).getByLabel(/^Motivo/).fill("Cliente adiou o projeto para o próximo ano");
    await foto(p, "p4-perder", botao(p, "Confirmar"));
    await botao(p, "Cancelar").click();
  },
  async ganhar() {
    const p = await como("diego.pereira");
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await pausa(p, 1200);
    await foto(p, "p4-marcar-aceita", botao(p, "Marcar como aceita"));
    await botao(p, "Marcar como aceita").click();
    await pausa(p, 2500);
    await foto(p, "p4-proposta-aceita", p.getByText("Aceita", { exact: true }).first());
    await botao(p, "Editar").click();
    await pausa(p, 800);
    await campo(p, "Valor").fill("93.208,00");
    await foto(p, "p4-valor-final", botao(p, "Salvar"));
    await botao(p, "Salvar").click();
    await pausa(p, 2500);
    await botao(p, "Ganhar").click();
    await pausa(p, 1000);
    await foto(p, "p4-ganhar", botao(p, "Confirmar"));
    await botao(p, "Confirmar").click();
    await pausa(p, 3000);
    await foto(p, "p4-ganha", p.getByText(/^Ganha · /).first());
    console.log((await p.getByRole("main").ariaSnapshot()).slice(0, 1200));
    await p.getByRole("tab", { name: "Histórico" }).click();
    await pausa(p, 2000);
    await foto(p, "p4-historico");
    console.log((await p.getByRole("tabpanel").ariaSnapshot()).slice(0, 2500));
  },
};

const pedidos = process.argv.slice(2);
try {
  for (const [nome, passo] of Object.entries(PASSOS)) {
    if (pedidos.length && !pedidos.includes(nome)) continue;
    console.log("passo", nome);
    await passo();
  }
} catch (e) {
  console.log("FALHOU", String(e.message).split("\n").slice(0, 4).join(" | ").slice(0, 500));
  for (const p of Object.values(abertas)) console.log((await p.locator("body").ariaSnapshot()).split("\n").slice(-70).join("\n").slice(-3000));
  process.exitCode = 1;
}
await navegador.close();

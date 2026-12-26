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
async function selecionar(p, alvo, opcao) {
  if ((await alvo.evaluate((e) => e.tagName)) === "SELECT") return alvo.selectOption({ label: opcao });
  await alvo.click();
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
    await campo(p, "Valor").fill("44.224,00");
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

  // ---- O dia do vendedor (Diego), continuando o caso ----
  async diaAbrir() {
    const p = await como("diego.pereira");
    await ir(p, "/app/today");
    await foto(p, "p5-meu-dia", p.getByRole("button", { name: /^Aprovações/ }).first(), p.getByRole("button", { name: /^Tarefas vencidas/ }));
    await p.getByRole("button", { name: /^Tarefas vencidas/ }).click();
    await pausa(p, 1200);
    await foto(p, "p5-vencidas", p.getByRole("listitem").filter({ hasText: "venceu em" }).first());
  },
  async diaConcluir() {
    const p = await como("diego.pereira");
    await ir(p, "/app/tasks");
    const linha = p.getByRole("row").filter({ hasText: "Cobrar retorno da diretoria" }).first();
    await foto(p, "p5-concluir", linha.getByRole("button", { name: "Concluir" }));
    await linha.getByRole("button", { name: "Concluir" }).click();
    await pausa(p, 2000);
    if (await p.getByRole("dialog").count()) console.log(await janela(p).ariaSnapshot());
    await foto(p, "p5-concluida", p.getByRole("row").filter({ hasText: "Cobrar retorno da diretoria" }).first());
  },
  async diaAgenda() {
    const p = await como("diego.pereira");
    await ir(p, "/app/calendar");
    await botao(p, "Novo evento").click();
    await pausa(p, 800);
    await campo(p, "Título").fill("Visita técnica no Colégio Horizonte Azul");
    await campo(p, "Início").fill("2027-01-08T09:00");
    await campo(p, "Fim").fill("2027-01-08T11:00");
    await campo(p, "Descrição").fill("Levantar pontos de câmera e as 3 portarias com Renata Siqueira.");
    await foto(p, "p5-evento", janela(p).getByRole("button", { name: /^Ca|^Criar|^Salvar/ }).last());
    await janela(p).getByRole("button", { name: /^Criar|^Salvar/ }).last().click();
    await pausa(p, 2500);
    await botao(p, "Lista").click();
    await pausa(p, 1500);
    await foto(p, "p5-evento-na-lista");
    console.log((await p.getByRole("main").ariaSnapshot()).split("\n").slice(-20).join("\n"));
  },
  async diaRisco() {
    const p = await como("diego.pereira");
    await ir(p, "/app/today");
    const b = p.getByRole("button", { name: /^Definir ação/ }).first();
    await foto(p, "p5-foco", b);
    await b.click();
    await pausa(p, 2500);
    await foto(p, "p5-negocio", p.getByText("Próxima ação", { exact: true }).first(), botao(p, "Avançar"));
  },

  // ---- O gestor (Mariana) e o diretor (Helena) ----
  async gestorDia() {
    const p = await como("mariana.costa");
    await ir(p, "/app/today");
    await foto(p, "p6-meu-dia", p.getByRole("button", { name: /^Aprovações/ }).first());
    await ir(p, "/app/pipeline");
    await foto(p, "p6-pipeline", p.getByRole("table", { name: /Etapas do pipeline/ }));
  },
  async gestorRisco() {
    const p = await como("mariana.costa");
    await ir(p, "/app/reports");
    await p.getByRole("tab", { name: "Pipeline em risco" }).click();
    await pausa(p, 2000);
    const b = p.getByRole("button", { name: /Criar ação ao vendedor/ }).first();
    console.log(await p.getByRole("tabpanel").getByRole("row").nth(1).ariaSnapshot());
    await foto(p, "p6-risco", p.getByRole("tabpanel").getByRole("row").nth(1));
    await b.click();
    await pausa(p, 1000);
    await campo(p, "O que o vendedor vai receber").fill("Ligar para o cliente até segunda e registrar o próximo passo e a data prevista.");
    await campo(p, "Prazo").fill("2027-01-04");
    await foto(p, "p6-acao", botao(p, "Criar ação"));
    await botao(p, "Criar ação").click();
    await pausa(p, 2500);
    await foto(p, "p6-acao-criada");
  },
  async gestorTrocar() {
    const p = await como("mariana.costa");
    await ir(p, "/app/companies");
    const linha = p.getByRole("row").filter({ hasText: "Hospital Santa Clara" }).first();
    await linha.getByRole("checkbox").check();
    await pausa(p, 800);
    const pessoa = p.getByRole("combobox", { name: "Atribuir responsável às empresas selecionadas" });
    await pessoa.click();
    await p.getByRole("option", { name: "Diego Matos Pereira" }).click();
    await foto(p, "p6-trocar-responsavel", linha.getByRole("checkbox"), pessoa, botao(p, "Atribuir responsável"));
    await botao(p, "Atribuir responsável").click();
    await pausa(p, 2500);
    if (await p.getByRole("dialog").count()) console.log(await janela(p).ariaSnapshot());
    await foto(p, "p6-responsavel-trocado", linha);
  },
  async gestorMeta() {
    const p = await como("helena.duarte");
    await ir(p, "/app/reports");
    await p.getByRole("tab", { name: "Metas e forecast" }).click();
    await pausa(p, 1500);
    await p.getByRole("button", { name: "+ Meta" }).first().click();
    await pausa(p, 1000);
    await escolher(p, "Vendedor", "Diego Matos Pereira").catch(() => campo(p, "Vendedor").selectOption({ label: "Diego Matos Pereira" }));
    await campo(p, "Início do período").fill("2027-01-01");
    await campo(p, "Fim do período").fill("2027-01-31");
    await campo(p, "Valor da meta (R$)").fill("120.000,00");
    await foto(p, "p6-meta", botao(p, "Cadastrar meta"));
    await botao(p, "Cadastrar meta").click();
    await pausa(p, 2500);
    const linha = p.getByRole("row").filter({ hasText: "Diego Matos Pereira" }).filter({ hasText: "31/01/2027" }).first();
    const dezembro = p.getByRole("row").filter({ hasText: "Diego Matos Pereira" }).filter({ hasText: "Atingida" }).first();
    await foto(p, "p6-meta-na-lista", linha, dezembro);
  },
  async gestorResultados() {
    const p = await como("mariana.costa");
    await ir(p, "/app/reports");
    await p.getByRole("tab", { name: "Atividade por vendedor" }).click();
    await pausa(p, 2000);
    await foto(p, "p6-atividade", p.getByRole("row").filter({ hasText: "Diego Matos Pereira" }).first());
    await p.getByRole("tab", { name: "Métricas de fechamento" }).click();
    await pausa(p, 2000);
    await foto(p, "p6-fechamento");
    console.log((await p.getByRole("tabpanel").ariaSnapshot()).slice(0, 1200));
  },

  // ---- Pôr a empresa para funcionar (Marcos, administrador) ----
  async admEquipe() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/teams");
    if (!(await p.getByText("Vendas Educação").count())) {
      await botao(p, "+ Equipe").click();
      await campo(p, "Nome").fill("Vendas Educação");
      await foto(p, "p7-equipe", botao(p, "Criar equipe"));
      await botao(p, "Criar equipe").click();
      await pausa(p, 2000);
    }
    await p.getByRole("tabpanel").getByRole("button", { name: "Editar" }).last().click();
    await pausa(p, 800);
    console.log(await janela(p).ariaSnapshot());
    await selecionar(p, janela(p).getByLabel(/^Gestor/), "Mariana Costa");
    await foto(p, "p7-gestora", janela(p).getByLabel(/^Gestor/), botao(p, "Salvar equipe"));
    await botao(p, "Salvar equipe").click();
    await pausa(p, 2000);
  },
  async admConvidar() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/users");
    await botao(p, "Convidar usuário").click();
    await campo(p, "Nome").fill("Bruno Teixeira Alves");
    await campo(p, "E-mail").fill("bruno.alves@exemplo.invalid");
    await selecionar(p, campo(p, "Perfil de acesso"), "Executivo Comercial");
    await selecionar(p, campo(p, "Equipe (opcional)"), "Vendas Educação");
    await foto(p, "p7-convidar", botao(p, "Convidar"));
    await botao(p, "Convidar").click();
    await pausa(p, 2500);
    // a senha provisória nunca entra na imagem: troca o texto antes de fotografar
    const tapadas = await janela(p).evaluate((d) => {
      let n = 0;
      for (const e of [...d.querySelectorAll("code, input, [data-senha], .font-mono:not(h2)")].filter((x) => !x.closest("h2") && !x.querySelector("h2") && !x.closest("button"))) {
        if (e.tagName === "INPUT") e.value = "••••••••••••";
        else e.textContent = "••••••••••••";
        n++;
      }
      return n;
    });
    if (!tapadas) throw new Error("não achei a senha para tapar");
    await foto(p, "p7-senha-provisoria", botao(p, "Concluir"));
    await botao(p, "Concluir").click();
    await pausa(p, 1500);
    await foto(p, "p7-usuarios", p.getByRole("row").filter({ hasText: "Bruno Teixeira Alves" }));
  },
  async admFunil() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/pipelines");
    await p.getByRole("button", { name: "Editar etapas" }).first().click();
    await pausa(p, 1500);
    await foto(p, "p7-etapas", p.getByRole("button", { name: "+ Etapa" }).first());
    console.log((await (await p.getByRole("dialog").count() ? janela(p) : p.getByRole("main")).ariaSnapshot()).slice(-1500));
  },
  async admVerticais() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/verticals");
    await p.getByRole("textbox", { name: "Nova vertical" }).fill("Educação");
    await foto(p, "p7-vertical", botao(p, "Adicionar"));
    await botao(p, "Adicionar").click();
    await pausa(p, 2000);
    await p.getByRole("main").getByText("Educação", { exact: true }).first().click();
    await pausa(p, 1000);
    const sub = p.getByRole("textbox", { name: /Nova subvertical/ });
    await sub.fill("Escolas particulares");
    await foto(p, "p7-subvertical", sub);
    await sub.press("Enter");
    await pausa(p, 2000);
    await foto(p, "p7-verticais-prontas");
  },
  async admDesconto() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/commercial-rules");
    await foto(p, "p7-desconto", p.getByRole("textbox", { name: "Limite de desconto sem aprovação (%)" }), p.getByRole("checkbox", { name: /acima do teto/ }));
  },
  async admAutomacao() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/automations");
    await botao(p, "Nova regra").click();
    await pausa(p, 800);
    await janela(p).getByRole("button", { name: "Lead novo: fazer o primeiro contato" }).click();
    await pausa(p, 1000);
    console.log(await janela(p).ariaSnapshot());
    await foto(p, "p7-automacao", janela(p).getByRole("button", { name: "Salvar", exact: true }));
    await janela(p).getByRole("button", { name: "Salvar", exact: true }).click();
    await pausa(p, 2500);
    await foto(p, "p7-automacao-salva");
    // prova de que roda: um lead novo dispara a regra
    const d = await como("diego.pereira");
    await ir(d, "/app/leads");
    await botao(d, "+ Lead").click();
    await campo(d, "Nome do contato (opcional)").fill("Sérgio Amaral");
    await campo(d, "Origem").selectOption({ label: "Evento" });
    await campo(d, "Canal / contato").fill("sergio.amaral@escolaponte.example");
    await botao(d, "Criar lead").click();
    await pausa(d, 90000); // a varredura de automação roda a cada 60 s
    await ir(p, "/app/admin/automations");
    await selecionar(p, p.getByRole("combobox", { name: "Entidade" }), "Lead");
    await pausa(p, 2000);
    await botao(p, "Histórico").click();
    await pausa(p, 2500);
    await foto(p, "p7-automacao-historico");
    console.log((await (await p.getByRole("dialog").count() ? janela(p) : p.getByRole("main")).ariaSnapshot()).slice(-900));
  },
  async admIA() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/ai/usage");
    await botao(p, "Editar limite").click();
    await pausa(p, 800);
    console.log(await janela(p).ariaSnapshot());
    await janela(p).locator("input").first().fill("5");
    // só a janela: o quadro de consumo atrás dela depende do CMSaaS, que a pilha de capturas não tem
    await janela(p).screenshot({ path: new URL("../imagens/p7-limite-ia.png", import.meta.url).pathname });
    await botao(p, "Salvar limite").click();
    await pausa(p, 2000);
  },

  // ---- Privacidade e pedido de titular (Marcos) ----
  async lgpdContato() {
    const p = await como("diego.pereira");
    await abrirEmpresa(p);
    await p.getByRole("tab", { name: "Pessoas" }).click();
    await pausa(p);
    await p.getByRole("tabpanel").getByRole("button", { name: "+ Pessoa" }).click();
    await campo(p, "Nome").fill("Otávio Brandão");
    await campo(p, "E-mail (opcional)").fill("otavio.brandao@horizonteazul.example");
    await campo(p, "Telefone (opcional)").fill("(11) 5550-0177");
    await campo(p, "Cargo (opcional)").fill("Antigo comprador");
    await botao(p, "Criar pessoa").click();
    await pausa(p, 2500);
  },
  async lgpdPedido() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/data-retention");
    await p.getByRole("tab", { name: "Pedidos de titular" }).click();
    await pausa(p, 1500);
    await foto(p, "p8-pedidos", botao(p, "Registrar pedido de titular"));
    await botao(p, "Registrar pedido de titular").click();
    await pausa(p, 1000);
    console.log(await janela(p).ariaSnapshot());
    await selecionar(p, campo(p, "Tipo de pedido"), "Esquecimento (anonimizar)");
    await janela(p).getByRole("textbox").first().fill("Otávio");
    await pausa(p, 1500);
    await janela(p).getByRole("button", { name: "Buscar" }).click();
    await pausa(p, 1500);
    await selecionar(p, janela(p).getByLabel("Titular"), "Otávio Brandão");
    await janela(p).getByLabel(/^Observações/).fill("Pedido recebido por e-mail em 24/12. Identidade conferida por telefone.");
    await foto(p, "p8-pedido-preenchido", botao(p, "Registrar pedido"));
    await botao(p, "Registrar pedido").click();
    await pausa(p, 2500);
    await foto(p, "p8-pedido-pendente", botao(p, "Executar (irreversível)"));
    await botao(p, "Executar (irreversível)").click();
    await pausa(p, 8000);
    await foto(p, "p8-concluido");
    console.log((await p.getByRole("tabpanel").last().ariaSnapshot()).slice(0, 900));
    await ir(p, "/app/people");
    await p.getByRole("searchbox").first().fill("Otávio").catch(() => {});
    await pausa(p, 1500);
    await foto(p, "p8-sumiu-da-lista");
  },
  async lgpdTrilha() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/audit-trail");
    await foto(p, "p8-trilha");
    console.log((await p.getByRole("main").ariaSnapshot()).split("tabpanel").pop().slice(0, 900));
  },
  async lgpdExportar() {
    const p = await como("marcos.lima");
    await ir(p, "/app/admin/data-retention");
    await p.getByRole("tab", { name: "Exportação" }).click();
    await pausa(p, 1500);
    console.log((await p.getByRole("tabpanel").last().ariaSnapshot()).slice(0, 700));
    await foto(p, "p8-exportacao", p.getByRole("tabpanel").last().getByRole("button").first());
    await p.getByRole("tab", { name: "Retenção", exact: true }).click();
    await pausa(p, 1500);
    const linha = p.getByRole("row").filter({ hasText: "Comunicações" }).first();
    await linha.getByRole("textbox").fill("730");
    await foto(p, "p8-retencao", linha.getByRole("button", { name: "Salvar prazo" }), linha.getByRole("button", { name: "Ativar" }));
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

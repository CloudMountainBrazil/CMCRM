import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 7 do Gate D — Comunicações (doc 05 §8.4/§9.3/§10 Roteiro C/§13).
 * `login()` duplicado de `routes.spec.ts`/`today.spec.ts` pelo mesmo motivo
 * documentado lá (sem path mapping compartilhado entre `e2e` e `apps/web`).
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

/*
 * O overlay de cenário (`DevScenarioOverlay`, dev-only, sempre montado no
 * canto inferior direito) ocupa o mesmo canto onde o composer de
 * Comunicações posiciona seu botão principal ("Enviar"/"Associar antes de
 * responder") — layout de 3 colunas com composer fixo ao rodapé, diferente
 * de Meu Dia (Fase 6). Ocultar o overlay antes de interagir com o composer
 * evita que ele intercepte cliques; nunca aparece em screenshots finais de
 * qualquer forma (mesma convenção já estabelecida desde a Fase 3).
 */
async function hideDevOverlay(page: Page) {
  // `locator.evaluate` (não `page.evaluate`) espera o elemento existir no
  // DOM antes de rodar o callback — sem isso há uma corrida real entre a
  // navegação (`page.goto`) resolver e o React terminar de montar
  // `DevScenarioOverlay`, que às vezes ainda não existe no instante em que
  // `page.evaluate` roda, deixando o overlay visível para interceptar o
  // clique seguinte mesmo depois de "escondido".
  await page.locator('[data-dev-overlay="root"]').evaluate((el) => {
    (el as HTMLElement).style.display = "none";
  });
}

test.describe("Fase 7 — Comunicações (6 estados obrigatórios, doc 05 §13)", () => {
  test("normal: 3 colunas com dados reais, thread da Atlas pré-selecionada", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications");
    await expect(page.locator("h1")).toHaveText("Comunicações");
    await expect(page.getByRole("heading", { level: 2, name: "Carlos Mendes · Atlas Engenharia" })).toBeVisible();
    await expect(page.getByText("Resumo da IA")).toBeVisible();
    await expect(page.getByText("Nota interna · Álvaro Sakae")).toBeVisible();
    await expect(page.locator('nav[aria-label="Filas de comunicações"]').getByText("Prioridade")).toBeVisible();
  });

  test("vazio (sem-registros): lista e thread mostram EmptyState", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications?scenario=sem-registros");
    await expect(page.getByText("Nenhuma conversa nesta fila")).toBeVisible();
    await expect(page.getByText("Selecione uma conversa")).toBeVisible();
  });

  test('não associado: conversa do WhatsApp desconhecido exige associação antes de responder', async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/whatsapp-new-lead");
    await hideDevOverlay(page);
    await expect(page.getByText("Agente atendendo")).toBeVisible();
    await expect(page.getByText("Transferido para atendimento humano").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Associar antes de responder" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enviar", exact: true })).not.toBeVisible();
  });

  test("erro de envio: banner some ao tentar novamente, rascunho preservado", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas?commSendFail=1");
    await hideDevOverlay(page);
    await page.getByLabel("Escreva uma resposta").fill("Confirmando o novo cronograma.");
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page.getByText(/Não foi possível enviar sua mensagem/)).toBeVisible();
    await expect(page.getByLabel("Escreva uma resposta")).toHaveValue("Confirmando o novo cronograma.");
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await expect(page.getByText(/Não foi possível enviar sua mensagem/)).not.toBeVisible();
    await expect(page.getByText("Confirmando o novo cronograma.")).toBeVisible();
  });

  test("conexão perdida: banner de WhatsApp desconectado e composer desabilitado", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications?scenario=integracao-desconectada");
    await hideDevOverlay(page);
    await page.locator('nav[aria-label="Filas de comunicações"]').getByText("WhatsApp", { exact: true }).click();
    await page.getByText("Serra Azul Energia").click();
    await expect(page.getByText(/sincronização do WhatsApp foi interrompida/)).toBeVisible();
    await expect(page.getByLabel("Escreva uma resposta")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Enviar", exact: true })).toBeDisabled();
  });

  test("handoff: fila de Handoffs mostra a conversa de Roberto Nunes, assumir libera o composer", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications");
    await hideDevOverlay(page);
    await page.locator('nav[aria-label="Filas de comunicações"]').getByText("Handoffs").click();
    await page.locator('[data-communication-id="comm-roberto-financeiro"]').click();
    await expect(page.getByText("Transferido para atendimento humano").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Assumir conversa" })).toBeVisible();
    await page.getByRole("button", { name: "Assumir conversa" }).click();
    await expect(page.getByText("Conversa assumida.").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Assumir conversa" })).not.toBeVisible();
  });
});

test.describe("Fase 7 — Interações obrigatórias (doc 05 §9.3)", () => {
  test("filtrar canal: fila WhatsApp mostra só conversas de WhatsApp", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications");
    await page.locator('nav[aria-label="Filas de comunicações"]').getByText("WhatsApp", { exact: true }).click();
    const list = page.locator('[data-testid="conversation-list"]');
    await expect(list.getByText("Carlos Mendes · Atlas Engenharia")).not.toBeVisible();
    await expect(list.getByText("Roberto Nunes · Atlas Engenharia")).toBeVisible();
  });

  test("selecionar conversa: URL passa a refletir a thread aberta via ?thread=", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications");
    await page.locator('[data-communication-id="comm-atlas-servicos-aguardando"]').click();
    await expect(page).toHaveURL(/[?&]thread=comm-atlas-servicos-aguardando/);
  });

  test("abrir contexto: painel lateral mostra empresa e oportunidade da thread ativa", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas");
    await page.locator('button[aria-label="Mostrar/ocultar contexto"]').click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByText("Contexto da conversa")).toBeVisible();
    await expect(panel.getByText("Atlas Engenharia", { exact: true }).first()).toBeVisible();
    await expect(panel.getByText("Expansão Data Center").first()).toBeVisible();
  });

  test("corrigir associação: troca a empresa vinculada a uma conversa já associada", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas");
    await hideDevOverlay(page);
    await page.getByRole("button", { name: /^Oportunidade:/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByLabel("Empresa").selectOption({ label: "Atlas Serviços" });
    await page.getByRole("button", { name: "Associar", exact: true }).click();
    await expect(page.getByText("Associação atualizada.", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: /Atlas Serviços/ })).toBeVisible();
  });

  test("solicitar rascunho: preenche o composer com sugestão da IA", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas");
    await page.getByRole("button", { name: "Sugerir rascunho" }).click();
    await expect(page.getByText("Rascunho sugerido pela IA.").first()).toBeVisible();
    await expect(page.getByLabel("Escreva uma resposta")).not.toHaveValue("");
  });

  test("editar: texto digitado no composer persiste enquanto a thread está aberta", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas");
    await page.getByLabel("Escreva uma resposta").fill("Rascunho em edição.");
    await expect(page.getByLabel("Escreva uma resposta")).toHaveValue("Rascunho em edição.");
  });

  test("enviar simulado: mensagem aparece como bolha enviada na thread", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas");
    await hideDevOverlay(page);
    await page.getByLabel("Escreva uma resposta").fill("Segue a confirmação combinada.");
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page.getByText("Mensagem enviada.").first()).toBeVisible();
    await expect(page.getByText("Segue a confirmação combinada.")).toBeVisible();
    await expect(page.getByLabel("Escreva uma resposta")).toHaveValue("");
  });

  test("adicionar nota: nota interna aparece na thread sem ser enviada ao cliente", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications/email-atlas");
    await hideDevOverlay(page);
    await page.getByRole("button", { name: "Nota interna" }).click();
    await page.getByLabel("Escreva uma nota interna").fill("Confirmar com jurídico antes de prometer prazo.");
    await page.getByRole("button", { name: "Salvar nota" }).click();
    await expect(page.getByText("Nota interna adicionada.").first()).toBeVisible();
    await expect(page.getByText(/Nota interna · Álvaro Sakae: Confirmar com jurídico/)).toBeVisible();
  });

  test("realizar handoff: assumir conversa transferida remove a fila de Handoffs pendentes", async ({ page }) => {
    await login(page);
    await page.goto("/app/communications");
    await hideDevOverlay(page);
    await page.locator('nav[aria-label="Filas de comunicações"]').getByText("Handoffs").click();
    const handoffCountBefore = Number(
      await page.locator('nav[aria-label="Filas de comunicações"] button:has-text("Handoffs") span').last().innerText(),
    );
    await page.getByText("Roberto Nunes · Atlas Engenharia").click();
    await page.getByRole("button", { name: "Assumir conversa" }).click();
    await expect(page.getByText("Conversa assumida.").first()).toBeVisible();
    const handoffCountAfter = Number(
      await page.locator('nav[aria-label="Filas de comunicações"] button:has-text("Handoffs") span').last().innerText(),
    );
    expect(handoffCountAfter).toBeLessThan(handoffCountBefore);
  });
});

test.describe("Fase 7 — Roteiro C (novo lead WhatsApp, doc 05 §10)", () => {
  test("abrir fila → ver agente atendendo → observar handoff → assumir → converter lead → abrir oportunidade", async ({ page }) => {
    await login(page);

    // 1. abrir fila — deep-link direto para a conversa do novo lead (mesmo padrão de `communicationRoute` da Fase 6).
    await page.goto("/app/communications/whatsapp-new-lead?scenario=dados-ambiguos");
    await hideDevOverlay(page);

    // 2. ver agente atendendo.
    await expect(page.getByText("Agente atendendo")).toBeVisible();
    await expect(page.getByText(/Agradeci o contato e perguntei o porte/)).toBeVisible();

    // 3. observar handoff — histórico do agente continua visível, nada foi descartado.
    await expect(page.getByText("Transferido para atendimento humano").first()).toBeVisible();

    // Nenhum compromisso indevido: antes de qualquer ação do usuário, o lead
    // continua "novo" e não há oportunidade vinculada.
    await page.locator('button[aria-label="Mostrar/ocultar contexto"]').click();
    const contextPanel = page.getByRole("dialog");
    await expect(contextPanel.getByText("Status")).toBeVisible();
    await expect(contextPanel.getByText("novo", { exact: true })).toBeVisible();
    await expect(contextPanel.getByRole("button", { name: "Converter lead" })).not.toBeVisible();
    // Fecha pelo botão "Fechar painel" do próprio painel, não reclicando o
    // toggle do cabeçalho: o painel (360px, encostado à direita) cobre
    // visualmente a posição do toggle quando aberto (achado real desta
    // fase) — o controle correto de fechamento é o "X" do painel.
    await contextPanel.getByRole("button", { name: "Fechar painel" }).click();

    // 4. assumir — associar a conversa ao candidato de maior confiança do cenário `dados-ambiguos`.
    await page.getByRole("button", { name: "Associar antes de responder" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText("Confiança: 62%")).toBeVisible();
    await page.getByRole("button", { name: "Associar", exact: true }).click();
    await expect(page.getByText("Associação atualizada.", { exact: true }).first()).toBeVisible();

    // Histórico preservado: as mensagens da conversa continuam intactas após associar.
    await expect(page.getByText("Agente atendendo")).toBeVisible();
    await expect(page.getByText("Transferido para atendimento humano").first()).toBeVisible();

    // 5. converter lead — exige confirmação explícita, não é automático.
    await page.locator('button[aria-label="Mostrar/ocultar contexto"]').click();
    await page.getByRole("button", { name: "Converter lead" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText(/cria uma nova oportunidade/)).toBeVisible();
    await page.getByRole("button", { name: "Converter", exact: true }).click();
    await expect(page.getByText("Lead convertido. Oportunidade criada.").first()).toBeVisible();

    // 6. abrir oportunidade.
    await page.getByRole("button", { name: "Abrir oportunidade" }).click();
    await expect(page).toHaveURL(/\/app\/opportunities/);
  });

  test("Roteiro C só com teclado (doc 05 §15 item 17): assumir a conversa sem mouse", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
    await page.getByLabel("Senha").fill("senha-de-teste");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/today$/);

    await page.goto("/app/communications/whatsapp-new-lead?scenario=dados-ambiguos");
    await hideDevOverlay(page);
    await expect(page.getByText("Agente atendendo")).toBeVisible();

    // 4. assumir — botão real, focado e ativado com Enter; diálogo com foco (doc 05 §12) confirmado pelo botão dentro dele ficar acessível sem mouse.
    const assumeButton = page.getByRole("button", { name: "Associar antes de responder" });
    await assumeButton.focus();
    await expect(assumeButton).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const confirmButton = dialog.getByRole("button", { name: "Associar", exact: true });
    await confirmButton.focus();
    await expect(confirmButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Associação atualizada.", { exact: true }).first()).toBeVisible();
  });
});

test.describe("Fase 7 — responsividade (doc 05 §11, 4 resoluções prioritárias)", () => {
  const resolutions: Array<{ name: string; width: number; height: number }> = [
    { name: "1920x1080", width: 1920, height: 1080 },
    { name: "1440x900", width: 1440, height: 900 },
    { name: "1366x768", width: 1366, height: 768 },
    { name: "390x844", width: 390, height: 844 },
  ];

  for (const resolution of resolutions) {
    test(`sem overflow horizontal em ${resolution.name}`, async ({ page }) => {
      await page.setViewportSize({ width: resolution.width, height: resolution.height });
      await login(page);
      await page.goto("/app/communications");
      await expect(page.locator("h1")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await hideDevOverlay(page);
      await page.screenshot({ path: `test-results/screenshots/comunicacoes-${resolution.name}.png`, fullPage: true });
    });
  }

  test("mobile (390×844): thread ocupa a tela cheia e o botão Voltar mostra filas+lista", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    await page.goto("/app/communications");
    // Uma conversa é pré-selecionada automaticamente (fila Prioridade) mesmo
    // em mobile — por isso a thread já ocupa a tela cheia de início, sem o
    // nav de filas visível (largura insuficiente para as 3 colunas lado a
    // lado, doc 05 §11/§15).
    await expect(page.getByRole("heading", { level: 2, name: "Carlos Mendes · Atlas Engenharia" })).toBeVisible();
    await expect(page.locator('nav[aria-label="Filas de comunicações"]')).not.toBeVisible();
    await page.getByRole("button", { name: "← Voltar" }).click();
    await expect(page.locator('nav[aria-label="Filas de comunicações"]')).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 })).not.toBeVisible();
  });
});

# ANALISE-K1 — mapa para os manuais do CMCRM (fase 1 do lote K)

Base: master 48fcc4f5 (ondas 1, 2 e 3 das correções). Só análise: nenhum manual escrito, nenhum diff de produto.
Branch: k-crm-a1. Fontes lidas só no código; nada rodado contra demo ou dev publicado.

Status: ESQUELETO. Seções são gravadas uma a uma.

## 1. Públicos e manuais

**Limite desta análise:** os modelos CMPCP e CMIaM NÃO foram lidos. O token do `gh-token` devolve 404 para os dois repositórios
(a leitura está no time `frota-leitura`, que esta identidade não enxerga no GitHub), o clone local é barrado pelo hook da estação e a
chave do agent-cmcrm no .110 não tem acesso a eles no Forgejo. A estrutura abaixo segue as escolhas do contrato. Antes da fase 2,
alguém com leitura precisa colar o `README.md` e o `build-manual.mjs` do CMIaM (ver pergunta de acesso, seção 5).

### Perfis (nomes exibidos, confirmados no código)

| Perfil | Onde está o nome | Observação |
|---|---|---|
| Administrador (da organização) | papel `org_admin`; rodapé mostra "Administrador" (`shell/JobsFooter.tsx:30-33`); aviso diz "Administrador da organização" (`pages/admin/acesso.ts:79-80`) | não é perfil de acesso, é papel estrutural; passa em tudo |
| Diretor Comercial | `permission-profiles.service.ts:59-60` | o contrato diz "Diretor"; o nome exibido é **Diretor Comercial** |
| Gestor Comercial | `permission-profiles.service.ts:39-40` | |
| Executivo Comercial | `permission-profiles.service.ts:27-28` | |
| Pré-vendas | `permission-profiles.service.ts:73-74` | perfil do CMCRM, distinto do produto PreSales |
| Visualizador | `permission-profiles.service.ts:79-80` | |

Todo usuário que não é administrador aparece no rodapé como "Membro" (`JobsFooter.tsx:32`), sem o nome do perfil (defeito D-12).
Os perfis de fábrica podem ser renomeados e ter capacidades editadas; o `slug` é fixo. O manual deve falar do perfil de fábrica e dizer
que a organização pode ter mudado.

### Quem usa o quê

| Público | Precisa saber | Documento hoje |
|---|---|---|
| Usuário de negócio (Executivo, Gestor, Diretor, Pré-vendas, Visualizador) | entrar, Meu Dia, empresas/pessoas, leads, oportunidades, funil, tarefas, agenda, reuniões, e-mail, aprovações, relatórios, IA, PreSales (aba da oportunidade), minha conta | `usuario/guia-usuario.md` (73 linhas), `manual/MANUAL_DO_USUARIO.md` (230, só PreSales) |
| Administrador da organização | tudo de Administração: usuários, perfis, equipes, pipelines, regras, campos, automações, integrações (Google, Microsoft, e-mail, Read.ai, PreSales, CMIaM), IA, privacidade/retenção, licença, auditoria, duplicatas | `usuario/guia-administrador.md` (76) |
| Operador da instalação | instalar, publicar, backup, retenção agendada, recuperar acesso, variáveis | `production/infra/dedicated/INSTALACAO.md`, `INSTALACAO-DEMO-VM-NOVA.md`, `PUBLICACAO-DEMO.md`, `docs/tecnico/instalacao-e-configuracao.md`, `operacao.md` |

### Manuais propostos (3, mais o do operador que já existe)

1. **Manual do Usuário** (`MANUAL_DO_USUARIO.md`): o dia a dia comercial. Capítulo por perfil só onde a tela muda (Meu Dia, Metas, Agenda, Sem dono).
   Por quê: é o público de maior volume e o único que não tem ajuda fora do produto; hoje o único manual "de verdade" é o do PreSales.
2. **Manual de Administração** (`MANUAL_DE_ADMINISTRACAO.md`): a área Administração inteira, por tarefa. Em modo integrado ganha CMIaM (login único,
   modo gerido, contingência) e PreSales (pareamento no CMSaaS, estado, cancelamento). Por quê: o administrador decide perfis, licença e LGPD; erro aqui
   é de segurança, e o contrato exige CMIaM e PreSales neste manual.
3. **Manual de Operação** (`MANUAL_DE_OPERACAO.md`): NÃO escrever do zero. Reunir por ponteiro e resumo os documentos que já existem
   (INSTALACAO, PUBLICACAO-DEMO, instalacao-e-configuracao, operacao). Por quê: o público é outro (acessa o servidor), o conteúdo existe e é
   mantido junto do código; duplicar o texto o deixaria velho. Se o dono quiser só dois manuais, este vira um capítulo-índice no de Administração.

O manual do PreSales atual (`docs/manual/MANUAL_DO_USUARIO.md`, 230 linhas, 6 capturas) vira o **capítulo "PreSales"** do Manual do Usuário, só no modo
integrado, e o texto de pareamento vai para a Administração. O arquivo antigo some do caminho `docs/manual/` (a fase 2 deixa um redirecionamento de uma linha).

### Edições por modo (blocos `<!-- modo:... -->`)

- **Sem integração** (autônomo): CMCRM sozinho; "Mensagens", "Propostas" e a aba/botão PreSales não existem (`shell/nav.ts`, `requiresPresales`); login só pelo formulário local.
- **Integrado**: PreSales ligado (menu Mensagens e Propostas, aba PreSales, botão "Enviar para pré-vendas", cancelamento com aprovação) e CMIaM (botão de
  login único em `/login`, retorno em `/auth/cmiam/retorno`, usuários gerenciados fora, bloqueio do cadastro local em modo `managed`).

São 2 edições de cada um dos 2 manuais (Manual de Operação não tem modo): 4 HTML + 4 versões de impressão. O modo muda os capítulos de integração e
alguns parágrafos (login, "Usuários e Acessos"), nunca a numeração dos guias por tarefa.

## 2. Mapa tela × documentação
(pendente)

## 3. Defeitos de tela (só leitura de código)
(pendente)

## 4. Plano dos manuais e da captura
(pendente)

## 5. Perguntas ao dono
(pendente)

// Config única na raiz do workspace de production/ — o ESLint (flat config) resolve este
// arquivo mesmo quando invocado via `eslint .` de dentro de apps/api, apps/web, etc.
// Nunca cobre a árvore descartável de validação do Gate E (fora do escopo do programa
// de qualidade, decisão D1 — ver
// docs/engineering-control/00-registro-de-decisoes.md) nem código gerado.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import sonarjs from "eslint-plugin-sonarjs";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "apps/web/public/manuais/**",
      "**/node_modules/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
      // doc 19 Fase 0: o design system passou a viver em packages/ (D07), e o lint da raiz
      // (`eslint apps/api apps/web packages`) passou a varrer o storybook-static/ que o
      // `build-storybook` deixa no diretorio do pacote — 78 arquivos de bundle minificado,
      // 45.815 problemas, todos de codigo gerado. Nao esta versionado (`git ls-files` devolve
      // zero), mas existe em qualquer maquina que ja rodou o build. Mesmo tratamento de
      // **/dist/** acima: artefato de build nao e codigo-fonte.
      "**/storybook-static/**",
      "**/*.tsbuildinfo",
      "packages/contracts/src/generated/**",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  sonarjs.configs.recommended,

  {
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.node,
    },
    rules: {
      // Comentários do projeto sao em portugues; "todo"/"todos"/"toda" (adverbio/pronome
      // comuns) disparam esta regra em qualquer lugar do texto, sem relacao com marcador real
      // de pendencia (nenhum // TODO:/FIXME:/HACK: de convencao encontrado no codebase).
      "sonarjs/todo-tag": "off",
      // Convenção padrão TS: prefixo `_` marca parâmetro/variável intencionalmente não usado
      // (ex. destructuring só para excluir uma chave do restante do objeto).
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // Fase 2.5 do doc 18 (§2.5 item "regras viram error"): a dívida de `apps/web` fechou —
      // ver override abaixo, bloco `files: ["apps/web/**/*.{ts,tsx}"]`, onde a regra vira
      // "error" de verdade. Este "warn" no nível raiz continua valendo só para o resto do
      // workspace (ex. `apps/api/.../ai-approval-decision.listener.ts`, ainda cc131/76,
      // achado original da Fase 1 do doc 18 — decomposição fica para quando aquele pacote for
      // reaberto) — reduzir complexidade sem teste de proteção prévio é o tipo de refatoração
      // arriscada que este programa evita fazer fora de ordem.
      "sonarjs/cognitive-complexity": "warn",
      // 52 ocorrências pré-existentes em 24 arquivos de apps/web (mapeamento de
      // status/badge/label em JSX, achado real e mecanicamente seguro de corrigir — já
      // demonstrado e corrigido em ~20 ocorrências nesta própria fase, incl. todo apps/api).
      // Corrigir as 50 restantes uma a uma nesta fase seria desproporcional ao tempo
      // disponível para um achado de severidade Baixa; "warn" mantém visível sem travar CI.
      // Registrado como achado único em 00-matriz-de-achados.md para limpeza dedicada.
      "sonarjs/no-nested-conditional": "warn",
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // Fase 2.5 do doc 18 (§2.5): as 37 ocorrências restantes (achado original da Fase 1,
      // CMCRM-P1-015) foram migradas para `shared/useAsyncData.ts` ou justificadas
      // individualmente com `eslint-disable-next-line` (debounce real de busca, polling
      // encadeado, função recarregada e AGUARDADA fora do efeito) — 0 ocorrências
      // remanescentes sem exceção explícita. "error" prova que a dívida fechou de verdade.
      "react-hooks/set-state-in-effect": "error",
      // Fase 2.5 do doc 18 (§2.5 item 1): as 4 funções do achado original (63/55/46/45)
      // foram decompostas com teste de baseline antes (mesmo método de `EmailQueueView.tsx`/
      // `TodayPage.tsx` na Fase 2). As 15 violações restantes NÃO estavam no escopo desta
      // fase — 12 são achado novo (funções que passaram do limite depois da descoberta
      // original do doc18, entre fases paralelas de outros programas) e 3 (ReportsPage.tsx,
      // ApprovalsPage.tsx, LeadDetailPage.tsx) já existiam mas não estavam na lista de 7 da
      // Fase 2 (ReportsPage inclusive foi registrado por engano como "já resolvido" no §4.4 —
      // corrigido no §4.3 desta fase). Cada uma tem `eslint-disable-next-line` pontual com
      // referência a este achado — "error" prova que a dívida do ESCOPO desta fase fechou,
      // sem fingir que dívida FORA do escopo desapareceu.
      "sonarjs/cognitive-complexity": "error",
    },
  },
  {
    // Decorators de DI do Nest (@Injectable, @Controller com classes vazias de exceção,
    // DTOs com propriedades só anotadas por class-validator) disparam falsos positivos
    // recorrentes destas duas regras em código idiomático do framework.
    files: ["apps/api/**/*.ts"],
    rules: {
      "@typescript-eslint/no-empty-object-type": "off",
    },
  },
  {
    files: ["**/*.spec.ts", "**/*.test.ts", "e2e/**/*.ts"],
    rules: {
      "sonarjs/no-duplicate-string": "off",
    },
  },
);

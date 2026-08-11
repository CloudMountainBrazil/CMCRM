// Config única na raiz do workspace de production/ — o ESLint (flat config) resolve este
// arquivo mesmo quando invocado via `eslint .` de dentro de apps/api, apps/web, etc.
// Nunca cobre prototype/ (fora do escopo do programa de qualidade, decisão D1 — ver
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
      "**/node_modules/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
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
      // 23 funções pré-existentes já violam o limite de 15 (pior caso: 88 em
      // apps/web/src/pages/communications/EmailQueueView.tsx; 68 em
      // apps/api/.../ai-approval-decision.listener.ts, módulo de aprovações/IA) — reduzir
      // complexidade sem teste de proteção prévio é o tipo de refatoração arriscada que a
      // Fase 1 explicitamente evita (ver docs/engineering-control/prompts/
      // fase-01-qualidade.md §13 item 7). "warn" mantém o achado visível sem travar o CI;
      // lista completa das 23 ocorrências em CMCRM-P1-014, 00-matriz-de-achados.md (contagem
      // corrigida pelo revisor independente em 11/08/2026 — a primeira versão deste
      // comentário e da matriz registrava só 8, contando um `tail` truncado do log de lint).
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
      // 31 ocorrências reais em 26 arquivos de apps/web (filtros/selects com múltiplos
      // pontos de disparo, não um único handler) — mover o `setLoading(true)` para fora do
      // efeito exige tocar cada ponto de disparo e QA visual de cada tela antes de mudar o
      // timing de re-render; TasksPage.tsx (1 disparo único, refetch()) já foi corrigido
      // nesta fase como prova do padrão seguro. "warn" mantém achado visível sem travar CI;
      // lista completa em CMCRM-P1-015, 00-matriz-de-achados.md (contagem corrigida pelo
      // revisor independente em 11/08/2026 — a primeira versão registrava só 3, só em
      // ReportsPage.tsx).
      "react-hooks/set-state-in-effect": "warn",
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

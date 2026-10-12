import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export interface PageChrome {
  /**
   * Título da tela (defeito medido 11/10/2026: sem isto, `PageHeader` cai no rótulo de
   * navegação, e sub-rotas sem item próprio no menu mostravam o nome da ORGANIZAÇÃO). Opcional
   * de propósito — telas que ainda não migraram continuam sem publicar título, e `PageHeader`
   * usa o rótulo derivado de `nav.ts`.
   */
  title?: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /**
   * A pagina ocupa a altura inteira do shell, sem rolagem no container do AppShellLayout
   * (item 2 do plano de fidelidade, feedbacks do dono 12/10/2026 - Calendario na fase seguinte).
   * Default falso: nenhuma rota publica isto ainda, e o comportamento de hoje (container rola,
   * PageHeader rola junto com o Outlet) continua identico para as 25 rotas existentes.
   */
  fills?: boolean;
  /**
   * A tela desenha o próprio cabeçalho e o shell não deve repetir o `<h1>` (Fase 5 da casca,
   * feedbacks do dono 12/10/2026: a Administração copia o PreSales e tem um cartão de
   * cabeçalho DENTRO de `AdminLayout.tsx`, não mais o do shell). Default falso: nenhuma rota
   * além de Administração publica isto, e o `PageHeader` de hoje continua aparecendo.
   */
  hideHeader?: boolean;
}

interface PageChromeStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PageChrome;
  setChrome: (chrome: PageChrome) => void;
}

const EMPTY_CHROME: PageChrome = {};

function createPageChromeStore(): PageChromeStore {
  let chrome: PageChrome = EMPTY_CHROME;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return chrome;
    },
    setChrome(next) {
      chrome = next;
      listeners.forEach((listener) => listener());
    },
  };
}

const PageChromeContext = createContext<PageChromeStore | null>(null);

/**
 * Usado quando o hook roda sem `PageChromeProvider` no ar — teste de unidade que renderiza a
 * página isolada, sem o shell por cima. Publicar em lugar nenhum é a resposta certa: nunca é
 * erro do teste, é a página publicando pra um chrome que não existe ali.
 */
const NOOP_STORE: PageChromeStore = {
  subscribe: () => () => {},
  getSnapshot: () => EMPTY_CHROME,
  setChrome: () => {},
};

/**
 * Provido uma única vez por `AppShellLayout`. O valor de contexto é o STORE em si (referência
 * estável, criada uma vez com o inicializador de `useState`), nunca o `chrome` publicado — se o
 * valor de contexto mudasse a cada publicação, todo re-render de `AppShellLayout` derrubaria o
 * `<Outlet />` junto, e a página que acabou de publicar re-renderizaria de novo, publicando de
 * novo (loop). Quem lê o `chrome` (a `Topbar`) assina o store com `useSyncExternalStore` e só
 * ela re-renderiza.
 */
export function PageChromeProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createPageChromeStore);
  return <PageChromeContext.Provider value={store}>{children}</PageChromeContext.Provider>;
}

function useChromeStore(): PageChromeStore {
  return useContext(PageChromeContext) ?? NOOP_STORE;
}

/** A `Topbar` lê aqui o que a tela atual publicou. */
export function usePageChromeValue(): PageChrome {
  const store = useChromeStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY_CHROME);
}

/**
 * Cada tela de lista/painel publica aqui o título, o subtítulo e as ações que antes viviam no
 * bloco de título removido da área de trabalho (ordem do dono, 29/09/2026: "a area de trabalho
 * e uma area nobre"). Limpa ao desmontar, para a próxima tela não herdar o que não é dela.
 */
export function usePageChrome(chrome: PageChrome): void {
  const store = useChromeStore();
  const { title, subtitle, actions, fills, hideHeader } = chrome;
  useEffect(() => {
    store.setChrome({ title, subtitle, actions, fills, hideHeader });
    return () => store.setChrome(EMPTY_CHROME);
  }, [store, title, subtitle, actions, fills, hideHeader]);
}

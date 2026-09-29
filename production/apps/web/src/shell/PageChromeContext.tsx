import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export interface PageChrome {
  subtitle?: ReactNode;
  actions?: ReactNode;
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
 * Cada tela de lista/painel publica aqui o subtítulo e as ações que antes viviam no bloco de
 * título removido da área de trabalho (ordem do dono, 29/09/2026: "a area de trabalho e uma
 * area nobre"). Limpa ao desmontar, para a próxima tela não herdar o que não é dela.
 */
export function usePageChrome(chrome: PageChrome): void {
  const store = useChromeStore();
  const { subtitle, actions } = chrome;
  useEffect(() => {
    store.setChrome({ subtitle, actions });
    return () => store.setChrome(EMPTY_CHROME);
  }, [store, subtitle, actions]);
}

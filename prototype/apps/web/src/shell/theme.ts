export type Theme = "light" | "dark";

const THEME_KEY = "cmcrm.theme";

/**
 * Mecanismo de tema por atributo `data-theme` no `<html>` (decisão
 * estrutural 5 do doc 08) — não usa a estratégia `dark:` do Tailwind. Sem
 * preferência salva, segue `prefers-color-scheme` do sistema.
 */
export function getStoredTheme(): Theme | null {
  const stored = localStorage.getItem(THEME_KEY);
  return stored === "light" || stored === "dark" ? stored : null;
}

export function getSystemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

export function initTheme(): Theme {
  const theme = getStoredTheme() ?? getSystemTheme();
  applyTheme(theme);
  return theme;
}

export function setTheme(theme: Theme): void {
  localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
}

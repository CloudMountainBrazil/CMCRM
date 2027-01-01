import { useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { destinoDepoisDeEntrar, entrarPeloCmiam } from "../auth/sessao.js";
import { TelaDeEntrada } from "./TelaDeEntrada";
import { anteciparMeuDia, preCarregarCodigoDoMeuDia } from "./today/preCarga.js";

/**
 * `/auth/cmiam/retorno` — para onde o login único (CMIaM) devolve o navegador com
 * `?code=…&state=…&iss=…`.
 *
 * ## Ordem que importa
 *
 * 1. Lê os três parâmetros.
 * 2. Limpa a URL com `history.replaceState` ANTES de qualquer rede. O `code` é de uso único, mas
 *    enquanto estiver na barra ele vai para o histórico, para o "voltar" e para qualquer extensão;
 *    e um F5 depois do POST reapresentaria um código já gasto.
 * 3. Só então faz o POST e entra pelo mesmo caminho do login local (`entrarPeloCmiam` grava a
 *    sessão igual a `entrar`).
 *
 * `Referrer-Policy: no-referrer` vem de uma `<meta>` posta aqui, e não do `vite.config.ts`: o
 * cabeçalho do servidor é global e esta é a única página que precisa de política própria. Com
 * `no-referrer` nenhum pedido saído desta página (imagens, vídeo) carrega a URL com o `code`.
 *
 * ## Erro
 *
 * Qualquer falha — parâmetro ausente, recusa do servidor, rede — volta ao `/login` com a MESMA
 * mensagem genérica. O código de erro do servidor não vai para a tela: distinguir "state
 * inválido" de "conta sem vínculo" ajudaria quem sonda o endpoint, e não ajuda quem entra.
 */
export function RetornoCmiamPage() {
  const navigate = useNavigate();
  // Uma vez só: o `code` é de uso único e o StrictMode roda o efeito duas vezes em desenvolvimento.
  const iniciou = useRef(false);

  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);

  useEffect(() => {
    if (iniciou.current) return;
    iniciou.current = true;

    const parametros = new URLSearchParams(window.location.search);
    const code = parametros.get("code");
    const state = parametros.get("state");
    const iss = parametros.get("iss");
    window.history.replaceState(null, "", window.location.pathname);

    const voltarComErro = () => void navigate({ to: "/login", search: { erro: "cmiam" } });
    if (!code || !state || !iss) {
      voltarComErro();
      return;
    }
    preCarregarCodigoDoMeuDia();
    entrarPeloCmiam({ code, state, iss }).then(({ mustChangePassword, usuario }) => {
      // Com troca de senha pendente o servidor recusa o resto: nada a antecipar.
      if (!mustChangePassword) anteciparMeuDia();
      const destino = mustChangePassword ? "/senha" : destinoDepoisDeEntrar(usuario?.id);
      if (destino === "/app" || destino === "/senha") return navigate({ to: destino });
      window.location.assign(destino);
    }, voltarComErro);
  }, [navigate]);

  return (
    // Sem o vídeo: 2,4 MB disputando a rede com a tela que a pessoa está esperando.
    <TelaDeEntrada semVideo>
      <p role="status" className="font-sans text-sm text-slate-600 dark:text-slate-300">
        Concluindo a entrada…
      </p>
    </TelaDeEntrada>
  );
}

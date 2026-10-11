import { useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { InlineError } from "../shared/InlineError.js";
import { entrar } from "../auth/sessao.js";
import { TelaDeEntrada } from "./TelaDeEntrada";

/**
 * `/login` — F4 do doc 17: deixou de ser passagem e virou A TELA.
 *
 * Até aqui esta rota existia só para redirecionar ao Keycloak: montava, chamava `signIn()` e
 * mostrava "levando você para a tela de entrada…". A coleta de credencial acontecia fora do app,
 * numa página hospedada com o tema `cloudmountain`. Agora acontece aqui, dentro da MESMA moldura
 * (`TelaDeEntrada`: vídeo, véu, cartão, rodapé de marca) que a F14b construiu — quem entra vê a
 * mesma tela que já via, com o formulário no lugar do texto de espera.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote de componentes compartilhado — mesma técnica já aplicada a `CompaniesPage.tsx`
 * e `pages/setup/ui.tsx`. `LoginPage` roda fora da casca (sem sessão, sem `usePageChrome`),
 * então o rótulo/campo/botão ficam escritos direto aqui, sem componente compartilhado nem
 * `ui.tsx` novo nesta pasta.
 *
 * ## O que a recusa diz, e o que ela não diz
 *
 * "E-mail ou senha inválidos" é a resposta do servidor para e-mail inexistente, senha errada e
 * conta sem credencial — as três de propósito, e a tela repete o que o servidor disser sem
 * enfeitar. Distinguir na tela desfaria a decisão tomada no servidor.
 *
 * O 429 é a exceção que MERECE texto próprio: quem esbarrou no limite precisa saber que o
 * problema é o número de tentativas e não a senha, senão vai continuar tentando.
 *
 * ## Esqueci minha senha
 *
 * Não há link, e não é esquecimento. Este produto não tem remetente de e-mail de sistema (toda
 * saída usa a caixa pessoal de um usuário), então um "esqueci minha senha" por link não teria
 * como ser entregue — ver `UsersTeamsService.redefinirSenha` e a pendência no doc 22. O caminho
 * real é o administrador da organização gerar uma senha temporária, e é isso que o texto diz, em
 * vez de um link que abriria uma tela sem final.
 */
export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    setErro(null);
    setEntrando(true);
    try {
      const { mustChangePassword } = await entrar(email, senha);
      // A sessão já está gravada nos dois casos — é com ela que a troca obrigatória é feita.
      await navigate({ to: mustChangePassword ? "/senha" : "/app" });
    } catch (falha: unknown) {
      setErro(falha instanceof Error ? falha.message : "não foi possível entrar. Tente de novo.");
      setEntrando(false);
    }
  }

  return (
    <TelaDeEntrada>
      <form onSubmit={enviar} className="flex w-full flex-col gap-3.5">
        {/* Sem `max-w-80`: o cartão de entrada tem 380px e os campos ocupam a largura inteira
            dele — aqui não existe o default do componente para sobrescrever. */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-email" className="font-sans text-xs font-medium text-text-soft">
            E-mail
          </label>
          <input
            id="login-email"
            type="email"
            name="email"
            /* `username` e `current-password` são o que o gerenciador de senhas do navegador
               procura para oferecer o preenchimento — sem eles, quem guarda a senha no navegador
               precisa digitá-la à mão todas as vezes. */
            autoComplete="username"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-senha" className="font-sans text-xs font-medium text-text-soft">
            Senha
          </label>
          <input
            id="login-senha"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
          />
        </div>

        {erro ? <InlineError message={erro} /> : null}

        <button
          type="submit"
          disabled={entrando}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3.5 text-sm font-semibold text-brand-action-contrast shadow-sm transition-colors hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {entrando ? "Entrando…" : "Entrar"}
        </button>

        <p className="text-center font-sans text-[11px] text-text-muted">
          Esqueceu a senha? Peça a quem administra o CMCRM na sua organização — ele gera uma senha
          temporária para você.
        </p>
      </form>
    </TelaDeEntrada>
  );
}

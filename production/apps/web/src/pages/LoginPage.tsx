import { useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button, Field, Input } from "design-system";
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
        {/* `max-w-none` sobrescreve o `max-w-80` do Field aqui, na PÁGINA, nunca no componente:
            o cartão de entrada tem 380px e os campos ocupam a largura inteira dele. */}
        <Field label="E-mail" htmlFor="login-email" className="max-w-none">
          <Input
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
          />
        </Field>

        <Field label="Senha" htmlFor="login-senha" className="max-w-none">
          <Input
            id="login-senha"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
          />
        </Field>

        {erro ? <InlineError message={erro} /> : null}

        <Button type="submit" className="w-full justify-center" disabled={entrando}>
          {entrando ? "Entrando…" : "Entrar"}
        </Button>

        <p className="text-center font-sans text-[11px] text-text-muted">
          Esqueceu a senha? Peça a quem administra o CMCRM na sua organização — ele gera uma senha
          temporária para você.
        </p>
      </form>
    </TelaDeEntrada>
  );
}

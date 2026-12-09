import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  consultarEntradaUnica,
  consumirAvisoDeEntrada,
  entrar,
  iniciarEntradaUnica,
  type EntradaUnica,
} from "../auth/sessao.js";
import {
  AuxiliarDeEntrada,
  AvisoDeErroDeEntrada,
  BotaoDeEntrada,
  CampoDeEntrada,
  RotuloDeEntrada,
  TelaDeEntrada,
} from "./TelaDeEntrada";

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
  const [codigo, setCodigo] = useState("");
  // Volta da página de retorno do login único: mensagem genérica, sem o código do servidor.
  // A-NEW-04: conta desativada derruba a sessão e a tela diz isso, em vez de "sessão encerrada".
  const [erro, setErro] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("erro") === "cmiam"
      ? "Não foi possível entrar pelo login único. Tente de novo ou entre com e-mail e senha."
      : consumirAvisoDeEntrada(),
  );
  const [entrando, setEntrando] = useState(false);
  const [entradaUnica, setEntradaUnica] = useState<EntradaUnica | null>(null);
  const [indoParaOLoginUnico, setIndoParaOLoginUnico] = useState(false);

  useEffect(() => {
    let vivo = true;
    void consultarEntradaUnica().then((resposta) => {
      if (vivo) setEntradaUnica(resposta);
    });
    return () => {
      vivo = false;
    };
  }, []);

  /**
   * O `/start` nasce AQUI, no clique, e a navegação usa a URL da mesma resposta: cada chamada cria uma
   * transação e regrava o cookie `__Host-cmiam_tx`, então chamá-lo na montagem (duas vezes, num
   * redirecionamento de rota protegida ou em efeito repetido) deixava o cookie de uma com o `state` de
   * outra (`browser_mismatch`, F11-C70). Enquanto a chamada está no ar o botão fica desabilitado.
   */
  async function irParaOLoginUnico() {
    setIndoParaOLoginUnico(true);
    const inicio = await iniciarEntradaUnica();
    if (inicio?.mode === "redirect") {
      window.location.assign(inicio.url);
      return;
    }
    setEntradaUnica(inicio);
    setIndoParaOLoginUnico(false);
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    setErro(null);
    setEntrando(true);
    try {
      const { mustChangePassword } = await entrar(
        email,
        senha,
        entradaUnica?.mode === "contingency" ? codigo : undefined,
      );
      // A sessão já está gravada nos dois casos — é com ela que a troca obrigatória é feita.
      await navigate({ to: mustChangePassword ? "/senha" : "/app" });
    } catch (falha: unknown) {
      setErro(falha instanceof Error ? falha.message : "não foi possível entrar. Tente de novo.");
      setEntrando(false);
    }
  }

  return (
    <TelaDeEntrada>
      <form onSubmit={enviar} className="w-full space-y-4">
        {erro ? <AvisoDeErroDeEntrada message={erro} /> : null}

        <div>
          <RotuloDeEntrada htmlFor="login-email">E-mail Corporativo</RotuloDeEntrada>
          <CampoDeEntrada
            icone="mail"
            id="login-email"
            type="email"
            name="email"
            /* `username` e `current-password` são o que o gerenciador de senhas do navegador
               procura para oferecer o preenchimento — sem eles, quem guarda a senha no navegador
               precisa digitá-la à mão todas as vezes. */
            autoComplete="username"
            autoFocus
            required
            placeholder="voce@empresa.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div>
          <RotuloDeEntrada htmlFor="login-senha">Senha</RotuloDeEntrada>
          <CampoDeEntrada
            icone="lock"
            id="login-senha"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            placeholder="••••••••"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
          />
        </div>

        {entradaUnica?.mode === "contingency" ? (
          <div>
            <RotuloDeEntrada htmlFor="login-codigo">
              Código de contingência ou de liberação
            </RotuloDeEntrada>
            <CampoDeEntrada
              icone="lock"
              id="login-codigo"
              type="text"
              name="codigo"
              autoComplete="off"
              spellCheck={false}
              placeholder="CRM-XXXX-XXXX-XXXX-XXXX"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
            />
          </div>
        ) : null}

        <BotaoDeEntrada disabled={entrando} carregando={entrando}>
          Entrar
        </BotaoDeEntrada>

        {entradaUnica?.mode === "redirect" ? (
          <button
            type="button"
            disabled={indoParaOLoginUnico}
            onClick={() => void irParaOLoginUnico()}
            className="w-full rounded-lg border border-slate-300 py-2.5 font-sans text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Entrar com o login único
          </button>
        ) : null}
        {entradaUnica?.mode === "contingency" ? (
          <AuxiliarDeEntrada>
            O login único está em contingência. Entre com e-mail, senha e o código de contingência
            ou de liberação.
          </AuxiliarDeEntrada>
        ) : null}
        {entradaUnica?.mode === "unavailable" ? (
          <AuxiliarDeEntrada>O login único está indisponível no momento.</AuxiliarDeEntrada>
        ) : null}

        <AuxiliarDeEntrada>
          Esqueceu a senha? Peça a quem administra o CMCRM na sua organização — ele gera uma senha
          temporária para você.
        </AuxiliarDeEntrada>
      </form>
    </TelaDeEntrada>
  );
}

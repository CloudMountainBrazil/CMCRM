import { useEffect, useState, type FormEvent } from "react";
import { consultarRecuperacao, pedirRecuperacao } from "../api/recuperacao.js";
import { Acoes, Campo, FormDialog, Input } from "../shared/Formulario.js";
import { InlineError } from "../shared/InlineError.js";
import { AuxiliarDeEntrada } from "./TelaDeEntrada";

const CAMINHO_ADMINISTRATIVO =
  "Esqueceu a senha? Peça a quem administra o CMCRM na sua organização: essa pessoa gera uma senha temporária para você.";

/** Com servidor de envio, o link por e-mail; sem ele, o caminho pelo administrador. */
export function EsqueciMinhaSenha({ emailDigitado }: { emailDigitado: string }) {
  const [porEmail, setPorEmail] = useState(false);
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    let vivo = true;
    void consultarRecuperacao().then((sim) => {
      if (vivo) setPorEmail(sim);
    });
    return () => {
      vivo = false;
    };
  }, []);

  if (!porEmail) return <AuxiliarDeEntrada>{CAMINHO_ADMINISTRATIVO}</AuxiliarDeEntrada>;

  return (
    <div className="text-center">
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="rounded px-1 font-sans text-xs text-brand-600 underline dark:text-brand-500"
      >
        Esqueci minha senha
      </button>
      {aberto ? (
        <DialogoDoPedido emailDigitado={emailDigitado} onFechar={() => setAberto(false)} />
      ) : null}
    </div>
  );
}

/** O `form` fica num portal, fora do formulário de entrada. */
function DialogoDoPedido({
  emailDigitado,
  onFechar,
}: {
  emailDigitado: string;
  onFechar: () => void;
}) {
  const [email, setEmail] = useState(emailDigitado);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    // Os eventos do React sobem pelo portal até o formulário de entrada.
    evento.stopPropagation();
    setErro(null);
    setEnviando(true);
    try {
      await pedirRecuperacao(email.trim());
      setEnviado(true);
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível pedir o link.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <FormDialog
      title="Recuperar a senha"
      description="O link chega por e-mail, vale por 30 minutos e funciona uma vez."
      open
      onOpenChange={(abrir) => {
        if (!abrir) onFechar();
      }}
    >
      {enviado ? (
        <p role="status" className="font-sans type-aux text-text">
          Se houver uma conta ativa com esse e-mail, o link chega em alguns minutos. Se não chegar,
          peça a quem administra o CMCRM uma senha temporária.
        </p>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={enviar}>
          <Campo label="E-mail" htmlFor="recuperar-email">
            <Input
              id="recuperar-email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Campo>
          {erro ? <InlineError message={erro} /> : null}
          <Acoes rotulo="Enviar o link" rotuloEnviando="Enviando…" enviando={enviando} />
        </form>
      )}
    </FormDialog>
  );
}

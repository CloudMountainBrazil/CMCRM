import { Link, useNavigate } from "@tanstack/react-router";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Field, Input } from "design-system";
import { signIn } from "../shell/auth";
import logoLockup from "../assets/logo-lockup.png";
import logoLockupDark from "../assets/logo-lockup-dark.png";

const loginSchema = z.object({
  usuario: z.string().min(1, "Informe o nome de usuário ou e-mail."),
});

type LoginFormValues = z.infer<typeof loginSchema>;

/**
 * `/login` — a mesma tela de entrada dos três produtos, encenada.
 *
 * Até a F14 esta tela era um formulário próprio, com E-mail e Senha, cartão branco e nada mais.
 * Isso deixou de ser aceitável quando a F13 unificou a entrada dos três produtos num Keycloak só:
 * o protótipo é onde as telas são AVALIADAS, e uma tela de entrada que não se parece com a tela
 * de entrada de verdade faz a avaliação julgar outra coisa. A queixa que originou esta mudança
 * foi exatamente essa — "as telas estão diferentes".
 *
 * O que ela reproduz da tela real (`production/infra/keycloak/themes/cloudmountain/`):
 * o vídeo da montanha ao fundo com o véu por cima, o cartão centralizado com a logo do produto,
 * UM campo de identificação (a tela real pergunta a senha só no passo seguinte, por causa do
 * scope `organization` do realm) e o rodapé "Powered by CloudMountain".
 *
 * O que ela NÃO reproduz, de propósito: o "Licensed to" com a logo do cliente. Aquilo vem de uma
 * consulta real ao CMSaaS sobre uma instalação real — aqui não há instalação nenhuma, e desenhar
 * a marca de um cliente inventado seria fabricar dado numa tela feita para avaliar dado.
 *
 * O protótipo continua sem backend de autenticação: qualquer identificação não vazia entra. O
 * campo de senha saiu porque a tela real também não o mostra aqui, não porque a senha deixou de
 * importar.
 */
export function LoginPage() {
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({ resolver: zodResolver(loginSchema), mode: "onBlur" });

  function onSubmit() {
    signIn();
    void navigate({ to: "/app/today" });
  }

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-cover bg-center px-4"
      style={{ backgroundImage: "url(/hero-poster.webp)" }}
    >
      {/*
        `aria-hidden` porque é decoração: um leitor de tela anunciando "vídeo" antes do campo de
        entrada só atrapalha quem precisa entrar. `muted` + arquivo sem trilha de áudio é o que
        faz o navegador permitir o autoplay sem interação; `playsInline` impede o iOS de abrir em
        tela cheia. Mesmos atributos, pelos mesmos motivos, que `cloudmountain-fundo.js` usa na
        tela real.
      */}
      {/*
        O poster tambem entra como FUNDO do contentor, e nao so como atributo do <video>.
        Medido: quando o navegador nao consegue decodificar o arquivo, o elemento vai para
        MEDIA_ERR_SRC_NOT_SUPPORTED e para de desenhar o proprio poster — a tela fica BRANCA, sem
        erro visivel. Foi assim que esta tela apareceu vazia numa captura, com o arquivo integro
        (md5 conferido), servido com `video/mp4` e com Range (206) funcionando.
        Com o quadro no fundo, o pior caso vira a imagem parada em vez de nada, que e exatamente o
        que `prefers-reduced-motion` ja entrega de proposito.
      */}
      <video
        aria-hidden="true"
        autoPlay
        muted
        loop
        playsInline
        poster="/hero-poster.webp"
        /*
         * `src` DIRETO no <video>, e nao um <source> filho.
         *
         * Medido: com `<source>`, o React monta o <video> primeiro e anexa o filho depois — a
         * essa altura o navegador ja rodou o algoritmo de selecao de recurso e desistiu.
         * Resultado: `networkState === 3` (NETWORK_NO_SOURCE), `readyState === 0`, o arquivo
         * nunca chega a ser pedido na rede, e a tela fica branca sem nenhum erro. O poster
         * carrega (200) e mesmo assim nao pinta, porque o elemento esta em estado de "sem fonte".
         *
         * O tema do Keycloak nao tem esse problema porque monta o <video> por JS, com
         * appendChild — o filho ja esta la quando o elemento entra no documento.
         */
        src="/hero-loop.mp4"
        className="absolute inset-0 h-full w-full object-cover"
      />

      {/* O véu vem entre o vídeo e o cartão: sem ele o texto perde contraste conforme o quadro
          muda, e o cartão flutua sobre imagem em movimento. */}
      <div aria-hidden="true" className="absolute inset-0 bg-white/45 dark:bg-black/55" />

      <div className="relative z-10 flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
        <img src={logoLockup} alt="CMCRM" className="brand-lockup-light h-auto w-40" />
        <img src={logoLockupDark} alt="CMCRM" className="brand-lockup-dark h-auto w-40" />
        <div className="text-center">
          <h1 className="font-sans text-lg font-semibold text-text">Entrar na sua conta</h1>
          <p className="mt-1 font-sans text-[13px] text-text-soft">Protótipo navegável — Gate D</p>
        </div>

        <form className="flex w-full flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
          <Field
            label="Nome de usuário ou e-mail"
            htmlFor="login-usuario"
            error={Boolean(errors.usuario)}
            help={errors.usuario?.message}
          >
            <Input
              id="login-usuario"
              type="text"
              autoComplete="username"
              placeholder="voce@empresa.com"
              error={Boolean(errors.usuario)}
              aria-invalid={Boolean(errors.usuario)}
              {...register("usuario")}
            />
          </Field>
          <Button type="submit" className="w-full justify-center">
            Entrar
          </Button>
        </form>

        <Link to="/setup/welcome" className="font-sans text-[12px] font-medium text-accent hover:underline">
          Ainda não tem uma organização? Iniciar configuração
        </Link>
      </div>

      {/* Rodapé de marca, na mesma anatomia da tela real: rótulo minúsculo em versalete sobre a
          marca da casa. A versão de assinatura branca, porque o scrim atrás dela é escuro nos
          dois temas — igual ao tema do Keycloak. */}
      <div className="pointer-events-none absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-1 rounded-[14px] border border-white/10 bg-[rgba(10,18,32,0.42)] px-[1.15rem] py-[0.6rem] backdrop-blur-[10px]">
        <span className="font-mono text-[9px] uppercase leading-none tracking-[0.12em] text-white/80">
          Powered by
        </span>
        <img src="/logo-cloudmountain.png" alt="CloudMountain" className="block h-8 w-auto opacity-85" />
      </div>
    </div>
  );
}

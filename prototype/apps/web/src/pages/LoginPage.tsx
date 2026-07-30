import { Link, useNavigate } from "@tanstack/react-router";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Field, Input } from "design-system";
import { signIn } from "../shell/auth";
import logoLockup from "../assets/logo-lockup.png";
import logoLockupDark from "../assets/logo-lockup-dark.png";

const loginSchema = z.object({
  email: z.string().min(1, "Informe o e-mail.").email("Informe um e-mail válido."),
  senha: z.string().min(1, "Informe a senha."),
});

type LoginFormValues = z.infer<typeof loginSchema>;

/**
 * `/login` — formulário real (Fase 5, doc 08). O protótipo não tem backend
 * de autenticação: qualquer combinação válida (e-mail bem formado + senha
 * não vazia) é aceita, já que o objetivo aqui é validar o fluxo de formulário
 * (React Hook Form + Zod) e o guard de rota herdado da Fase 4, não credenciais
 * reais.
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
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
        <img src={logoLockup} alt="CloudMountain" className="brand-lockup-light h-auto w-40" />
        <img src={logoLockupDark} alt="CloudMountain" className="brand-lockup-dark h-auto w-40" />
        <div className="text-center">
          <h1 className="font-sans text-lg font-semibold text-text">CMCRM</h1>
          <p className="mt-1 font-sans text-[13px] text-text-soft">Protótipo navegável — Gate D</p>
        </div>

        <form className="flex w-full flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
          <Field label="E-mail" htmlFor="login-email" error={Boolean(errors.email)} help={errors.email?.message}>
            <Input
              id="login-email"
              type="email"
              autoComplete="username"
              placeholder="voce@empresa.com"
              error={Boolean(errors.email)}
              aria-invalid={Boolean(errors.email)}
              {...register("email")}
            />
          </Field>
          <Field label="Senha" htmlFor="login-senha" error={Boolean(errors.senha)} help={errors.senha?.message}>
            <Input
              id="login-senha"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              error={Boolean(errors.senha)}
              aria-invalid={Boolean(errors.senha)}
              {...register("senha")}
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
    </div>
  );
}

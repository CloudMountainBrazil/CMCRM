import { execFileSync } from "node:child_process";

export function run(
  args: string[],
  opts: { input?: Buffer; stdoutFd?: number; env?: NodeJS.ProcessEnv; captureStderr?: boolean } = {},
) {
  console.log(`$ ${args.join(" ")}`);
  return execFileSync(args[0]!, args.slice(1), {
    stdio: [opts.input ? "pipe" : "ignore", opts.stdoutFd ?? "pipe", opts.captureStderr ? "pipe" : "inherit"],
    input: opts.input,
    env: opts.env ?? process.env,
    maxBuffer: 1024 * 1024 * 512,
  });
}

export function psql(db: string, sql: string): string {
  const user = process.env.POSTGRES_ADMIN_USER;
  if (!user) throw new Error("POSTGRES_ADMIN_USER não definido — copie .env.example para .env");
  return run(["docker", "exec", "cmcrm-spike12-postgres", "psql", "-U", user, "-d", db, "-t", "-c", sql]).toString().trim();
}

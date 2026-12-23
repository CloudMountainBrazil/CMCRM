/* eslint-disable sonarjs/no-os-command-from-path -- ferramenta de medição para o host de dev: `docker` do PATH do operador, de propósito */
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import Fastify from "fastify";
import { parseTrustedProxies } from "../src/common/trusted-proxies.js";

/**
 * F3 do CMIaM, bloco F — MEDE o `request.ip` da API atrás do MESMO nginx da instalação, com pedidos
 * de verdade. Não substitui teste: é a medição que o `trustProxy` por lista fechada pede, porque o
 * valor de `request.ip` depende do que o nginx realmente acrescenta ao `X-Forwarded-For`.
 *
 * O que ele faz, tudo dentro desta execução (nada fica de pé depois):
 *   1. lê do `docker-compose.install.yml` o `default.conf` do serviço `proxy` (o heredoc
 *      `NGINX_CONF`), sem copiar para outro lugar — o que se mede é o que a instalação roda;
 *   2. cria uma rede docker descartável e sobe um nginx com esse arquivo, com `api` e `web`
 *      apontando para o gateway da rede (onde roda a "API" desta medição);
 *   3. a "API" é um Fastify com a MESMA opção `trustProxy` de `main.ts` (`parseTrustedProxies`
 *      sobre `TRUSTED_PROXIES`), respondendo `request.ip`, o endereço do socket e o
 *      `X-Forwarded-For` recebido;
 *   4. dispara os pedidos de um contêiner-cliente com IP próprio, com e sem `X-Forwarded-For`
 *      forjado, atrás do nginx e direto na API, para três configurações da lista.
 *
 * Uso (no host de dev, com Docker): `pnpm --filter api exec tsx scripts/medir-ip-do-cliente.ts
 * --compose=../../infra/dedicated/docker-compose.install.yml`. Só LÊ o compose; não toca a stack real.
 */
const IMAGEM =
  "nginx:1.30.9-alpine3.24@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce";
const PORTA_DA_API = 3000; // fixa no `proxy_pass http://api:3000` do compose
// O cmcrm-dev-01 é um LXC que não consegue recarregar o perfil docker-default do AppArmor: sem isto
// nenhum contêiner sobe (mesmo motivo do `security_opt` de docker-compose.override.yml).
const SEM_APPARMOR = ["--security-opt", "apparmor=unconfined"];

const execFileAsync = promisify(execFile);

function docker(...args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

function confDoProxy(compose: string): string {
  const texto = readFileSync(compose, "utf8");
  const ini = texto.indexOf("<<'NGINX_CONF'");
  const fim = texto.indexOf("NGINX_CONF\n", ini + 20);
  if (ini < 0 || fim < 0) throw new Error("heredoc NGINX_CONF não encontrado no compose");
  const linhas = texto.slice(texto.indexOf("\n", ini) + 1, fim).split("\n");
  const recuo = Math.min(
    ...linhas.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length),
  );
  return linhas
    .map((l) => l.slice(recuo))
    .join("\n")
    .replaceAll("$$", "$") // escape do compose
    .replaceAll("${CMCRM_PROXY_MAX_BODY_MB:-64}", "64");
}

interface Visto {
  ip: string;
  socket: string;
  xff: string | null;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { compose: { type: "string" } } });
  if (!values.compose) throw new Error("informe --compose=<docker-compose.install.yml>");

  const pasta = mkdtempSync(path.join(tmpdir(), "medir-ip-"));
  const sufixo = String(process.pid);
  const rede = `cmcrm-medir-ip-${sufixo}`;
  const nginx = `cmcrm-medir-ip-nginx-${sufixo}`;
  writeFileSync(path.join(pasta, "default.conf"), confDoProxy(values.compose));

  try {
    docker("network", "create", rede);
    const gateway = docker(
      "network",
      "inspect",
      rede,
      "--format",
      "{{(index .IPAM.Config 0).Gateway}}",
    );
    const subrede = docker(
      "network",
      "inspect",
      rede,
      "--format",
      "{{(index .IPAM.Config 0).Subnet}}",
    );
    docker(
      "run",
      "-d",
      "--name",
      nginx,
      "--network",
      rede,
      ...SEM_APPARMOR,
      "--add-host",
      `api:${gateway}`,
      "--add-host",
      `web:${gateway}`,
      "-v",
      `${path.join(pasta, "default.conf")}:/etc/nginx/conf.d/default.conf:ro`,
      IMAGEM,
    );
    const ipDoNginx = docker(
      "inspect",
      nginx,
      "--format",
      `{{(index .NetworkSettings.Networks "${rede}").IPAddress}}`,
    );
    // ASSÍNCRONO de propósito: a "API" desta medição roda NESTE processo, e um `execFileSync`
    // travaria o laço de eventos enquanto o contêiner-cliente espera a resposta dela.
    const cliente = async (
      extra: string[],
      alvo: string,
    ): Promise<{ ipDoCliente: string; visto: Visto }> => {
      const { stdout } = await execFileAsync("docker", [
        "run",
        "--rm",
        "--network",
        rede,
        ...SEM_APPARMOR,
        IMAGEM,
        "sh",
        "-c",
        `echo "$(hostname -i | cut -d' ' -f1) $(wget -qO- ${extra.join(" ")} http://${alvo}/api/ip)"`,
      ]);
      const [ipDoCliente, ...json] = stdout.trim().split(" ");
      return { ipDoCliente: ipDoCliente ?? "?", visto: JSON.parse(json.join(" ")) as Visto };
    };
    // espera o nginx subir
    for (let i = 0; i < 30; i += 1) {
      if (docker("inspect", nginx, "--format", "{{.State.Running}}") === "true") break;
    }

    console.log(`rede ${rede} sub-rede ${subrede} gateway ${gateway}; nginx em ${ipDoNginx}`);
    const cenarios: [string, string | undefined][] = [
      ["SEM TRUSTED_PROXIES (como era até a F3)", undefined],
      [`TRUSTED_PROXIES=${ipDoNginx} (só o nginx)`, ipDoNginx],
      [`TRUSTED_PROXIES=${subrede} (a sub-rede do compose)`, subrede],
    ];
    for (const [titulo, lista] of cenarios) {
      const api = Fastify({ trustProxy: parseTrustedProxies(lista) });
      api.get("/api/ip", async (request) => ({
        ip: request.ip,
        socket: request.raw.socket.remoteAddress ?? "",
        xff: (request.headers["x-forwarded-for"] as string | undefined) ?? null,
      }));
      await api.listen({ host: gateway, port: PORTA_DA_API });
      console.log(`\n== ${titulo}`);
      const pedidos: [string, string[], string][] = [
        ["cliente → nginx → API", [], ipDoNginx],
        [
          "cliente → nginx → API, com X-Forwarded-For forjado",
          ["--header", "'X-Forwarded-For: 1.2.3.4'"],
          ipDoNginx,
        ],
        [
          "cliente → API direto, com X-Forwarded-For forjado",
          ["--header", "'X-Forwarded-For: 1.2.3.4'"],
          `${gateway}:${PORTA_DA_API}`,
        ],
      ];
      for (const [rotulo, extra, alvo] of pedidos) {
        const { ipDoCliente, visto } = await cliente(extra, alvo);
        console.log(
          `${rotulo}\n   IP real do cliente: ${ipDoCliente} | socket da API: ${visto.socket} | ` +
            `X-Forwarded-For recebido: ${visto.xff ?? "(nenhum)"} | request.ip: ${visto.ip}`,
        );
      }
      await api.close();
    }
  } finally {
    try {
      docker("rm", "-f", nginx);
    } catch {
      /* já removido */
    }
    try {
      docker("network", "rm", rede);
    } catch {
      /* já removida */
    }
    rmSync(pasta, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

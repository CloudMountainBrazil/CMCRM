#!/usr/bin/env python3
"""Veredito e issue dos workflows de homologação (homolog-zap, homolog-k6, homolog-front).

Uso:
    esteira_homolog.py alvo                 # a allowlist: o alvo é só ZAP_BASE_URL e ele responde
    esteira_homolog.py addhost              # `--add-host NOME:IP` do alvo (ESTEIRA_ALVO_IP), p/ container irmão
    esteira_homolog.py relatorio REL.json   # converte o relatório do scanner em aviso/bloqueio
    esteira_homolog.py falhou CHECK         # rodada que falhou: abre/atualiza a issue de falha do CHECK

REL.json = {"check": "homolog-zap", "rodou": true, "achados": ["..."], "resumo": ["..."]}
  rodou   : o scanner terminou de verdade (cobertura provada). Falso/ausente = FALHA em QUALQUER modo.
  achados : o que vira aviso (ou bloqueio). `resumo` entra na issue como contexto, não como achado.

ESTEIRA_MODO = aviso (padrão) | bloqueio. Em aviso o achado vira ::warning::, resumo no passo e UMA
issue aberta com o rótulo `esteira-aviso` (a mesma é atualizada a cada run); o passo sai 0. Em bloqueio
o achado sai 1. Scanner que não rodou, relatório ilegível ou issue não registrada saem 1 nos dois modos.

Homologação só nas demos: o único alvo permitido é o da variável ZAP_BASE_URL (secret do repositório).
Nunca imprime o valor de segredo (nem a URL do alvo, só o status HTTP).
"""
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROTULO = "esteira-aviso"
MAX_ACHADOS = 100
CHECKS = ("homolog-zap", "homolog-k6", "homolog-front")


def falha(msg):
    print(f"FALHA DE VERIFICAÇÃO: {msg}")
    sys.exit(1)


def limpa(v, n=300):
    s = re.sub(r"[\x00-\x1f\x7f`]", " ", str(v)).strip()
    return s.replace("::", ": :")[:n]


def origem(url):
    p = urllib.parse.urlsplit(url)
    return (p.scheme, p.hostname, p.port or (443 if p.scheme == "https" else 80))


def base_valida():
    base = os.environ.get("ZAP_BASE_URL", "").strip()
    if not base or origem(base)[0] not in ("http", "https") or not origem(base)[1]:
        falha("ZAP_BASE_URL ausente ou inválida (secret do repositório)")
    return base


def addhost():
    """Imprime `--add-host NOME:IP` (para docker run) se ESTEIRA_ALVO_IP estiver definido."""
    ip = os.environ.get("ESTEIRA_ALVO_IP", "").strip()
    if ip:
        print(f"--add-host {origem(base_valida())[1]}:{ip}")
    return 0


def mapeia_lan(base):
    """O runner (quality-01) não está no tailnet: o nome do alvo (certificado válido para ele) é
    resolvido para o IP da LAN da demo, declarado na variável do repositório ESTEIRA_ALVO_IP."""
    ip = os.environ.get("ESTEIRA_ALVO_IP", "").strip()
    if not ip:
        return
    if not re.fullmatch(r"(\d{1,3}\.){3}\d{1,3}", ip):
        falha("ESTEIRA_ALVO_IP inválido (esperado IPv4)")
    with open("/etc/hosts", "a", encoding="utf-8") as f:
        f.write(f"{ip} {origem(base)[1]}\n")
    print("alvo resolvido pela LAN (ESTEIRA_ALVO_IP)")


def versao():
    """Registra no log a versão servida pela demo (só o campo commit/versão do corpo de /api/ready ou
    equivalente). Usa o mesmo alvo (ZAP_BASE_URL) e a mesma resolução do passo `alvo`; nunca imprime a URL."""
    base = base_valida().rstrip("/")
    o = urllib.parse.urlsplit(base)
    raiz = f"{o.scheme}://{o.netloc}"
    chaves = ("commit", "sha", "git_sha", "revision", "version", "versao", "build")
    caminhos = ["/api/ready", "/ready", "/api/health/readiness", "/health/readiness", "/api/health", "/health", "/api/version", "/version"]
    vistos = []
    ctx = ssl.create_default_context()
    for prefixo in dict.fromkeys((raiz, base)):
        for c in caminhos:
            try:
                # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- prefixo e derivado de base_valida() (http/https, alvo unico ZAP_BASE_URL)
                with urllib.request.urlopen(urllib.request.Request(prefixo + c, method="GET"), timeout=15, context=ctx) as r:
                    corpo = json.loads(r.read(65536).decode("utf-8", "replace"))
            except urllib.error.HTTPError as e:
                try:
                    corpo = json.loads(e.read(65536).decode("utf-8", "replace"))
                except ValueError:
                    continue
            except (urllib.error.URLError, OSError, ValueError):
                continue
            if not isinstance(corpo, dict) or (prefixo + c) in vistos:
                continue
            vistos.append(prefixo + c)
            achou = {k: corpo[k] for k in chaves if isinstance(corpo.get(k), (str, int)) and not isinstance(corpo.get(k), bool)}
            if achou:
                print(f"versão servida pela demo (GET {c}): " + ", ".join(f"{k}={limpa(v, 60)}" for k, v in achou.items()))
                return 0
    print("versão servida pela demo: o alvo não expõe campo commit/versão em /api/ready nem em rotas equivalentes (informativo, não bloqueia)")
    return 0


def alvo():
    base = base_valida()
    mapeia_lan(base)
    extra = [a for a in sys.argv[2:] if origem(a) != origem(base)]
    if extra:
        falha(f"allowlist: {len(extra)} URL(s) fora do ZAP_BASE_URL; homologação só no alvo declarado")
    try:
        ctx = ssl.create_default_context()
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- base vem de base_valida(): esquema restrito a http/https e host obrigatorio; alvo unico ZAP_BASE_URL
        with urllib.request.urlopen(urllib.request.Request(base, method="GET"), timeout=20, context=ctx) as r:
            codigo = r.status
    except urllib.error.HTTPError as e:
        codigo = e.code
    except (urllib.error.URLError, OSError) as e:
        falha(f"o alvo não é alcançável deste runner ({type(getattr(e, 'reason', e)).__name__})")
    print(f"alvo permitido (ZAP_BASE_URL) responde HTTP {codigo}")
    if codigo >= 500:
        falha(f"o alvo respondeu HTTP {codigo}")
    return 0


class Forgejo:
    def __init__(self):
        base = os.environ.get("ESTEIRA_FORGE_URL", "https://forge-01.cloudmountain.internal").rstrip("/")
        self.url = f"{base}/api/v1/repos/{os.environ['GITHUB_REPOSITORY']}"
        self.token = os.environ["FORGEJO_TOKEN"]
        ca = os.environ.get("ESTEIRA_CA", "/tmp/forge-ca.crt")
        self.ctx = ssl.create_default_context(cafile=ca if os.path.exists(ca) else None)

    def req(self, metodo, caminho, corpo=None):
        dados = json.dumps(corpo).encode() if corpo is not None else None
        r = urllib.request.Request(self.url + caminho, data=dados, method=metodo, headers={
            "Authorization": f"token {self.token}", "Content-Type": "application/json"})
        self.ultima = f"{metodo} {caminho.split('?')[0]}"
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL montada de ESTEIRA_FORGE_URL (variavel do workflow, https por padrao) + GITHUB_REPOSITORY do runner; nao e entrada externa
        with urllib.request.urlopen(r, timeout=30, context=self.ctx) as resp:
            return json.load(resp)

    def rotulo_id(self):
        for l in self.req("GET", "/labels?limit=100"):
            if l["name"] == ROTULO:
                return l["id"]
        try:
            return self.req("POST", "/labels", {"name": ROTULO, "color": "#e4a11b",
                            "description": "Aviso da esteira de qualidade (modo aviso, não bloqueia)"})["id"]
        except urllib.error.HTTPError as e:
            if e.code == 403:
                return None
            raise

    def registra(self, titulo, corpo):
        lid = self.rotulo_id()
        for i in self.req("GET", f"/issues?state=open&type=issues&limit=50&q={urllib.parse.quote(titulo)}"):
            if i["title"] == titulo:
                self.req("PATCH", f"/issues/{i['number']}", {"body": corpo})
                if lid and not any(x["id"] == lid for x in i.get("labels") or []):
                    self.req("POST", f"/issues/{i['number']}/labels", {"labels": [lid]})
                return f"issue #{i['number']} atualizada", lid is not None
        nova = self.req("POST", "/issues", {"title": titulo, "body": corpo, "labels": [lid] if lid else []})
        return f"issue #{nova['number']} criada", lid is not None


def falhou():
    """Uma issue de falha por workflow (título fixo, atualizada a cada rodada que falha). Só rodada,
    passos que falharam (id do workflow) e hora: nada de segredo, alvo ou conta."""
    check = sys.argv[2] if len(sys.argv) > 2 else ""
    if check not in CHECKS:
        falha(f"check desconhecido: {limpa(check, 30)}")
    try:
        passos = json.loads(os.environ.get("ESTEIRA_PASSOS", "") or "{}")
        ruins = [limpa(k, 60) for k, v in passos.items() if v.get("outcome") == "failure"]
    except (ValueError, AttributeError):
        ruins = []
    hora = datetime.now(timezone.utc).strftime("%d/%m/%Y %H:%M UTC")
    corpo = "\n".join([
        f"A rodada de {check} **falhou**.", "",
        f"- Rodada: {limpa(os.environ.get('ESTEIRA_RUN_URL', ''))}",
        f"- Passo que falhou: {', '.join(ruins) or 'não identificado (ver o log da rodada)'}",
        f"- Hora do aviso: {hora}",
        *(["- Cobertura: entrada pelo CMIaM não coberta."] if check != "homolog-front" else []), "",
        "Esta issue é atualizada a cada rodada que falha. Rodada boa não a fecha: feche depois do conserto."])
    api = Forgejo()
    try:
        res, _ = api.registra(f"[{ROTULO}] {check} falhou ({os.environ['GITHUB_REPOSITORY'].split('/')[-1]})", corpo)
    except (urllib.error.URLError, OSError, KeyError, ValueError) as e:
        motivo = f"HTTP {e.code} em {api.ultima}" if isinstance(e, urllib.error.HTTPError) else type(e).__name__
        falha(f"falha NÃO registrada na issue do Forgejo ({motivo})")
    print(f"falha registrada: {res}")
    return 0


def relatorio():
    if len(sys.argv) < 3:
        falha("uso: esteira_homolog.py relatorio REL.json")
    modo = os.environ.get("ESTEIRA_MODO", "aviso") or "aviso"
    if modo not in ("aviso", "bloqueio"):
        falha(f"ESTEIRA_MODO inválido: {limpa(modo, 30)} (use aviso ou bloqueio)")
    try:
        with open(sys.argv[2], encoding="utf-8") as f:
            rel = json.load(f)
        check, achados, resumo = rel["check"], [limpa(a) for a in rel["achados"]], [limpa(r) for r in rel.get("resumo", [])]
    except (OSError, ValueError, KeyError, TypeError) as e:
        falha(f"relatório {sys.argv[2]} ausente ou ilegível ({type(e).__name__})")
    if check not in CHECKS:
        falha(f"check desconhecido: {limpa(check, 30)}")
    if rel.get("rodou") is not True:
        falha(f"{check}: o scanner NÃO rodou até o fim ({limpa(rel.get('motivo', 'sem motivo'), 200)}); não procurar não é não achar")
    for r in resumo:
        print(f"  {r}")
    avisos = [limpa(a) for a in rel.get("avisos", [])]
    print(f"{check}: {len(achados)} achado(s), {len(avisos)} aviso(s), modo {modo}")
    if not achados and not avisos:
        return 0
    for a in (achados + avisos)[:MAX_ACHADOS]:
        print(f"  {a}")
    bloqueia = modo == "bloqueio" and bool(achados)
    if bloqueia:
        print(f"BLOQUEIO: {len(achados)} achado(s) de {check}")
    # avisos (ex.: Medium/Low do ZAP) nunca bloqueiam; em modo aviso os achados também viram aviso
    avisar = avisos if modo == "bloqueio" else achados + avisos
    if not avisar:
        return 1 if bloqueia else 0
    for a in avisar[:MAX_ACHADOS]:
        print(f"::warning title={check}::{a}")
    run_url = os.environ.get("ESTEIRA_RUN_URL", "")
    corpo = "\n".join([
        f"A esteira acusou **{len(avisar)}** aviso(s) de {check} (não bloqueia).", "",
        f"Último run: {limpa(run_url)}", "", "Contexto:", "```", *resumo, "```", "", "Achados:", "```",
        *avisar[:MAX_ACHADOS], "```", "",
        f"Mais {len(avisar) - MAX_ACHADOS} omitidos." if len(avisar) > MAX_ACHADOS else "",
        "Esta issue é atualizada a cada run enquanto o achado existir. Em `ESTEIRA_MODO=bloqueio` o achado reprova o check."])
    api = Forgejo()
    try:
        res, rotulado = api.registra(f"[{ROTULO}] {check} ({os.environ['GITHUB_REPOSITORY'].split('/')[-1]})", corpo)
    except (urllib.error.URLError, OSError, KeyError, ValueError) as e:
        motivo = f"HTTP {e.code} em {api.ultima}" if isinstance(e, urllib.error.HTTPError) else type(e).__name__
        falha(f"achado NÃO registrado na issue do Forgejo ({motivo}); aviso sem registro não vale")
    print(f"aviso registrado: {res}")
    if not rotulado:
        falha(f"o rótulo `{ROTULO}` não existe e o token do job não pode criá-lo (HTTP 403)")
    return 1 if bloqueia else 0


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "alvo":
        sys.exit(alvo())
    if cmd == "versao":
        sys.exit(versao())
    if cmd == "addhost":
        sys.exit(addhost())
    if cmd == "relatorio":
        sys.exit(relatorio())
    if cmd == "falhou":
        sys.exit(falhou())
    falha("uso: esteira_homolog.py alvo | relatorio REL.json")

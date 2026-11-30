#!/usr/bin/env python3
"""Converte o relatório de um scanner do pr-extra.yml em achados e os reporta conforme ESTEIRA_MODO.

Uso:
    esteira_pr_extra.py squawk   RELATORIO.json
    esteira_pr_extra.py licencas RELATORIO.json POLITICA.txt

ESTEIRA_MODO = aviso (padrão) | bloqueio. Qualquer outro valor é erro de configuração.
  aviso    : achado vira ::warning:: no log, resumo no passo e UMA issue aberta no repositório
             com o rótulo `esteira-aviso` (a mesma issue é atualizada a cada run); o passo sai 0.
  bloqueio : achado faz o passo sair 1. Sem issue.

Scanner que não rodou NÃO é aviso: relatório ausente, ilegível ou de formato inesperado, política
vazia ou issue que não pôde ser registrada saem 1 em QUALQUER modo.

Nunca imprime valor de segredo; só regra, arquivo, pacote e licença. Todo texto que vem do PR passa
por `limpa()`: o log de CI é lido por quem tem acesso ao repositório, e uma linha começada em `::`
seria interpretada como comando do runner.
"""
import fnmatch
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

ROTULO = "esteira-aviso"
TITULOS = {"squawk": "migração perigosa (squawk)", "licencas": "licença proibida (trivy)"}
MAX_ACHADOS = 100


def falha(msg):
    print(f"FALHA DE VERIFICAÇÃO: {msg}")
    sys.exit(1)


def limpa(v, n=200):
    s = re.sub(r"[\x00-\x1f\x7f`]", " ", str(v)).strip()
    s = s.replace("::", ": :")
    return s[:n]


def ler_json(caminho):
    try:
        with open(caminho, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        falha(f"relatório {caminho} ausente ou ilegível ({type(e).__name__})")


def de_squawk(caminho):
    doc = ler_json(caminho)
    if not isinstance(doc, list):
        falha("relatório do squawk não é uma lista JSON")
    out = []
    for a in doc:
        if not isinstance(a, dict) or "rule_name" not in a:
            falha("item do relatório do squawk sem rule_name")
        out.append(f"{limpa(a['rule_name'], 60)}  {limpa(a.get('file'), 120)}:{limpa(a.get('line'), 8)}"
                   f" — {limpa(a.get('message'), 160)}")
    return out


def de_licencas(caminho, politica):
    try:
        with open(politica, encoding="utf-8") as f:
            regras = [l.strip().upper() for l in f if l.strip() and not l.lstrip().startswith("#")]
    except OSError as e:
        falha(f"política de licenças ilegível ({type(e).__name__})")
    if not regras:
        falha("política de licenças vazia")
    doc = ler_json(caminho)
    if not isinstance(doc, dict) or "SchemaVersion" not in doc:
        falha("relatório do trivy sem SchemaVersion")
    out = []
    for r in doc.get("Results") or []:
        for l in r.get("Licenses") or []:
            nome = str(l.get("Name", ""))
            if any(fnmatch.fnmatchcase(nome.upper(), p) for p in regras):
                out.append(f"{limpa(nome, 60)}  pacote {limpa(l.get('PkgName'), 100)}  em {limpa(r.get('Target'), 100)}")
    return sorted(set(out))


class Forgejo:
    def __init__(self):
        base = os.environ.get("ESTEIRA_FORGE_URL", "https://forge-01.cloudmountain.internal").rstrip("/")
        self.repo = os.environ["GITHUB_REPOSITORY"]
        self.url = f"{base}/api/v1/repos/{self.repo}"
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
        """Id do rótulo, ou None se não existe e o token do job não pode criá-lo (403)."""
        for l in self.req("GET", "/labels?limit=100"):
            if l["name"] == ROTULO:
                return l["id"]
        try:
            return self.req("POST", "/labels", {"name": ROTULO, "color": "#e4a11b",
                            "description": "Aviso da esteira de qualidade (modo aviso, não bloqueia o merge)"})["id"]
        except urllib.error.HTTPError as e:
            if e.code == 403:
                return None
            raise

    def registra(self, titulo, corpo):
        """Cria ou atualiza a issue. Devolve (descrição, rótulo_aplicado)."""
        lid = self.rotulo_id()
        for i in self.req("GET", f"/issues?state=open&type=issues&limit=50&q={urllib.parse.quote(titulo)}"):
            if i["title"] == titulo:
                self.req("PATCH", f"/issues/{i['number']}", {"body": corpo})
                if lid and not any(x["id"] == lid for x in i.get("labels") or []):
                    self.req("POST", f"/issues/{i['number']}/labels", {"labels": [lid]})
                return f"issue #{i['number']} atualizada", lid is not None
        nova = self.req("POST", "/issues", {"title": titulo, "body": corpo, "labels": [lid] if lid else []})
        return f"issue #{nova['number']} criada", lid is not None


def main():
    if len(sys.argv) < 3 or sys.argv[1] not in TITULOS:
        falha("uso: esteira_pr_extra.py squawk R.json | licencas R.json POLITICA.txt")
    check = sys.argv[1]
    modo = os.environ.get("ESTEIRA_MODO", "aviso") or "aviso"
    if modo not in ("aviso", "bloqueio"):
        falha(f"ESTEIRA_MODO inválido: {limpa(modo, 30)} (use aviso ou bloqueio)")
    if check == "squawk":
        achados = de_squawk(sys.argv[2])
    else:
        if len(sys.argv) < 4:
            falha("licencas exige a política como 3º argumento")
        achados = de_licencas(sys.argv[2], sys.argv[3])

    print(f"{check}: {len(achados)} achado(s), modo {modo}")
    if not achados:
        return 0
    for a in achados[:MAX_ACHADOS]:
        print(f"  {a}")
    if len(achados) > MAX_ACHADOS:
        print(f"  ... e mais {len(achados) - MAX_ACHADOS}")
    if modo == "bloqueio":
        print(f"BLOQUEIO: {len(achados)} achado(s) de {TITULOS[check]}")
        return 1

    run_url = os.environ.get("ESTEIRA_RUN_URL", "")
    pr = os.environ.get("ESTEIRA_PR", "")
    for a in achados[:MAX_ACHADOS]:
        print(f"::warning title={TITULOS[check]}::{a}")
    corpo = "\n".join([
        f"A esteira acusou **{len(achados)}** achado(s) de {TITULOS[check]} em modo **aviso** (não bloqueia o merge).",
        "",
        f"Último run: {limpa(run_url, 300)}" + (f" — PR #{limpa(pr, 10)}" if pr else ""),
        "",
        "```",
        *achados[:MAX_ACHADOS],
        "```",
        "",
        "Esta issue é atualizada a cada run enquanto o achado existir. Corrija, ou registre exceção em "
        "`policies/exceptions.md`. Ao passar para `ESTEIRA_MODO=bloqueio` o achado reprova o check.",
    ])
    api = Forgejo()
    try:
        res, rotulado = api.registra(f"[{ROTULO}] {TITULOS[check]}", corpo)
    except (urllib.error.URLError, OSError, KeyError, ValueError) as e:
        motivo = f"HTTP {e.code} em {api.ultima}" if isinstance(e, urllib.error.HTTPError) else type(e).__name__
        falha(f"achado NÃO registrado na issue do Forgejo ({motivo}); aviso sem registro não vale")
    print(f"aviso registrado: {res}")
    if not rotulado:
        falha(f"o rótulo `{ROTULO}` não existe neste repositório e o token do job não pode criá-lo (HTTP 403); "
              "crie o rótulo uma vez, com permissão de admin do repositório")
    resumo = os.environ.get("FORGEJO_STEP_SUMMARY") or os.environ.get("GITHUB_STEP_SUMMARY")
    if resumo:
        with open(resumo, "a", encoding="utf-8") as f:
            f.write(f"### Aviso: {TITULOS[check]}\n\n{len(achados)} achado(s). {res}.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

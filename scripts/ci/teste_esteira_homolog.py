#!/usr/bin/env python3
"""Prova homolog-zap e homolog-k6 com a entrada pelo CMIaM, contra um CMCRM e um CMIaM falsos.

CMCRM (com a API do ZAP) e CMIaM são dois servidores locais, em origens diferentes: nada sai da
máquina. O k6 é o do PATH (ou K6_BIN). Uso: teste_esteira_homolog.py zap|k6

Vermelho: senha errada no CMIaM, zero páginas internas e sessão que cai no meio. Em toda rodada: o
alvo é só o CMCRM, nada vai ao CMIaM depois da entrada e ninguém chama logout.
"""
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.parse

AQUI = os.path.dirname(os.path.abspath(__file__))
SENHA = "senha-de-teste"
estado = {}
CM = IAM = ""


class Base(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def responde(self, codigo, corpo, local=None):
        dados = json.dumps(corpo).encode()
        self.send_response(codigo)
        if local:
            self.send_header("Location", local)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dados)))
        self.end_headers()
        self.wfile.write(dados)

    def corpo(self):
        return json.loads(self.rfile.read(int(self.headers["Content-Length"])) or b"{}")


class Cmiam(Base):
    def do_GET(self):
        estado["iam"].append(self.path)
        caminho = urllib.parse.urlsplit(self.path).path
        if caminho == "/oidc/authorize":
            return self.responde(302, {}, "/login?request=abc")
        if caminho == "/oidc/volta":
            return self.responde(302, {}, f"{CM}/auth/cmiam/retorno?code=c&state=s")
        self.responde(200, {})

    def do_POST(self):
        estado["iam"].append(self.path)
        c = self.corpo()
        ok = c.get("password") == SENHA and c.get("auth_request") == "abc"
        self.responde(200 if ok else 401, {"redirect": "/oidc/volta"} if ok else {})


class Cmcrm(Base):
    def do_POST(self):
        self.corpo()
        estado["posts"].append(self.path)
        if self.path in ("/api/auth/cmiam/callback", "/api/auth/refresh"):
            return self.responde(200, {"accessToken": "t", "refreshToken": "r", "mustChangePassword": False})
        self.responde(404, {})

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path == "/api/auth/cmiam/start":
            volta = urllib.parse.quote(f"{CM}/auth/cmiam/retorno", safe="")
            return self.responde(200, {"mode": "redirect", "url": f"{IAM}/oidc/authorize?redirect_uri={volta}"})
        if u.path == "/api/health":
            return self.responde(200, {})
        if u.path == "/api/ai/org-settings":
            return self.responde(200, {"aiEnabled": False})
        if u.path.startswith("/api/"):
            estado["lidas"] += 1
            if estado["cai"] and estado["lidas"] > 1:
                return self.responde(401, {})
            return self.responde(estado["interno"], {})
        rota = u.path[len("/JSON/"):].strip("/")
        q = dict(urllib.parse.parse_qsl(u.query))
        estado["zap"].append((rota, q))
        if rota == "core/action/newSession":
            estado["vistas"] = set()
        if rota == "core/action/accessUrl":
            estado["vistas"].add(q["url"])
        fixo = {
            "spider/action/scan": {"scan": "1"}, "ascan/action/scan": {"scan": "1"},
            "spider/view/status": {"status": "100"}, "ascan/view/status": {"status": "100"},
            "pscan/view/recordsToScan": {"recordsToScan": "0"},
            "ascan/view/excludedFromScan": {"excludedFromScan": ["x"]},
            "context/view/context": {"context": {"id": "1"}},
            "core/view/urls": {"urls": sorted(estado["vistas"])},
            "search/view/messagesByResponseRegex": {"messagesByResponseRegex": []},
            "core/view/numberOfMessages": {"numberOfMessages": "1"},
            "core/view/alerts": {"alerts": []},
        }
        self.responde(200, fixo.get(rota, {}))


def alvo_so_cmcrm():
    """Tudo o que o driver pediu ao ZAP fica no CMCRM; o CMIaM só aparece para ser excluído."""
    iam = IAM.split("//")[1].replace(".", r"\.")
    for rota, q in estado["zap"]:
        texto = " ".join(v for k, v in q.items() if k != "apikey")
        if rota != "core/action/excludeFromProxy" and (IAM in texto or iam in texto):
            return f"CMIaM em {rota}"
        if rota in ("core/action/accessUrl", "spider/action/scan") and not q["url"].startswith(CM + "/"):
            return f"URL fora do CMCRM em {rota}"
    if estado["zap"]:
        rotas = [r for r, _ in estado["zap"]]
        fora = [q.get("regex", "") for r, q in estado["zap"] if r in ("context/action/excludeFromContext", "spider/action/excludeFromScan")]
        if "core/action/excludeFromProxy" not in rotas or len(fora) < 2 or not all("logout" in f for f in fora):
            return "CMIaM ou logout não excluídos do ZAP"
    if any("logout" in p for p in estado["posts"]):
        return "logout chamado"
    return ""


def roda(check, pasta, senha, interno, cai, admin):
    estado.update(interno=interno, cai=cai, lidas=0, vistas=set(), iam=[], zap=[], posts=[])
    cfg = {
        "login": {"via": "cmiam", "cmiam_origem": IAM},
        "papeis": {"admin": {"opcional": True, "user_env": "UA", "pass_env": "PA"},
                   "usuario": {"user_env": "U", "pass_env": "P"}},
        "zap": {"sementes": ["/health", "/companies", "/leads"], "excluir_ascan": ["/users"]},
        "k6": {"vus": 1, "duracao": "2s", "pausa_s": 1, "endpoints": [
            {"nome": "health", "path": "/health", "papel": "admin"},
            {"nome": "usuarios", "path": "/users", "papel": "admin"},
            {"nome": "empresas", "path": "/companies", "papel": "usuario"}]},
    }
    arq, sai, metas, sessao = (os.path.join(pasta, n) for n in ("cfg.json", "rel.json", "metas.json", "sessao.json"))
    for nome, dado in ((arq, cfg), (metas, {})):
        with open(nome, "w", encoding="utf-8") as f:
            json.dump(dado, f)
    for velho in (sai, sessao):
        if os.path.exists(velho):
            os.remove(velho)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("ZAP_", "ESTEIRA_"))}
    env.update(ZAP_BASE_URL=CM + "/api", ZAP_API=CM, ZAP_KEY="k", ESTEIRA_SESSAO=sessao, U="c@exemplo.invalid", P=senha,
               GITHUB_REPOSITORY="teste/teste")
    if admin:
        env.update(UA="a@exemplo.invalid", PA=SENHA)

    def passo(*cmd):
        p = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=120)
        return p.returncode, p.stdout + p.stderr

    py = (sys.executable, "-I")
    codigo, log = passo(*py, os.path.join(AQUI, "esteira_homolog_entrada.py"), "entrar", arq)
    depois_da_entrada = len(estado["iam"])
    rodou = False
    if codigo == 0:
        if check == "zap":
            codigo, saida = passo(*py, os.path.join(AQUI, "esteira_homolog_zap.py"), arq, sai)
        else:
            codigo, saida = passo(os.environ.get("K6_BIN", "k6"), "run", "--no-usage-report", "--quiet", "-e", f"CONFIG={arq}",
                                  "-e", f"METAS={metas}", "-e", f"SAIDA={sai}", "-e", f"SESSAO={sessao}",
                                  os.path.join(AQUI, "esteira_homolog_k6.js"))
        log += saida
        if os.path.exists(sai):
            with open(sai, encoding="utf-8") as f:
                rel = json.load(f)
            rodou = rel.get("rodou") is True
            log += "\n".join(rel.get("resumo", []))
            # O vermelho do workflow sai do passo do scanner ou do passo de veredito.
            if codigo == 0:
                codigo, saida = passo(*py, os.path.join(AQUI, "esteira_homolog.py"), "relatorio", sai)
                log += saida
    problema = alvo_so_cmcrm()
    if len(estado["iam"]) != depois_da_entrada:
        problema = "pedido ao CMIaM depois da entrada"
    return codigo, rodou, log, problema


def main():
    global CM, IAM
    check = sys.argv[1] if len(sys.argv) > 1 else ""
    if check not in ("zap", "k6"):
        sys.exit("uso: teste_esteira_homolog.py zap|k6")
    servidores = [http.server.ThreadingHTTPServer(("127.0.0.1", 0), h) for h in (Cmcrm, Cmiam)]
    for s in servidores:
        threading.Thread(target=s.serve_forever, daemon=True).start()
    CM, IAM = (f"http://127.0.0.1:{s.server_address[1]}" for s in servidores)
    pasta = tempfile.mkdtemp()
    ruins = 0
    # nome, senha, status das páginas internas, sessão cai, com admin, vermelho, trecho no log
    casos = [("entrada boa com administrador", SENHA, 200, False, True, False, "visitadas depois do login"),
             ("sem administrador: declara", SENHA, 200, False, False, False, "administração não cobertas"),
             ("senha errada no CMIaM", "errada", 200, False, False, True, "401"),
             ("zero páginas internas", SENHA, 403, False, False, True, "visitadas depois do login"),
             ("sessão cai no meio", SENHA, 200, True, False, True, "caiu")]
    try:
        for nome, senha, interno, cai, admin, vermelho, trecho in casos:
            codigo, rodou, log, problema = roda(check, pasta, senha, interno, cai, admin)
            ok = ((codigo != 0 and not rodou) if vermelho else (codigo == 0 and rodou)) and trecho in log and not problema
            ok = ok and "entrada pelo CMIaM não coberta" not in log and senha not in log
            ok = ok and (("administração não cobertas" in log) is (not admin) or senha != SENHA)
            print(f"{'OK' if ok else 'FALHOU'} {check} {nome}: saída {codigo} ({'vermelho' if codigo else 'verde'}) {problema}")
            if not ok:
                ruins += 1
                print(log[-2000:])
    finally:
        for s in servidores:
            s.shutdown()
        shutil.rmtree(pasta)
    sys.exit(1 if ruins else 0)


if __name__ == "__main__":
    main()

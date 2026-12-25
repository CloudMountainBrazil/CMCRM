#!/usr/bin/env python3
"""Prova que homolog-zap e homolog-k6 ficam VERMELHOS com login errado e com zero páginas internas.

Alvo e API do ZAP são um servidor local: nada sai da máquina. O k6 é o do PATH (ou K6_BIN).
Uso: teste_esteira_homolog.py zap|k6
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
estado = {"interno": 200, "vistas": set()}


class Falso(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def responde(self, codigo, corpo):
        dados = json.dumps(corpo).encode()
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dados)))
        self.end_headers()
        self.wfile.write(dados)

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        ok = corpo.get("senha") == SENHA
        self.responde(200 if ok else 401, {"accessToken": "t"} if ok else {})

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if not u.path.startswith("/JSON/"):
            return self.responde(200 if u.path == "/health" else estado["interno"], {})
        rota = u.path[len("/JSON/"):].strip("/")
        q = dict(urllib.parse.parse_qsl(u.query))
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


def roda(check, base, pasta, senha, interno):
    estado["interno"] = interno
    cfg = {
        "login": {"caminho": "/auth/login", "campo_usuario": "email", "campo_senha": "senha", "campo_token": "accessToken"},
        "papeis": {"admin": {"user_env": "U", "pass_env": "P"}},
        "zap": {"sementes": ["/health", "/users"], "excluir_ascan": ["/users"]},
        "k6": {"vus": 1, "duracao": "2s", "pausa_s": 1, "endpoints": [
            {"nome": "health", "path": "/health", "papel": "admin"},
            {"nome": "usuarios", "path": "/users", "papel": "admin"}]},
    }
    arq, sai, metas = (os.path.join(pasta, n) for n in ("cfg.json", "rel.json", "metas.json"))
    for nome, dado in ((arq, cfg), (metas, {})):
        with open(nome, "w", encoding="utf-8") as f:
            json.dump(dado, f)
    if os.path.exists(sai):
        os.remove(sai)
    env = {**os.environ, "ZAP_BASE_URL": base, "ZAP_API": base, "ZAP_KEY": "k", "U": "a@exemplo.invalid", "P": senha,
           "GITHUB_REPOSITORY": "teste/teste"}
    if check == "zap":
        cmd = [sys.executable, "-I", os.path.join(AQUI, "esteira_homolog_zap.py"), arq, sai]
    else:
        cmd = [os.environ.get("K6_BIN", "k6"), "run", "--no-usage-report", "--quiet", "-e", f"CONFIG={arq}",
               "-e", f"METAS={metas}", "-e", f"SAIDA={sai}", os.path.join(AQUI, "esteira_homolog_k6.js")]
    p = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=120)
    log, codigo, rodou = p.stdout + p.stderr, p.returncode, False
    if os.path.exists(sai):
        with open(sai, encoding="utf-8") as f:
            rodou = json.load(f).get("rodou") is True
        # O vermelho do workflow sai do passo do scanner ou do passo de veredito.
        if codigo == 0:
            v = subprocess.run([sys.executable, "-I", os.path.join(AQUI, "esteira_homolog.py"), "relatorio", sai],
                               env=env, capture_output=True, text=True, timeout=60)
            log, codigo = log + v.stdout + v.stderr, v.returncode
    return codigo, rodou, log


def main():
    check = sys.argv[1] if len(sys.argv) > 1 else ""
    if check not in ("zap", "k6"):
        sys.exit("uso: teste_esteira_homolog.py zap|k6")
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Falso)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    pasta = tempfile.mkdtemp()
    ruins = 0
    casos = [("entrada boa", SENHA, 200, False, "visitadas depois do login"),
             ("login errado", "errada", 200, True, "401"),
             ("zero páginas internas", SENHA, 403, True, "visitadas depois do login")]
    try:
        for nome, senha, interno, vermelho, trecho in casos:
            codigo, rodou, log = roda(check, base, pasta, senha, interno)
            ok = ((codigo != 0 and not rodou) if vermelho else (codigo == 0 and rodou)) and trecho in log
            ok = ok and "entrada pelo CMIaM não coberta" in log
            print(f"{'OK' if ok else 'FALHOU'} {check} {nome}: saída {codigo} ({'vermelho' if codigo else 'verde'})")
            if not ok:
                ruins += 1
                print(log[-2000:])
    finally:
        srv.shutdown()
        shutil.rmtree(pasta)
    sys.exit(1 if ruins else 0)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Driver do ZAP (zap-stable em container irmão) para o homolog-zap.yml: um scan por PAPEL.

Uso: esteira_homolog_zap.py CONFIG.json SAIDA.json
Env: ZAP_API (ex. http://zap:8080), ZAP_KEY, ZAP_BASE_URL (único alvo), e as variáveis de
usuário/senha que o CONFIG nomeia. Nada disso é impresso.

Autenticação: login por API por papel (config `login`: caminho, campos e campo do token; padrão
POST /api/auth/login {email,password} -> token); o token entra como cabeçalho
Authorization em todo pedido do ZAP (regra do replacer), numa sessão nova por papel.
Allowlist: contexto só com a origem de ZAP_BASE_URL, modo `protect` (o ZAP não ataca fora do
contexto) e qualquer semente de outra origem aborta o run.
Cobertura: para cada semente o driver mede o status com o token (prova de que a sessão autentica)
e lista as URLs que o ZAP viu. Papel sem NENHUMA URL autenticada além de /login = não rodou.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

cfg = json.load(open(sys.argv[1], encoding="utf-8"))
zcfg = cfg["zap"]
BASE = os.environ["ZAP_BASE_URL"].rstrip("/")
if urllib.parse.urlsplit(BASE).scheme not in ("http", "https") or not urllib.parse.urlsplit(BASE).netloc:
    sys.exit("ZAP_BASE_URL invalida (esperado http/https com host)")
ORIG = "{0.scheme}://{0.netloc}".format(urllib.parse.urlsplit(BASE))
API = os.environ["ZAP_API"].rstrip("/")
KEY = os.environ["ZAP_KEY"]
LOGIN = {"caminho": "/api/auth/login", "campo_usuario": "email", "campo_senha": "password", "campo_token": "token", **cfg.get("login", {})}
rel = {"check": "homolog-zap", "rodou": False, "achados": [], "resumo": []}


def zap(caminho, **params):
    params["apikey"] = KEY
    url = f"{API}/JSON/{caminho}/?{urllib.parse.urlencode(params)}"
    # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL = ZAP_API, constante http://127.0.0.1:PORTA do workflow homolog-zap.yml (loopback do DinD)
    with urllib.request.urlopen(url, timeout=120) as r:
        return json.load(r)


def http(metodo, url, corpo=None, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(url, data=json.dumps(corpo).encode() if corpo else None, method=metodo, headers=h)
    try:
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL = ZAP_BASE_URL (esquema http/https validado no inicio) + semente do homolog.json versionado
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, b""


def esperar(estado, espera_max_s, rotulo):
    ini = time.time()
    while time.time() - ini < espera_max_s:
        p = int(estado())
        if p >= 100:
            return
        time.sleep(10)
    raise RuntimeError(f"{rotulo} passou de {espera_max_s}s")


def por_papel(papel, p):
    usuario, senha = os.environ.get(p["user_env"]), os.environ.get(p["pass_env"])
    if not usuario or not senha:
        raise RuntimeError(f"credencial do papel {papel} ausente")
    st, corpo = http("POST", BASE + LOGIN["caminho"], {LOGIN["campo_usuario"]: usuario, LOGIN["campo_senha"]: senha})
    token = json.loads(corpo or b"{}").get(LOGIN["campo_token"]) if st == 200 else None
    if not token:
        raise RuntimeError(f"login do papel {papel} falhou (HTTP {st})")

    # Sessão limpa, só o contexto do alvo, cabeçalho do papel, modo protect.
    zap("core/action/newSession", overwrite="true")
    zap("core/action/setMode", mode="protect")
    ctx = f"esteira-{papel}"
    zap("context/action/newContext", contextName=ctx)
    zap("context/action/includeInContext", contextName=ctx, regex=re.escape(ORIG) + "/.*")
    zap("context/action/excludeFromContext", contextName=ctx, regex=".*/(logout|auth/login|auth/refresh).*")
    zap("context/action/setContextInScope", contextName=ctx, booleanInScope="true")
    zap("replacer/action/addRule", description=f"esteira-{papel}", enabled="true", matchType="REQ_HEADER",
        matchRegex="false", matchString="Authorization", replacement=f"Bearer {token}")

    sementes = [s for s in zcfg["sementes"] if not s.startswith(LOGIN["caminho"])]
    medidas = {}
    for s in sementes:
        url = BASE + s
        if urllib.parse.urlsplit(url).netloc != urllib.parse.urlsplit(BASE).netloc:
            raise RuntimeError("semente fora da allowlist")
        medidas[s] = http("GET", url, token=token)[0]
        zap("core/action/accessUrl", url=url, followRedirects="true")
    sid = zap("spider/action/scan", url=(ORIG if zcfg.get("spider_na_origem") else BASE) + "/", contextName=ctx, recurse="true", maxChildren=str(zcfg.get("max_filhos", 50)))["scan"]
    esperar(lambda: zap("spider/view/status", scanId=sid)["status"], 600, "spider")
    for s in sementes:  # o spider zera o estado de atividade; semente de novo garante o nó na árvore
        zap("core/action/accessUrl", url=BASE + s, followRedirects="true")

    zap("ascan/action/setOptionThreadPerHost", Integer=str(zcfg.get("threads", 2)))
    zap("ascan/action/setOptionDelayInMs", Integer=str(zcfg.get("atraso_ms", 200)))
    zap("ascan/action/setOptionMaxScanDurationInMins", Integer=str(zcfg.get("max_min", 15)))
    ctx_id = zap("context/view/context", contextName=ctx)["context"]["id"]
    aid = zap("ascan/action/scan", contextId=str(ctx_id), recurse="true")["scan"]
    esperar(lambda: zap("ascan/view/status", scanId=aid)["status"], (zcfg.get("max_min", 15) + 5) * 60, "ascan")
    zap("pscan/action/enableAllScanners")
    esperar(lambda: 100 if int(zap("pscan/view/recordsToScan")["recordsToScan"]) == 0 else 0, 300, "pscan")

    urls = [u for u in zap("core/view/urls", baseurl=ORIG)["urls"] if u.startswith(ORIG)]
    fora = [u for u in zap("core/view/urls")["urls"] if not u.startswith(ORIG)]
    if fora:
        raise RuntimeError(f"ZAP tocou {len(fora)} URL(s) fora da allowlist")
    alem_login = sorted({urllib.parse.urlsplit(u).path for u in urls} - {"/", "/login"})
    autenticadas = [s for s, c in medidas.items() if 200 <= c < 300]
    rel["resumo"].append(f"{papel}: sementes autenticadas 2xx {len(autenticadas)}/{len(sementes)} "
                         f"(status: {', '.join(f'{s}={c}' for s, c in medidas.items())})")
    rel["resumo"].append(f"{papel}: URLs vistas pelo ZAP além de /login: {len(alem_login)}: {', '.join(alem_login[:40])}")
    if not autenticadas or not alem_login:
        raise RuntimeError(f"cobertura autenticada NÃO provada para o papel {papel}")

    alertas = zap("core/view/alerts", baseurl=ORIG, start="0", count="5000")["alerts"]
    nivel = {"High": 3, "Medium": 2, "Low": 1, "Informational": 0}
    agreg = {}
    for a in alertas:
        k = (a["risk"], a["alert"])
        agreg.setdefault(k, set()).add(urllib.parse.urlsplit(a["url"]).path)
    cont = {}
    for (risco, nome), paths in sorted(agreg.items(), key=lambda kv: -nivel.get(kv[0][0], 0)):
        cont[risco] = cont.get(risco, 0) + 1
        linha = f"{risco}: {nome} em {len(paths)} URL(s) (papel {papel}), ex. {sorted(paths)[0]}"
        # Decisão do dono: achado ALTO ou CRÍTICO impede a ida para produção; Medium e Low só avisam.
        # (o ZAP não tem nível Critical; High é o teto.)
        if risco in zcfg.get("risco_achado", ["High"]):
            rel["achados"].append(linha)
        elif risco in zcfg.get("risco_aviso", ["Medium", "Low"]):
            rel.setdefault("avisos", []).append(linha)
    rel["resumo"].append(f"{papel}: alertas distintos por risco {json.dumps(cont, ensure_ascii=False)}; {len(urls)} URL(s) no total")
    zap("replacer/action/removeRule", description=f"esteira-{papel}")


try:
    for papel, p in cfg["papeis"].items():
        por_papel(papel, p)
    rel["rodou"] = True
except Exception as e:  # o motivo vai para o veredito; sem segredo (token nunca entra em mensagem)
    rel["motivo"] = f"{type(e).__name__}: {str(e)[:150]}"
    print("ERRO:", rel["motivo"])
finally:
    json.dump(rel, open(sys.argv[2], "w", encoding="utf-8"))

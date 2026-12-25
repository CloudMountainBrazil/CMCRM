#!/usr/bin/env python3
"""Driver do ZAP (zap-stable em container irmão) para o homolog-zap.yml: um scan por PAPEL.

Uso: esteira_homolog_zap.py CONFIG.json SAIDA.json
Env: ZAP_API (ex. http://zap:8080), ZAP_KEY, ZAP_BASE_URL (único alvo), e as variáveis de
usuário/senha que o CONFIG nomeia. Nada disso é impresso.

Autenticação: a sessão de cada papel vem do passo de entrada pelo CMIaM (esteira_homolog_entrada.py);
o access token entra como cabeçalho
Authorization em todo pedido do ZAP (regra do replacer), numa sessão nova por papel.
Allowlist: contexto só com a origem de ZAP_BASE_URL, modo `protect` (o ZAP não ataca fora do
contexto) e qualquer semente de outra origem aborta o run.
A sessão é renovada só no CMCRM; se cair no meio, a rodada reprova. Sem IA desligada não há ataque
ativo. Nada de logout nem de CMIaM no contexto.
Cobertura: para cada semente o driver mede o status com o token (prova de que a sessão autentica)
e lista as URLs que o ZAP viu. Papel sem NENHUMA URL autenticada além de /login = não rodou.
"""
import email.utils
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import esteira_homolog_entrada as entrada  # noqa: E402

cfg = json.load(open(sys.argv[1], encoding="utf-8"))
zcfg = cfg["zap"]
BASE = os.environ["ZAP_BASE_URL"].rstrip("/")
if urllib.parse.urlsplit(BASE).scheme not in ("http", "https") or not urllib.parse.urlsplit(BASE).netloc:
    sys.exit("ZAP_BASE_URL invalida (esperado http/https com host)")
ORIG = "{0.scheme}://{0.netloc}".format(urllib.parse.urlsplit(BASE))
API = os.environ["ZAP_API"].rstrip("/")
KEY = os.environ["ZAP_KEY"]
FORA_DA_SESSAO = r".*/(logout|auth/).*"  # o scan não entra, não renova e não sai da sessão
# Respondem 2xx sem sessão: não provam que o login deu acesso a nada.
PUBLICAS = {"/health", "/ready"}
rel = {"check": "homolog-zap", "rodou": False, "achados": [], "resumo": []}


def zap(caminho, **params):
    params["apikey"] = KEY
    url = f"{API}/JSON/{caminho}/?{urllib.parse.urlencode(params)}"
    # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL = ZAP_API, constante http://127.0.0.1:PORTA do workflow homolog-zap.yml (loopback do DinD)
    with urllib.request.urlopen(url, timeout=120) as r:
        return json.load(r)


def espera_429(cab, n):
    """Segundos a esperar após um 429: Retry-After (segundos ou data HTTP), senão RateLimit-Reset, senão backoff."""
    v = (cab.get("Retry-After") or cab.get("RateLimit-Reset") or "").strip()
    if v.isdigit():
        s = int(v)
    elif v:
        try:
            s = int(email.utils.parsedate_to_datetime(v).timestamp() - time.time())
        except (TypeError, ValueError):
            s = 15 * 2 ** (n - 1)
    else:
        s = 15 * 2 ** (n - 1)
    return max(1, min(s, 960)) + 1


N429 = {"driver": 0, "vencido": 0}
CAB = {}


def http(metodo, url, corpo=None, token=None, tentativas=5):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    for n in range(1, tentativas + 1):
        r = urllib.request.Request(url, data=json.dumps(corpo).encode() if corpo else None, method=metodo, headers=h)
        try:
            # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL = ZAP_BASE_URL (esquema http/https validado no inicio) + semente do homolog.json versionado
            with urllib.request.urlopen(r, timeout=30) as resp:
                CAB.update({k.lower(): v for k, v in resp.headers.items()})
                return resp.status, resp.read()
        except urllib.error.HTTPError as e:
            CAB.update({k.lower(): v for k, v in e.headers.items()})
            if e.code != 429:
                return e.code, b""
            N429["driver"] += 1
            if n == tentativas:
                N429["vencido"] += 1
                return 429, b""
            w = espera_429(e.headers, n)
            print(f"alvo respondeu 429 (tentativa {n}/{tentativas}); aguardo {w}s (Retry-After)", flush=True)
            time.sleep(w)
    return 429, b""


ORC = None  # orçamento do alvo: {"req_s": ..., "limite": ..., "janela_s": ...}; None = sem governo de ritmo


def limite_do_alvo():
    """Limite de taxa medido pelo cabeçalho da última resposta 2xx (RateLimit-Policy "N;w=S" ou RateLimit-Limit);
    sem cabeçalho cai para zap.limite_req/janela_s do homolog.json. Só vale com zap.ritmo_pelo_limite = true."""
    if not zcfg.get("ritmo_pelo_limite"):
        return None
    lim, jan, fonte = None, None, ""
    m = re.match(r"\s*(\d+)\s*;\s*w=(\d+)", CAB.get("ratelimit-policy", ""))
    if m:
        lim, jan, fonte = int(m[1]), int(m[2]), "cabeçalho RateLimit-Policy"
    elif CAB.get("ratelimit-limit", "").isdigit():
        lim, jan, fonte = int(CAB["ratelimit-limit"]), int(zcfg.get("janela_s", 900)), "cabeçalho RateLimit-Limit (janela do homolog.json)"
    elif zcfg.get("limite_req"):
        lim, jan, fonte = int(zcfg["limite_req"]), int(zcfg.get("janela_s", 900)), "homolog.json (alvo sem cabeçalho de limite)"
    if not lim:
        rel["resumo"].append("limite de taxa do alvo: não informado; ritmo do homolog.json mantido")
        return None
    frac = float(zcfg.get("fracao_do_limite", 0.7))
    req_s = lim * frac / jan
    rel["resumo"].append(f"limite de taxa do alvo: {lim} req / {jan} s ({fonte}), restante {CAB.get('ratelimit-remaining', '?')}; "
                         f"ritmo do ZAP {req_s:.2f} req/s ({int(frac * 100)}% do limite), 1 thread")
    print(rel["resumo"][-1], flush=True)
    return {"req_s": req_s, "limite": lim, "janela_s": jan}


def esperar(estado, espera_max_s, rotulo, pausa=None, retoma=None, vigiar=None):
    """Espera o scan acabar. Com ORC, governa o ritmo: se o ZAP enviou mais do que o orçamento permite, pausa o scan até o
    orçamento alcançar o consumo e retoma (o ZAP não lê Retry-After nem limite de taxa)."""
    ini = time.time()
    base = int(zap("core/view/numberOfMessages")["numberOfMessages"])
    pausas, visto = 0, time.time()
    while time.time() - ini < espera_max_s:
        if vigiar and time.time() - visto >= 60:
            vigiar()
            visto = time.time()
        p = int(estado())
        if p >= 100:
            if pausas:
                print(f"{rotulo}: {pausas} pausa(s) para respeitar o limite do alvo", flush=True)
            return
        if ORC and pausa:
            usado = int(zap("core/view/numberOfMessages")["numberOfMessages"]) - base
            permitido = max(10, ORC["req_s"] * 30) + ORC["req_s"] * (time.time() - ini)
            if usado > permitido:
                pausa()
                pausas += 1
                time.sleep(min(120, (usado - permitido) / ORC["req_s"]))
                retoma()
        time.sleep(2 if ORC else 10)
    raise RuntimeError(f"{rotulo} passou de {espera_max_s}s")


def regra(papel, token):
    zap("replacer/action/addRule", description=f"esteira-{papel}", enabled="true", matchType="REQ_HEADER",
        matchRegex="false", matchString="Authorization", replacement=f"Bearer {token}")


def vigia(papel, ref, atual):
    """Sessão que cai no meio reprova. Renova no CMCRM antes de vencer e troca o cabeçalho do ZAP."""
    if not ref:
        return
    st = http("GET", BASE + ref, token=atual["token"])[0]
    if st in (401, 403):
        raise RuntimeError(f"a sessão do papel {papel} caiu no meio (HTTP {st})")
    novo = entrada.token(papel)
    if novo != atual["token"]:
        zap("replacer/action/removeRule", description=f"esteira-{papel}")
        regra(papel, novo)
        atual["token"] = novo


def ataque_ativo(papel, ctx, vigiar):
    st, corpo = http("GET", BASE + "/ai/org-settings", token=entrada.token(papel))
    if st != 200 or json.loads(corpo or b"{}").get("aiEnabled") is not False:
        linha = f"{papel}: ataque ativo NÃO rodado (IA da demo ligada ou não confirmada desligada); só rastreio e varredura passiva"
        rel.setdefault("avisos", []).append(linha)
        print(linha, flush=True)
        return
    zap("ascan/action/setOptionThreadPerHost", Integer=str(1 if ORC else zcfg.get("threads", 2)))
    zap("ascan/action/setOptionDelayInMs", Integer=str(zcfg.get("atraso_ms", 200)))
    zap("ascan/action/setOptionMaxScanDurationInMins", Integer=str(zcfg.get("max_min", 15)))
    # ZCF1 (03/12/2026): o ataque ativo nao toca as rotas de ESCRITA DE CONFIGURACAO da demo (lista por produto em
    # homolog.json zap.excluir_ascan, prefixo de caminho relativo a ZAP_BASE_URL). Spider e scan passivo seguem normais.
    excl = zcfg.get("excluir_ascan")
    if not excl:
        raise RuntimeError("homolog.json sem zap.excluir_ascan: sem a lista de exclusões o ataque ativo não roda")
    zap("ascan/action/clearExcludedFromScan")
    for pref in excl:
        zap("ascan/action/excludeFromScan", regex=re.escape(BASE) + re.escape(pref) + r"(/.*|\?.*)?")
    zap("ascan/action/excludeFromScan", regex=FORA_DA_SESSAO)
    ativas = zap("ascan/view/excludedFromScan")["excludedFromScan"]
    if len(ativas) < len(excl):
        raise RuntimeError(f"ZAP aceitou {len(ativas)} de {len(excl)} exclusões do ataque ativo")
    linha = f"{papel}: ataque ativo EXCLUI {len(excl)} rota(s) de configuração: {', '.join(excl)}"
    rel["resumo"].append(linha)
    print(linha, flush=True)
    ctx_id = zap("context/view/context", contextName=ctx)["context"]["id"]
    aid = zap("ascan/action/scan", contextId=str(ctx_id), recurse="true")["scan"]
    esperar(lambda: zap("ascan/view/status", scanId=aid)["status"], (zcfg.get("max_min", 15) + 5) * 60, "ascan",
            lambda: zap("ascan/action/pause", scanId=aid), lambda: zap("ascan/action/resume", scanId=aid), vigiar)


def por_papel(papel):
    token = entrada.token(papel)

    # Sessão limpa, só o contexto do alvo, cabeçalho do papel, modo protect.
    zap("core/action/newSession", overwrite="true")
    zap("core/action/setMode", mode="protect")
    ctx = f"esteira-{papel}"
    zap("context/action/newContext", contextName=ctx)
    zap("context/action/includeInContext", contextName=ctx, regex=re.escape(ORIG) + "/.*")
    zap("context/action/excludeFromContext", contextName=ctx, regex=FORA_DA_SESSAO)
    zap("context/action/setContextInScope", contextName=ctx, booleanInScope="true")
    regra(papel, token)
    iam = entrada.origem(cfg["login"]["cmiam_origem"])
    zap("core/action/excludeFromProxy", regex=re.escape(iam) + ".*")
    zap("spider/action/excludeFromScan", regex=FORA_DA_SESSAO)

    sementes = [s for s in zcfg["sementes"] if not s.startswith("/auth/")]
    medidas = {}
    for s in sementes:
        url = BASE + s
        if urllib.parse.urlsplit(url).netloc != urllib.parse.urlsplit(BASE).netloc:
            raise RuntimeError("semente fora da allowlist")
        medidas[s] = http("GET", url, token=token)[0]
        zap("core/action/accessUrl", url=url, followRedirects="true")
    global ORC
    if N429["vencido"]:
        raise RuntimeError(f"alvo seguiu respondendo 429 após esperar o Retry-After ({N429['vencido']} semente(s)); cobertura do papel {papel} não provada")
    ORC = limite_do_alvo()
    autenticadas = [s for s, c in medidas.items() if 200 <= c < 300]
    ref = next((s for s in autenticadas if s not in PUBLICAS), None)
    atual = {"token": token}
    vigiar = lambda: vigia(papel, ref, atual)  # noqa: E731
    if ORC:
        zap("spider/action/setOptionThreadCount", Integer="1")
    sid = zap("spider/action/scan", url=(ORIG if zcfg.get("spider_na_origem") else BASE) + "/", contextName=ctx, recurse="true", maxChildren=str(zcfg.get("max_filhos", 50)))["scan"]
    esperar(lambda: zap("spider/view/status", scanId=sid)["status"], 600, "spider",
            lambda: zap("spider/action/pause", scanId=sid), lambda: zap("spider/action/resume", scanId=sid), vigiar)
    for s in sementes:  # o spider zera o estado de atividade; semente de novo garante o nó na árvore
        zap("core/action/accessUrl", url=BASE + s, followRedirects="true")

    ataque_ativo(papel, ctx, vigiar)
    zap("pscan/action/enableAllScanners")
    esperar(lambda: 100 if int(zap("pscan/view/recordsToScan")["recordsToScan"]) == 0 else 0, 300, "pscan")

    urls = [u for u in zap("core/view/urls", baseurl=ORIG)["urls"] if u.startswith(ORIG)]
    fora = [u for u in zap("core/view/urls")["urls"] if not u.startswith(ORIG)]
    if fora:
        raise RuntimeError(f"ZAP tocou {len(fora)} URL(s) fora da allowlist")
    alem_login = sorted({urllib.parse.urlsplit(u).path for u in urls} - {"/", "/login"})
    vistas = {urllib.parse.urlsplit(u).path for u in urls}
    internas = [s for s in autenticadas if s not in PUBLICAS and urllib.parse.urlsplit(BASE + s).path in vistas]
    linha = f"{papel}: páginas internas visitadas depois do login: {len(internas)}"
    rel["resumo"].append(linha)
    print(linha, flush=True)
    rel["resumo"].append(f"{papel}: sementes autenticadas 2xx {len(autenticadas)}/{len(sementes)} "
                         f"(status: {', '.join(f'{s}={c}' for s, c in medidas.items())})")
    rel["resumo"].append(f"{papel}: URLs vistas pelo ZAP além de /login: {len(alem_login)}: {', '.join(alem_login[:40])}")
    if not internas:
        raise RuntimeError(f"páginas internas visitadas depois do login: 0 (papel {papel})")
    vigia(papel, ref, atual)

    n429 = len(zap("search/view/messagesByResponseRegex", regex=r"(?m)^HTTP/[0-9.]+ 429", baseurl=ORIG, start="0", count="500")["messagesByResponseRegex"])
    total = int(zap("core/view/numberOfMessages")["numberOfMessages"])
    rel["resumo"].append(f"{papel}: respostas 429 do alvo: {n429} vistas pelo ZAP de {total} mensagens; {N429['driver']} nas chamadas do driver (acumulado), {N429['vencido']} com retry vencido")
    if n429:
        rel.setdefault("avisos", []).append(f"{papel}: ZAP recebeu {n429} resposta(s) 429 do alvo (cobertura pode ter faltado nesses pedidos)")
    if n429 * 10 > max(total, 1):
        raise RuntimeError(f"ZAP recebeu {n429} resposta(s) 429 em {total}: cobertura do papel {papel} degradada pelo limite de taxa do alvo")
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
    sessoes = entrada.le()
    if not sessoes:
        raise RuntimeError("nenhuma sessão: a rodada não entrou")
    if entrada.cobertura(cfg, sessoes):
        rel["resumo"].append(entrada.cobertura(cfg, sessoes))
        print(entrada.cobertura(cfg, sessoes), flush=True)
    for papel in sessoes:
        por_papel(papel)
    rel["rodou"] = True
except Exception as e:  # o motivo vai para o veredito; sem segredo (token nunca entra em mensagem)
    rel["motivo"] = f"{type(e).__name__}: {str(e)[:150]}"
    print("ERRO:", rel["motivo"])
finally:
    json.dump(rel, open(sys.argv[2], "w", encoding="utf-8"))

#!/usr/bin/env python3
"""Entrada da varredura pelo CMIaM (login de gente, redirecionamento e volta) e a sessão da rodada.

Uso:
    esteira_homolog_entrada.py entrar  CONFIG.json   # UM login por papel; grava a sessão (0600)
    esteira_homolog_entrada.py renovar CONFIG.json   # renova no CMCRM antes de um passo longo
    esteira_homolog_entrada.py visitar CONFIG.json   # só GET das sementes; conta páginas internas
Env: ZAP_BASE_URL (origem canônica do CMCRM + /api), ESTEIRA_SESSAO (arquivo da sessão), as
credenciais que o CONFIG nomeia e, se o runner não resolve o nome, ESTEIRA_ALVO_IP e ESTEIRA_CMIAM_IP.

Só `entrar` fala com o CMIaM, e a senha só vai para `login.cmiam_origem`. Depois disso a sessão é
renovada apenas no CMCRM. Ninguém chama logout. Nada de senha, token ou URL do alvo no log.
"""
import http.cookiejar
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ADMIN_FORA = "páginas de administração não cobertas (sem conta de administrador)"
RENOVA_S = 480  # o access token do CMCRM vale 15 min; renova antes de 8
PUBLICAS = {"/health", "/ready"}
PEDIDOS_CMIAM = 0


class Falha(RuntimeError):
    pass


class _SemSeguir(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def origem(url):
    p = urllib.parse.urlsplit(url)
    return f"{p.scheme}://{p.netloc}"


def base():
    b = os.environ.get("ZAP_BASE_URL", "").strip().rstrip("/")
    if urllib.parse.urlsplit(b).scheme not in ("http", "https"):
        raise Falha("ZAP_BASE_URL ausente ou inválida")
    return b


def carrega(config):
    with open(config, encoding="utf-8") as f:
        return json.load(f)


def papeis_ativos(cfg):
    """Papéis com credencial. Papel `opcional` sem credencial fica de fora; obrigatório sem ela é erro."""
    ativos = {}
    for papel, p in cfg["papeis"].items():
        usuario, senha = os.environ.get(p["user_env"]), os.environ.get(p["pass_env"])
        if usuario and senha:
            ativos[papel] = (usuario, senha)
        elif not p.get("opcional") or usuario or senha:
            raise Falha(f"credencial do papel {papel} ausente ou incompleta")
    return ativos


def _pede(abridor, url, corpo=None, cabecalhos=None):
    h = {"Accept": "application/json", **(cabecalhos or {})}
    if corpo is not None:
        h["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=None if corpo is None else json.dumps(corpo).encode(), headers=h)
    try:
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- origem conferida antes de cada pedido (ZAP_BASE_URL ou login.cmiam_origem)
        with abridor.open(r, timeout=30) as resp:
            return resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def _json(dados):
    try:
        v = json.loads(dados or b"{}")
    except ValueError:
        return {}
    return v if isinstance(v, dict) else {}


def entrar(cfg, papel, usuario, senha):
    """start no CMCRM -> authorize e POST /login no CMIaM -> volta com code -> callback no CMCRM."""
    global PEDIDOS_CMIAM
    b, alvo = base(), origem(base())
    iam = cfg["login"]["cmiam_origem"].rstrip("/")
    abridor = urllib.request.build_opener(
        _SemSeguir(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def falha(onde, st):
        raise Falha(f"entrada pelo CMIaM do papel {papel} falhou em {onde} (HTTP {st})")

    st, _, dados = _pede(abridor, f"{b}/auth/cmiam/start")
    url = _json(dados).get("url")
    if st != 200 or not url:
        falha("start", st)
    if origem(url) != iam:
        raise Falha("o CMCRM mandou a entrada para um endereço diferente de login.cmiam_origem")
    volta = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query)).get("redirect_uri", "")
    if origem(volta) != alvo:
        raise Falha("a volta do CMIaM não é para a origem de ZAP_BASE_URL (use a origem canônica do CMCRM)")

    def segue(u):
        """Segue redirecionamentos só dentro do CMIaM; para na primeira página ou na volta ao CMCRM."""
        global PEDIDOS_CMIAM
        for _ in range(8):
            if origem(u) != iam:
                return u, 0
            PEDIDOS_CMIAM += 1
            st, cab, _corpo = _pede(abridor, u)
            if st not in (301, 302, 303, 307) or not cab.get("Location"):
                return u, st
            u = urllib.parse.urljoin(u, cab["Location"])
        return u, 0

    tela, st = segue(url)
    pedido = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(tela).query)).get("request")
    if origem(tela) != iam or st != 200 or not pedido:
        falha("authorize", st)
    PEDIDOS_CMIAM += 1
    st, _, dados = _pede(abridor, f"{iam}/login", {"login": usuario, "password": senha, "auth_request": pedido},
                         {"Origin": iam})
    r = _json(dados)
    if st != 200 or r.get("step") or r.get("must_change") or not r.get("redirect"):
        falha("login no CMIaM (senha recusada, 2º fator ou troca de senha)", st)
    fim, st = segue(urllib.parse.urljoin(iam, r["redirect"]))
    params = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(fim).query))
    if origem(fim) != alvo or not params.get("code"):
        falha("volta ao CMCRM", st)
    st, _, dados = _pede(abridor, f"{b}/auth/cmiam/callback", params)
    s = _json(dados)
    if st != 200 or not s.get("accessToken") or not s.get("refreshToken") or s.get("mustChangePassword"):
        falha("callback", st)
    return {"access": s["accessToken"], "refresh": s["refreshToken"], "em": time.time()}


def _arquivo():
    return os.environ.get("ESTEIRA_SESSAO") or ".sessao.json"


def grava(sessoes):
    fd = os.open(_arquivo() + ".novo", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(sessoes, f)
    os.replace(_arquivo() + ".novo", _arquivo())


def le():
    try:
        with open(_arquivo(), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        raise Falha("sem sessão da rodada (o passo de entrada não terminou)") from e


def token(papel, forcar=False):
    """Access token do papel; renova no CMCRM quando velho. O refresh é rotativo: grava o novo."""
    sessoes = le()
    s = sessoes.get(papel)
    if not s:
        raise Falha(f"sem sessão do papel {papel}")
    if forcar or time.time() - s["em"] >= RENOVA_S:
        st, _, dados = _pede(urllib.request.build_opener(_SemSeguir()), f"{base()}/auth/refresh",
                             {"refreshToken": s["refresh"]})
        r = _json(dados)
        if st != 200 or not r.get("accessToken") or not r.get("refreshToken"):
            raise Falha(f"a sessão do papel {papel} caiu (renovação respondeu HTTP {st})")
        sessoes[papel] = {"access": r["accessToken"], "refresh": r["refreshToken"], "em": time.time()}
        grava(sessoes)
    return sessoes[papel]["access"]


def cobertura(cfg, sessoes):
    return ADMIN_FORA if "admin" in cfg["papeis"] and "admin" not in sessoes else ""


def pega(url, access):
    st, _, _corpo = _pede(urllib.request.build_opener(_SemSeguir()), url, cabecalhos={"Authorization": f"Bearer {access}"})
    return st


def _cli_entrar(cfg):
    import esteira_homolog

    ativos = papeis_ativos(cfg)
    if not ativos:
        raise Falha("nenhum papel com credencial: não há como entrar")
    esteira_homolog.mapeia_lan(base())
    esteira_homolog.mapeia_lan(cfg["login"]["cmiam_origem"], "ESTEIRA_CMIAM_IP")
    sessoes = {}
    for papel, (usuario, senha) in ativos.items():
        sessoes[papel] = entrar(cfg, papel, usuario, senha)
        print(f"entrada pelo CMIaM: papel {papel} entrou", flush=True)
    grava(sessoes)
    print(f"pedidos ao CMIaM na entrada: {PEDIDOS_CMIAM}")
    if cobertura(cfg, sessoes):
        print(cobertura(cfg, sessoes))


def _cli_visitar(cfg):
    """Só GET, sem ZAP: prova a entrada, conta páginas internas e que nada mais vai ao CMIaM."""
    antes = PEDIDOS_CMIAM
    ruim = False
    for papel in le():
        status = {s: pega(base() + s, token(papel)) for s in cfg["zap"]["sementes"]}
        internas = [s for s, c in status.items() if 200 <= c < 300 and s not in PUBLICAS]
        caiu = [s for s, c in status.items() if c == 401]
        print(f"{papel}: páginas internas visitadas depois do login: {len(internas)} de {len(status)} sementes "
              f"(status: {', '.join(f'{s}={c}' for s, c in status.items())})")
        ruim = ruim or not internas or bool(caiu)
    print(f"pedidos ao CMIaM depois da entrada: {PEDIDOS_CMIAM - antes}")
    if ruim:
        raise Falha("sem página interna visitada ou sessão caída")


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if len(sys.argv) != 3 or sys.argv[1] not in ("entrar", "renovar", "visitar"):
        sys.exit("uso: esteira_homolog_entrada.py entrar|renovar|visitar CONFIG.json")
    try:
        c = carrega(sys.argv[2])
        if sys.argv[1] == "entrar":
            _cli_entrar(c)
            if os.environ.get("ESTEIRA_VISITAR") == "1":  # mesma execução: o contador prova o "depois"
                _cli_visitar(c)
        elif sys.argv[1] == "renovar":
            for p in le():
                token(p, forcar=True)
            print("sessão renovada no CMCRM")
        else:
            _cli_visitar(c)
    except (Falha, OSError) as e:
        print(f"FALHA DE VERIFICAÇÃO: {e if isinstance(e, Falha) else type(e).__name__}")
        sys.exit(1)

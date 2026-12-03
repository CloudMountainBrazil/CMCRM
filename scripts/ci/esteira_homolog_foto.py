#!/usr/bin/env python3
"""Foto das tabelas de CONFIGURACAO da demo, antes e depois de um homolog-zap / homolog-k6 (ZCF1, 03/12/2026).

Uso: esteira_homolog_foto.py antes|depois CONFIG.json FOTO.json
Env: ZAP_BASE_URL (unico alvo) e as credenciais do papel `admin` que o CONFIG nomeia (o MESMO usuario do ZAP/k6).

Le so por GET, pela API de leitura (nunca escreve). Rotas em CONFIG.foto.rotas:
  {"nome": ..., "path": "/api/x", "campos": [...]?, "por": {"path": "/api/lista", "campo": "id"}?}
  - `campos`: lista branca por item (credenciais de IA: so provider e enabled, nunca a chave).
  - `por`: expande `{id}` em `path` para cada item de `por.path` (tarefas de IA por instalacao).
Sem `campos`, todo o corpo entra, menos chaves de segredo (senha/token/chave/hash) e de tempo (*_at, last*, updated*).
`antes` grava FOTO.json; `depois` tira nova foto e a compara: qualquer diferenca = FALHA (exit 1). O interruptor da IA
e desligado na janela e religado antes da foto `depois`, entao a igualdade tambem prova que ele voltou ao original.
Imprime so nome da rota, HTTP, contagem e nomes de chave que divergem: nunca valor, token, senha nem URL do alvo.
"""
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def falha(msg):
    print(f"FALHA DE VERIFICAÇÃO: {msg}")
    sys.exit(1)


if len(sys.argv) != 4 or sys.argv[1] not in ("antes", "depois"):
    falha("uso: esteira_homolog_foto.py antes|depois CONFIG.json FOTO.json")
ACAO, CONFIG, FOTO = sys.argv[1:4]
cfg = json.load(open(CONFIG, encoding="utf-8"))
rotas = (cfg.get("foto") or {}).get("rotas") or []
if not rotas:
    falha("CONFIG sem foto.rotas")
BASE = os.environ.get("ZAP_BASE_URL", "").rstrip("/")
if urllib.parse.urlsplit(BASE).scheme not in ("http", "https"):
    falha("ZAP_BASE_URL ausente ou inválida (secret do repositório)")
LOGIN = {"caminho": "/api/auth/login", "campo_usuario": "email", "campo_senha": "password", "campo_token": "token", **cfg.get("login", {})}

SEGREDO = re.compile(r"(api_?key|secret|password|senha|hash|access_?token|refresh_?token|^token$|credential_?value)", re.I)
TEMPO = re.compile(r"(_at|At|_date|Date)$|^(last|ultim|updated|created)", re.I)


def http(metodo, caminho, corpo=None, token=None, tentativas=6):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    st = 0
    for n in range(1, tentativas + 1):
        r = urllib.request.Request(BASE + caminho, data=json.dumps(corpo).encode() if corpo is not None else None, method=metodo, headers=h)
        try:
            # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- BASE vem de ZAP_BASE_URL (secret, esquema http/https exigido no inicio); caminho vem do homolog.json versionado; so GET e o login.
            with urllib.request.urlopen(r, timeout=30) as resp:
                return resp.status, json.loads(resp.read() or b"null")
        except urllib.error.HTTPError as e:
            st = e.code
            if st not in (429, 502, 503, 504):
                return st, None
            v = (e.headers.get("Retry-After") or "").strip()
            w = min(int(v), 960) + 1 if v.isdigit() else 10 * 2 ** (n - 1)
        except (urllib.error.URLError, OSError, ValueError):
            st, w = 0, 10 * 2 ** (n - 1)
        if n == tentativas:
            break
        print(f"{metodo} {caminho.split('?')[0]}: HTTP {st}; tentativa {n}/{tentativas}; aguardo {w}s", flush=True)
        time.sleep(w)
    return st, None


def limpa(o):
    if isinstance(o, dict):
        return {k: limpa(v) for k, v in sorted(o.items()) if not SEGREDO.search(k) and not TEMPO.search(k)}
    if isinstance(o, list):
        return sorted((limpa(v) for v in o), key=lambda v: json.dumps(v, sort_keys=True, ensure_ascii=False))
    return o


def itens(corpo):
    """Lista de itens do corpo: a propria lista, ou a unica lista dentro de um objeto; senao o objeto como item unico."""
    if isinstance(corpo, list):
        return corpo
    if isinstance(corpo, dict):
        listas = [v for v in corpo.values() if isinstance(v, list)]
        if len(listas) == 1:
            return listas[0]
        return [corpo]
    return [] if corpo is None else [corpo]


def recorte(lista, campos):
    if not campos:
        return lista
    return [{c: i[c] for c in campos if c in i} if isinstance(i, dict) else i for i in lista]


def entrar():
    p = cfg["papeis"]["admin"]
    usuario, senha = os.environ.get(p["user_env"]), os.environ.get(p["pass_env"])
    if not usuario or not senha:
        falha("credencial do papel admin ausente")
    st, corpo = http("POST", LOGIN["caminho"], {LOGIN["campo_usuario"]: usuario, LOGIN["campo_senha"]: senha})
    token = (corpo or {}).get(LOGIN["campo_token"]) if st == 200 else None
    if not token:
        falha(f"login do admin falhou (HTTP {st})")
    return token


def ler(token, nome, path, campos):
    st, corpo = http("GET", path, token=token)
    if st == 0 or st >= 500 or st == 429:
        falha(f"foto da rota {nome} sem resposta utilizável (HTTP {st}); a configuração não pôde ser provada")
    return {"http": st, "itens": limpa(recorte(itens(corpo), campos)) if 200 <= st < 300 else None}


def tirar():
    token = entrar()
    foto = {}
    for r in rotas:
        nome, path, campos = r["nome"], r["path"], r.get("campos")
        if "por" in r:
            st, corpo = http("GET", r["por"]["path"], token=token)
            if not 200 <= st < 300:
                falha(f"lista-base da rota {nome} respondeu HTTP {st}")
            ids = sorted(str(i[r["por"]["campo"]]) for i in itens(corpo) if isinstance(i, dict) and r["por"]["campo"] in i)
            for i in ids:
                foto[f"{nome}[{i}]"] = ler(token, nome, path.replace("{id}", urllib.parse.quote(i, safe="")), campos)
            foto[f"{nome}#ids"] = {"http": st, "itens": ids}
        else:
            foto[nome] = ler(token, nome, path, campos)
    return foto


def resumo(foto, rotulo):
    print(f"foto {rotulo}: {len(foto)} consulta(s) de configuração")
    for k, v in foto.items():
        n = len(v["itens"]) if isinstance(v["itens"], list) else 0
        h = hashlib.sha256(json.dumps(v["itens"], sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:10]
        print(f"  {k}: HTTP {v['http']}, {n} item(ns), sha256:{h}")


def chaves_div(a, b, pref=""):
    """Nomes de chave (nunca valores) que divergem entre dois valores normalizados."""
    if isinstance(a, dict) and isinstance(b, dict):
        out = []
        for k in sorted(set(a) | set(b)):
            out += chaves_div(a.get(k), b.get(k), f"{pref}.{k}" if pref else k) if k in a and k in b else [f"{pref}.{k}" if pref else k]
        return out
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        out = []
        for x, y in zip(a, b):
            out += chaves_div(x, y, pref)
        return out
    return [pref or "(valor)"] if a != b else []


foto = tirar()
resumo(foto, ACAO)
if ACAO == "antes":
    json.dump(foto, open(FOTO, "w", encoding="utf-8"), sort_keys=True)
    sys.exit(0)
if not os.path.exists(FOTO):
    falha("sem foto 'antes' (o passo anterior não gravou); a configuração não pôde ser comparada")
antes = json.load(open(FOTO, encoding="utf-8"))
diffs = []
for k in sorted(set(antes) | set(foto)):
    a, b = antes.get(k), foto.get(k)
    if a == b:
        continue
    if a is None or b is None:
        diffs.append(f"{k}: consulta {'sumiu' if b is None else 'apareceu'} (item criado/removido)")
        continue
    na = len(a["itens"]) if isinstance(a["itens"], list) else 0
    nb = len(b["itens"]) if isinstance(b["itens"], list) else 0
    ch = sorted(set(chaves_div(a["itens"], b["itens"])))[:10]
    diffs.append(f"{k}: HTTP {a['http']}->{b['http']}, itens {na}->{nb}, chaves divergentes: {', '.join(ch) or '(ordem/estrutura)'}")
if diffs:
    print("configuração MUDOU entre antes e depois:")
    for d in diffs:
        print("  " + d)
    falha(f"{len(diffs)} consulta(s) de configuração diferem da foto anterior (inclui o interruptor da IA, que deveria ter voltado ao original)")
print(f"configuração igual antes e depois ({len(foto)} consulta(s), mesmo usuário admin, só leitura)")

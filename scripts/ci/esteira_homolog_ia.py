#!/usr/bin/env python3
"""Liga/desliga a IA da DEMO na janela do ZAP e do k6 (decisão do dono, 30/11/2026: "desligar para todos
na janela", com volta automática). E-mail da demo já é inerte nos dois produtos (sem conexão no CMCRM,
Sentinel em `none` no CMSaaS): não há o que desligar.

Uso: esteira_homolog_ia.py desligar|religar CONFIG.json ESTADO.json
Env: ZAP_BASE_URL (único alvo) e as credenciais do papel `admin` que o CONFIG nomeia. Nada disso é impresso.

CONFIG.ia.tipo:
  cmcrm-org          PATCH {base}/ai/org-settings {"aiEnabled": bool} (org_admin); a base já leva /api.
  cmsaas-provedores  PUT {base}/api/ai-settings/credentials/:provedor {"enabled": bool}, com step-up por
                     senha (POST /api/auth/verify-password, context ai_credential:<provedor>, bilhete de
                     uso único no cabeçalho X-Confirm-Token).

`desligar` grava ESTADO.json (o que estava ligado) ANTES de mudar qualquer coisa, para o `religar`
(passo final, if: always()) restaurar mesmo que o desligamento tenha parado no meio. Sem ESTADO.json
(o desligar nem chegou a ler) não há o que religar: sai 0. Falha em religar sai 1, alto: a demo ficou sem IA.
Imprime o estado antes e depois (booleanos), nunca token, senha nem a URL do alvo.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


def falha(msg):
    print(f"FALHA DE VERIFICAÇÃO: {msg}")
    sys.exit(1)


if len(sys.argv) != 4 or sys.argv[1] not in ("desligar", "religar"):
    falha("uso: esteira_homolog_ia.py desligar|religar CONFIG.json ESTADO.json")
ACAO, CONFIG, ESTADO = sys.argv[1:4]
cfg = json.load(open(CONFIG, encoding="utf-8"))
ia = cfg.get("ia") or {}
BASE = os.environ.get("ZAP_BASE_URL", "").rstrip("/")
if urllib.parse.urlsplit(BASE).scheme not in ("http", "https"):
    falha("ZAP_BASE_URL ausente ou inválida (secret do repositório)")
LOGIN = {"caminho": "/api/auth/login", "campo_usuario": "email", "campo_senha": "password", "campo_token": "token", **cfg.get("login", {})}
PREFIXO = ia.get("prefixo", "")


def http(metodo, caminho, corpo=None, token=None, extra=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    h.update(extra or {})
    r = urllib.request.Request(BASE + caminho, data=json.dumps(corpo).encode() if corpo is not None else None, method=metodo, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, None


def entrar():
    p = cfg["papeis"]["admin"]
    usuario, senha = os.environ.get(p["user_env"]), os.environ.get(p["pass_env"])
    if not usuario or not senha:
        falha("credencial do papel admin ausente")
    st, corpo = http("POST", LOGIN["caminho"], {LOGIN["campo_usuario"]: usuario, LOGIN["campo_senha"]: senha})
    token = (corpo or {}).get(LOGIN["campo_token"]) if st == 200 else None
    if not token:
        falha(f"login do admin falhou (HTTP {st})")
    return token, senha


def exige(st, o_que):
    if not 200 <= st < 300:
        falha(f"{o_que} respondeu HTTP {st}")


# --- CMCRM: um interruptor por organização -----------------------------------------------------------
def cmcrm_ler(token):
    st, corpo = http("GET", "/ai/org-settings", token=token)
    exige(st, "leitura de ai/org-settings")
    if not isinstance((corpo or {}).get("aiEnabled"), bool):
        falha("ai/org-settings sem aiEnabled booleano")
    return {"org": corpo["aiEnabled"]}


def cmcrm_mudar(token, _senha, chave, ligado):
    st, _ = http("PATCH", "/ai/org-settings", {"aiEnabled": ligado}, token=token)
    exige(st, "PATCH ai/org-settings")


# --- CMSaaS: um interruptor por provedor, com step-up ------------------------------------------------
def cmsaas_ler(token):
    st, corpo = http("GET", PREFIXO + "/ai-settings/credentials", token=token)
    exige(st, "leitura de ai-settings/credentials")
    if not isinstance(corpo, list):
        falha("ai-settings/credentials em formato inesperado")
    return {i["provider"]: bool(i["enabled"]) for i in corpo if i.get("configured")}


def cmsaas_mudar(token, senha, provedor, ligado):
    st, corpo = http("POST", PREFIXO + "/auth/verify-password", {"password": senha, "context": f"ai_credential:{provedor}"}, token=token)
    exige(st, f"step-up de {provedor}")
    bilhete = (corpo or {}).get("confirm_token")
    if not bilhete:
        falha(f"step-up de {provedor} sem bilhete")
    st, _ = http("PUT", f"{PREFIXO}/ai-settings/credentials/{urllib.parse.quote(provedor)}", {"enabled": ligado},
                 token=token, extra={"X-Confirm-Token": bilhete})
    exige(st, f"PUT de {provedor}")


TIPOS = {"cmcrm-org": (cmcrm_ler, cmcrm_mudar), "cmsaas-provedores": (cmsaas_ler, cmsaas_mudar)}
if ia.get("tipo") not in TIPOS:
    falha("config ia.tipo ausente ou desconhecido")
ler, mudar = TIPOS[ia["tipo"]]


def mostra(rotulo, estado):
    print(f"IA da demo, {rotulo}: " + ", ".join(f"{k}={'ligada' if v else 'desligada'}" for k, v in sorted(estado.items())))


def aplicar(token, senha, alvo, ligado):
    """Muda cada chave que está em `alvo` (as que estavam ligadas antes) e confere o resultado."""
    for chave in sorted(alvo):
        mudar(token, senha, chave, ligado)
    depois = ler(token)
    mostra("depois", depois)
    erradas = [k for k in alvo if depois.get(k) is not ligado]
    if erradas:
        falha(f"{len(erradas)} interruptor(es) não ficaram {'ligados' if ligado else 'desligados'}: {', '.join(erradas)}")


if ACAO == "desligar":
    token, senha = entrar()
    antes = ler(token)
    mostra("antes", antes)
    json.dump({"antes": antes}, open(ESTADO, "w", encoding="utf-8"))  # primeiro o registro, depois a mudança
    aplicar(token, senha, [k for k, v in antes.items() if v], False)
else:
    if not os.path.exists(ESTADO):
        print("IA da demo: sem estado gravado (o desligamento não chegou a ler); nada a religar")
        sys.exit(0)
    antes = json.load(open(ESTADO, encoding="utf-8"))["antes"]
    token, senha = entrar()
    mostra("antes de religar", ler(token))
    aplicar(token, senha, [k for k, v in antes.items() if v], True)
    mostra("estado original", antes)

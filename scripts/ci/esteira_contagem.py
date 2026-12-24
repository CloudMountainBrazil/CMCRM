#!/usr/bin/env python3
"""Reprova o scanner que leu menos do que o lockfile declara ("não olhei" não é "não achei").

Uso: esteira_contagem.py vuln|licencas RELATORIO.json
O relatório do trivy para `vuln` precisa de --list-all-pkgs.
Mínimo lido por lockfile: vuln 90%; licencas 50% (binário opcional de outra plataforma não é instalado).
"""
import json
import os
import re
import sys

MINIMO = {"vuln": 0.9, "licencas": 0.5}
NOMES = ("package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock")


def declarados(caminho, modo):
    """Pacotes que o lockfile declara. Em pnpm, soma todos os documentos YAML do arquivo."""
    itens = set()
    if caminho.endswith(".json"):
        with open(caminho, encoding="utf-8") as f:
            for chave, p in json.load(f).get("packages", {}).items():
                if "node_modules/" in chave and not p.get("link"):
                    nome = p.get("name") or chave.split("node_modules/")[-1]
                    itens.add(nome if modo == "licencas" else (nome, p.get("version")))
        return len(itens)
    if caminho.endswith("pnpm-lock.yaml"):
        dentro = False
        with open(caminho, encoding="utf-8") as f:
            for linha in f:
                if re.match(r"^\S", linha):
                    dentro = linha.startswith("packages:")
                    continue
                m = dentro and re.match(r"^  (?! )'?(.+?)'?:(\s*\{\})?\s*$", linha)
                if m:
                    chave = m.group(1)
                    itens.add(chave.rsplit("@", 1)[0] if modo == "licencas" else chave)
        return len(itens)
    print(f"FALHA DE VERIFICAÇÃO: {caminho}: formato sem contagem")
    sys.exit(1)


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in MINIMO:
        print("FALHA DE VERIFICAÇÃO: uso: esteira_contagem.py vuln|licencas RELATORIO.json")
        return 1
    modo = sys.argv[1]
    with open(sys.argv[2], encoding="utf-8") as f:
        resultados = json.load(f).get("Results") or []
    locks, manifestos = [], 0
    for raiz, pastas, arquivos in os.walk("."):
        pastas[:] = [p for p in pastas if p not in ("node_modules", ".git")]
        manifestos += "package.json" in arquivos
        locks += [os.path.relpath(os.path.join(raiz, a)) for a in arquivos if a in NOMES]
    if not locks:
        if manifestos:
            print(f"FALHA DE VERIFICAÇÃO: {manifestos} package.json e nenhum lockfile: nada foi lido")
            return 1
        print("contagem: repositório sem package.json nem lockfile; nada a ler")
        return 0
    ruim = 0
    for lock in sorted(locks):
        lidos = set()
        for r in resultados:
            if r.get("Target") != lock:
                continue
            if modo == "vuln":
                lidos |= {(p.get("Name"), p.get("Version")) for p in r.get("Packages") or []}
            else:
                lidos |= {l.get("PkgName") for l in r.get("Licenses") or [] if l.get("PkgName")}
        total = declarados(lock, modo)
        print(f"contagem {modo}: {lock}: lidos {len(lidos)} de {total} declarados")
        if total and len(lidos) < total * MINIMO[modo]:
            print(f"FALHA DE VERIFICAÇÃO: {lock}: o scanner leu {len(lidos)} de {total} pacotes "
                  f"(mínimo {int(MINIMO[modo] * 100)}%). Verde aqui seria falso.")
            ruim = 1
    return ruim


if __name__ == "__main__":
    sys.exit(main())

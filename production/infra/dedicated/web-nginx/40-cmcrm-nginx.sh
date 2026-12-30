#!/bin/sh
# Gera a configuração do nginx da imagem `web` a partir do ambiente, na subida do contêiner
# (o entrypoint da imagem nginx roda tudo o que está em /docker-entrypoint.d). Substitui o
# `vite preview`: mesmos cabeçalhos, checagem de Host, fallback da SPA e proxy de /api.
#
# Lê (os mesmos nomes de antes, os composes não mudam):
#   VITE_API_BASE_URL        só entra no `connect-src` da CSP quando é URL absoluta
#   VITE_HOSTS_ALTERNATIVOS  hosts aceitos além de localhost e IP; lista por vírgula, ".dominio" = curinga
#   VITE_DEV_API_TARGET      para onde o /api é repassado (na instalação, o `proxy` já atende /api antes)
set -eu

SAIDA=${NGINX_SAIDA:-/etc/nginx/conf.d/default.conf}
API_BASE=${VITE_API_BASE_URL:-}
ALVO=${VITE_DEV_API_TARGET:-http://127.0.0.1:3000}
ALVO=${ALVO%/}

# O que vai para dentro da configuração passa por uma lista de caracteres permitidos.
if ! printf '%s' "$ALVO" | grep -Eq '^https?://[A-Za-z0-9._:-]+$|^https?://\[[0-9A-Fa-f:.]+\](:[0-9]+)?$'; then
  echo "cmcrm-web: VITE_DEV_API_TARGET inválido (esperado http[s]://host[:porta])" >&2
  exit 1
fi

HOSTS=""
for h in $(printf '%s' "${VITE_HOSTS_ALTERNATIVOS:-}" | tr ',' ' ' | tr 'A-Z' 'a-z'); do
  if printf '%s' "$h" | grep -Eq '^\.?[a-z0-9_-]+(\.[a-z0-9_-]+)*$'; then
    HOSTS="$HOSTS $h"
  else
    echo "cmcrm-web: host ignorado em VITE_HOSTS_ALTERNATIVOS (caractere inválido)" >&2
  fi
done
HOSTS=$(printf '%s\n' $HOSTS | awk 'NF && !v[$0]++' | tr '\n' ' ')

# connect-src: 'self' + a origem absoluta da API + a mesma origem com cada host alternativo
# (o front troca o hostname pelo da rota atual, ver apps/web/src/api/base-url.ts).
CONNECT="'self'"
ORIGEM=$(printf '%s' "$API_BASE" | sed -nE 's#^([Hh][Tt][Tt][Pp][Ss]?)://([^/?\#@]*@)?(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(:[0-9]+)?([/?\#].*)?$#\1://\3\4#p' | tr 'A-Z' 'a-z')
if [ -n "$ORIGEM" ]; then
  case "$ORIGEM" in
    http://*:80) ORIGEM=${ORIGEM%:80} ;;
    https://*:443) ORIGEM=${ORIGEM%:443} ;;
  esac
  ESQUEMA=${ORIGEM%%://*}
  RESTO=${ORIGEM#*://}
  case "$RESTO" in
    *\]) PORTA="" ;;
    *:*) PORTA=":${RESTO##*:}" ;;
    *) PORTA="" ;;
  esac
  CONNECT="$CONNECT $ORIGEM"
  for h in $HOSTS; do
    o="$ESQUEMA://$h$PORTA"
    case " $CONNECT " in
      *" $o "*) ;;
      *) CONNECT="$CONNECT $o" ;;
    esac
  done
fi

CSP="default-src 'self'; connect-src $CONNECT; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"

# Com alvo por nome, o proxy_pass em variável precisa de um resolver (o do próprio contêiner);
# assim o nginx sobe mesmo sem a API e reencontra o contêiner recriado.
DNS=$(awk '$1=="nameserver"{print ($2 ~ /:/) ? "["$2"]" : $2; exit}' /etc/resolv.conf)

# Repasse de /api, o mesmo nos dois blocos (expandido dentro do heredoc abaixo).
REPASSE=$(cat <<REPASSE
        resolver $DNS valid=10s;
        set \$cmcrm_api "$ALVO";
        proxy_pass \$cmcrm_api;
        proxy_http_version 1.1;
        proxy_set_header Host \$http_host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$cmcrm_xfproto;
        proxy_set_header X-Forwarded-Host \$cmcrm_xfhost;
        proxy_set_header X-Forwarded-Port \$cmcrm_xfport;
        proxy_set_header Connection "close";
        proxy_ssl_server_name on;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        client_max_body_size 0;
        gzip off;
        # Sem os cabeçalhos da SPA: quem manda nas respostas da API é a API.
        add_header Vary "Origin";
REPASSE
)

cat > "$SAIDA" <<NGINX
server_names_hash_bucket_size 128;

# Referrer-Policy por CAMINHO: o retorno do login único traz code e state na query.
map \$request_uri \$cmcrm_referrer {
    default strict-origin-when-cross-origin;
    "~^/auth/cmiam/retorno(\?|\$)" no-referrer;
}
# Fallback da SPA só para quem aceita HTML (ou qualquer coisa).
map \$http_accept \$cmcrm_spa {
    default 0;
    "" 1;
    "~text/html" 1;
    "~\*/\*" 1;
}
map \$http_x_forwarded_proto \$cmcrm_xfproto {
    default "\$http_x_forwarded_proto,\$scheme";
    "" \$scheme;
}
map \$http_x_forwarded_host \$cmcrm_xfhost {
    default \$http_x_forwarded_host;
    "" \$http_host;
}
map \$http_host \$cmcrm_porta {
    default 80;
    "~:(?<p>[0-9]+)\$" \$p;
}
map \$http_x_forwarded_port \$cmcrm_xfport {
    default "\$http_x_forwarded_port,\$cmcrm_porta";
    "" \$cmcrm_porta;
}

# Host fora da lista: 403 (proteção contra DNS rebinding).
server {
    listen 4173 default_server;
    server_tokens off;
    access_log off;
    default_type text/plain;
    return 403 "Blocked request. This host is not allowed. Add it to VITE_HOSTS_ALTERNATIVOS.\n";
}

server {
    listen 4173;
    server_name localhost *.localhost "~^[0-9]{1,3}(\.[0-9]{1,3}){3}\$" "~^\[[0-9a-fA-F:.]+\]\$" $HOSTS;
    server_tokens off;
    # O log de acesso gravaria a query (code e state do login); o preview também não registrava.
    access_log off;

    root /usr/share/nginx/html;
    absolute_redirect off;

    types {
        text/html html;
        text/css css;
        text/javascript js mjs;
        application/json json map;
        application/manifest+json webmanifest;
        image/svg+xml svg;
        image/png png;
        image/jpeg jpg jpeg;
        image/webp webp;
        image/x-icon ico;
        video/mp4 mp4;
        text/vtt vtt;
        font/woff woff;
        font/woff2 woff2;
        text/plain txt;
    }

    gzip on;
    gzip_comp_level 6;
    gzip_min_length 1024;
    gzip_types text/css text/javascript application/json application/manifest+json image/svg+xml text/plain;

    add_header Cache-Control "no-cache";
    add_header Vary "Origin";
    add_header Content-Security-Policy "$CSP";
    add_header X-Content-Type-Options "nosniff";
    add_header X-Frame-Options "DENY";
    add_header Referrer-Policy \$cmcrm_referrer;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
    add_header Cross-Origin-Opener-Policy "same-origin";
    add_header Cross-Origin-Resource-Policy "same-site";

    location = / {
        if (\$request_method = OPTIONS) { return 204; }
        if (\$request_method !~ ^(GET|HEAD)\$) { return 404; }
        try_files /index.html =404;
    }

    location / {
        if (\$request_method = OPTIONS) { return 204; }
        if (\$request_method !~ ^(GET|HEAD)\$) { return 404; }
        try_files \$uri @spa;
    }

    # Manual do produto: arquivo de verdade ou 404, nunca a página do aplicativo com 200.
    location = /manuais {
        return 301 /manuais/;
    }
    location = /manuais/ {
        if (\$request_method !~ ^(GET|HEAD)\$) { return 404; }
        try_files /manuais/manual-usuario.html =404;
    }
    location ^~ /manuais/ {
        if (\$request_method !~ ^(GET|HEAD)\$) { return 404; }
        try_files \$uri =404;
    }

    location @spa {
        if (\$cmcrm_spa = 0) { return 404; }
        rewrite ^ /index.html break;
    }

    # O error_log repete a linha crua do pedido. Só nas rotas com segredo na URL ele sobe para crit.
    location ~ ^/api/integrations/(webhooks/read-ai/|oauth/(google|microsoft)/callback) {
        error_log /dev/stderr crit;
$REPASSE
    }

    # R11-07: cliente antigo manda o texto em ?body=; num erro, o error_log repetiria a linha.
    location ~* ^/api/opportunity-messaging/ {
        error_log /dev/stderr crit;
$REPASSE
    }

    # Prefixo "/api", como a chave do proxy no vite.config.ts.
    location /api {
$REPASSE
    }
}
NGINX

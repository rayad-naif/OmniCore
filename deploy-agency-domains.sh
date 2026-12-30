#!/usr/bin/env bash
# =============================================================================
# OmniCore — HTTPS for agencies' own domains, on the OmniCore server itself
# =============================================================================
# When an agency proves it owns a domain (Agency → Domains → Verify), OmniCore
# marks it "issuing". A small timer then, for each such domain:
#   1. checks that the domain really reaches this server,
#   2. gets a free Let's Encrypt certificate,
#   3. adds an nginx site that serves the app (never the marketing site),
#   4. marks the domain active.
# Removed domains are taken out of nginx again. Certificates renew through
# certbot's own timer. Nothing runs between ticks, so it uses no memory.
#
# It writes only its own files and never edits the main OmniCore nginx site.
#
#   sudo ACME_EMAIL=ops@example.com ./deploy-agency-domains.sh install
#
# Commands:
#   install   set up the timer (safe to re-run), then restart the API once
#   sync      do the work now
#   status    domains and their state
# =============================================================================

set -euo pipefail

APP_DIR="${APP_DIR:-/srv/omnicore}"
API_PORT="${API_PORT:-8080}"
CONF=/etc/omnicore-agency-domains.conf
[[ -f "$CONF" ]] && source "$CONF"
ENV_FILE="${ENV_FILE:-$APP_DIR/artifacts/api-server/.env}"
ACME_EMAIL="${ACME_EMAIL:-}"
WEBROOT=/var/www/omnicore-acme
STATE=/var/lib/omnicore-agency-domains
SNIPPET=/etc/nginx/snippets/omnicore-agency-app.conf
# "zz-": loads after the main OmniCore site, so that one stays the default.
SITES=/etc/nginx/sites-enabled
RETRY_MINUTES=60
HOST_RE='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'

info()  { echo "[INFO]  $*"; }
error() { echo "[ERROR] $*" >&2; exit 1; }
need_root() { [[ $EUID -eq 0 ]] || error "Run as root (sudo)."; }

db_url() {
  # Read, not sourced: the file holds secrets and is not a script.
  local url
  url=$(grep -E '^(export )?DATABASE_URL=' "$ENV_FILE" | tail -1 | cut -d= -f2-)
  url="${url%\"}"; url="${url#\"}"; url="${url%\'}"; url="${url#\'}"
  [[ -n "$url" ]] || error "DATABASE_URL not found in $ENV_FILE"
  echo "$url"
}
sql() { psql "$(db_url)" -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }

set_state() { # host status error
  sql -v h="$1" -v s="$2" -v e="$3" <<'SQL'
UPDATE agency_domains SET status = :'s', last_error = NULLIF(:'e', '')
 WHERE hostname = :'h' AND status IN ('issuing', 'active');
SQL
}

write_snippet() {
  mkdir -p "$(dirname "$SNIPPET")"
  cat > "$SNIPPET" <<NGINX
# Managed by deploy-agency-domains.sh: the app without the marketing site.
gzip on;
gzip_types text/plain text/css application/javascript application/json image/svg+xml;
client_max_body_size 50M;

location ~ ^/(api|pay|book|community|s)(/|\$) {
    proxy_pass         http://127.0.0.1:${API_PORT};
    proxy_http_version 1.1;
    proxy_set_header   Upgrade \$http_upgrade;
    proxy_set_header   Connection "upgrade";
    proxy_set_header   Host \$host;
    proxy_set_header   X-Forwarded-Host "";
    proxy_set_header   X-Real-IP \$remote_addr;
    proxy_set_header   X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto \$scheme;
    proxy_read_timeout 3600s;
}
location ^~ /dashboard/assets/ {
    alias ${APP_DIR}/artifacts/dashboard/dist/public/assets/;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header X-Content-Type-Options nosniff always;
}
location /dashboard/ {
    alias ${APP_DIR}/artifacts/dashboard/dist/public/;
    add_header Cache-Control "no-cache";
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    try_files \$uri \$uri/ /dashboard/index.html;
}
location ^~ /hrms/assets/ {
    alias ${APP_DIR}/artifacts/hrms/dist/assets/;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header X-Content-Type-Options nosniff always;
}
location /hrms/ {
    alias ${APP_DIR}/artifacts/hrms/dist/;
    add_header Cache-Control "no-cache";
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    try_files \$uri \$uri/ /hrms/index.html;
}
location = /hrms { return 302 /hrms/; }
location / { return 302 /dashboard/; }
NGINX
}

write_site() { # host
  local host="${1:?}" v6="" v6s=""
  local cert="/etc/letsencrypt/live/$host" site="$SITES/zz-omnicore-agency-$host.conf"
  # Use IPv6 only where the server's own sites already do.
  if grep -RqsE '^[[:space:]]*listen \[::\]' "$SITES" /etc/nginx/conf.d --exclude='zz-omnicore-agency-*'; then
    v6="listen [::]:80;"; v6s="listen [::]:443 ssl http2;"
  fi
  # Built outside sites-enabled: nginx reads every file in there.
  {
    cat <<NGINX
# Managed by deploy-agency-domains.sh
server {
    listen 80;
    $v6
    server_name $host;
    location ^~ /.well-known/acme-challenge/ { root $WEBROOT; default_type text/plain; }
    location / { return 301 https://\$host\$request_uri; }
}
NGINX
    if [[ -f "$cert/fullchain.pem" ]]; then
      cat <<NGINX
server {
    listen 443 ssl http2;
    $v6s
    server_name $host;
    ssl_certificate     $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    include $SNIPPET;
}
NGINX
    fi
  } > "$STATE/new.conf"
  cmp -s "$STATE/new.conf" "$site" && return 0
  local had=""
  if [[ -f "$site" ]]; then cp "$site" "$STATE/previous.conf"; had=1; fi
  cp "$STATE/new.conf" "$site"
  if nginx -t 2> "$STATE/nginx.log"; then
    systemctl reload nginx
    return 0
  fi
  if [[ -n "$had" ]]; then cp "$STATE/previous.conf" "$site"
  else rm -f "/etc/nginx/sites-enabled/zz-omnicore-agency-${host:?}.conf"; fi
  info "nginx refused the site for $host:"; cat "$STATE/nginx.log" >&2
  return 1
}

reaches_us() { # host
  # One fixed file with a fresh value each time, so nothing needs deleting.
  local token got try
  token=$(openssl rand -hex 16)
  echo "$token" > "$WEBROOT/.well-known/acme-challenge/omnicore-probe"
  # A reloaded nginx needs a moment before it serves a new site.
  for try in 1 2 3; do
    got=$(curl -fsS --max-time 5 "http://$1/.well-known/acme-challenge/omnicore-probe" 2>/dev/null || true)
    [[ "$got" == "$token" ]] && return 0
    if [[ "$try" != 3 ]]; then sleep 1; fi
  done
  return 1
}

issue() { # host
  local host="${1:?}" mark="$STATE/$1.failed"
  if ! write_site "$host"; then
    set_state "$host" issuing "The server could not add this domain. We are looking into it."
    return 0
  fi
  if ! reaches_us "$host"; then
    set_state "$host" issuing "$host does not point to this server yet. Check the CNAME record."
    return 0
  fi
  # Let's Encrypt limits failed attempts, so wait before asking again.
  if [[ -n "$(find "$mark" -mmin "-$RETRY_MINUTES" 2>/dev/null)" ]]; then return 0; fi
  if certbot certonly --webroot -w "$WEBROOT" -d "$host" --cert-name "$host" \
      --non-interactive --agree-tos -m "$ACME_EMAIL" --keep-until-expiring \
      --deploy-hook "systemctl reload nginx" > "$STATE/certbot.log" 2>&1 \
      && write_site "$host"; then
    set_state "$host" active ""
    info "$host is live"
  else
    touch "$mark"
    set_state "$host" issuing "The certificate could not be issued yet. Trying again within the hour."
    info "certificate for $host failed:"; tail -5 "$STATE/certbot.log" >&2
  fi
}

cmd_sync() {
  need_root
  exec 9> "$STATE/lock"
  flock -n 9 || exit 0
  # Stops here if the database cannot be read, so an outage removes nothing.
  local rows; rows=$(sql -c "SELECT status || ' ' || hostname FROM agency_domains WHERE status IN ('issuing','active')")
  local -A keep=()
  local status host
  while read -r status host; do
    [[ -n "$host" ]] || continue
    [[ "$host" =~ $HOST_RE ]] || { info "skipping an invalid hostname"; continue; }
    keep[$host]=1
    if [[ "$status" == issuing ]]; then issue "$host"
    elif [[ -f "/etc/letsencrypt/live/$host/fullchain.pem" ]]; then write_site "$host" || true
    fi
  done <<< "$rows"
  local file changed=""
  for file in "$SITES"/zz-omnicore-agency-*.conf; do
    [[ -e "$file" ]] || continue
    host=$(basename "$file" .conf); host="${host#zz-omnicore-agency-}"
    [[ -z "${keep[$host]:-}" ]] || continue
    rm -f "/etc/nginx/sites-enabled/zz-omnicore-agency-${host:?}.conf"; changed=1
    certbot delete --cert-name "$host" --non-interactive > /dev/null 2>&1 || true
    info "removed $host"
  done
  if [[ -n "$changed" ]] && nginx -t 2>/dev/null; then systemctl reload nginx; fi
}

cmd_install() {
  need_root
  [[ -n "$ACME_EMAIL" ]] || error "Set ACME_EMAIL (the contact address for Let's Encrypt)."
  [[ -f "$ENV_FILE" ]] || error "$ENV_FILE not found. Set ENV_FILE or APP_DIR."
  command -v certbot > /dev/null || error "certbot is not installed (apt install certbot)."
  command -v psql > /dev/null || error "psql is not installed (apt install postgresql-client)."
  sql -c "SELECT 1 FROM agency_domains LIMIT 1" > /dev/null || error "Start the updated API once first: it creates the agency tables."
  mkdir -p "$WEBROOT/.well-known/acme-challenge" "$STATE"
  printf 'APP_DIR=%q\nAPI_PORT=%q\nENV_FILE=%q\nACME_EMAIL=%q\n' \
    "$APP_DIR" "$API_PORT" "$ENV_FILE" "$ACME_EMAIL" > "$CONF"
  chmod 600 "$CONF"
  write_snippet
  install -m 755 "${BASH_SOURCE[0]}" /usr/local/sbin/omnicore-agency-domains
  cat > /etc/systemd/system/omnicore-agency-domains.service <<'UNIT'
[Unit]
Description=OmniCore: HTTPS for agency domains
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/omnicore-agency-domains sync
UNIT
  cat > /etc/systemd/system/omnicore-agency-domains.timer <<'UNIT'
[Unit]
Description=OmniCore: HTTPS for agency domains
[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable --now omnicore-agency-domains.timer
  if ! grep -qE '^AGENCY_TLS=' "$ENV_FILE"; then
    printf '\n# Agency domains get HTTPS from deploy-agency-domains.sh\nAGENCY_TLS=server\n' >> "$ENV_FILE"
  fi
  info "Installed. Restart the API with its env file reloaded, so it sees AGENCY_TLS=server."
}

cmd_status() {
  need_root
  sql -F ' | ' -c "SELECT hostname, status, COALESCE(last_error, '') FROM agency_domains ORDER BY created_at"
}

case "${1:-help}" in
  install) cmd_install ;;
  sync)    cmd_sync ;;
  status)  cmd_status ;;
  *)       sed -n '2,24p' "${BASH_SOURCE[0]}" ;;
esac

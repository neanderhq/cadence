#!/bin/sh
set -eu

bundle=/run/secrets/neander_environment
if [ -f "$bundle" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    case "$line" in *=*) ;; *) exit 1 ;; esac
    key=${line%%=*}
    case "$key" in
      DATABASE_URL|CADENCE_APP_URL|CADENCE_COPY_RETRY_COMPATIBILITY|NEANDER_AUTH_PROJECT_ID|NEANDER_AUTH_TENANT_ID|NEANDER_AUTH_API_KEY|NEANDER_AUTH_DOMAIN|NEANDER_AUTH_PROVIDERS) export "$line" ;;
      *) exit 1 ;;
    esac
  done < "$bundle"
fi

exec "$@"

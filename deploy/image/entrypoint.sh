#!/bin/sh
# Runs any command of the CLI. Also in the PATH, as "archlens", for docker exec and kubectl exec.
set -e

# The certificate of the company, given once: Node adds it to its own list, but git swaps its list for the one it is told.
# So git gets both, joined.
if [ -n "$NODE_EXTRA_CA_CERTS" ] && [ -z "$GIT_SSL_CAINFO" ]; then
  joined="${TMPDIR:-/tmp}/archlens-ca.crt"
  if { cat /etc/ssl/certs/ca-certificates.crt && echo && cat "$NODE_EXTRA_CA_CERTS"; } > "$joined.$$"; then
    mv -f "$joined.$$" "$joined"
    export GIT_SSL_CAINFO="$joined"
  else
    rm -f "$joined.$$"
    echo "aviso: não consegui ler NODE_EXTRA_CA_CERTS ($NODE_EXTRA_CA_CERTS); o emissor, o modelo e o git vão recusar os certificados que dependem dele" >&2
  fi
fi

exec node /app/scripts/archlens.mjs "$@"

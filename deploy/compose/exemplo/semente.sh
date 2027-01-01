#!/bin/sh
# Um endereço https na porta 443 se escreve sem ela, e o do login tem de ser o mesmo, letra por letra, em todo lugar.
set -e
port=":$ARCHLENS_HTTPS_PORT"
[ "$port" != ":443" ] || port=""
sed "s#\.localhost#.localhost$port#g" /exemplo/archlens-gui.json > /config/archlens-gui.json
chmod 644 /config/archlens-gui.json

# Por uma pasta ao lado: se parar no meio, não fica meia base com o nome de uma inteira.
rm -rf /data/.semente
if [ -z "$(ls -A /data)" ]; then
  mkdir -p /data/.semente/loja
  cp -R /exemplo/base /data/.semente/loja/architecture
  chmod -R u=rwX,go=rX /data/.semente/loja
  chown -R 10001:10001 /data/.semente/loja
  mv /data/.semente/loja /data/loja
  rmdir /data/.semente
fi

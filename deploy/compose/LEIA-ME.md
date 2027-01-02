# archlens com Docker Compose

Você precisa do Docker com o Compose 2.

**Para experimentar,** nesta máquina, com uma base e pessoas de exemplo:

```bash
cd exemplo
docker compose up -d --wait
```

Abra <https://archlens.localhost>, aceite o aviso do certificado e entre como `edi`, com a senha `edi-exemplo`. Uma base mora num volume e a outra, num
PostgreSQL. Para parar,
`docker compose down`; com `-v`, as mudanças feitas também somem.

**Para o seu time,** siga o guia, que usa a pasta `producao`:
<https://github.com/expersoft/archlens/blob/v__VERSAO__/docs/servidor.md>

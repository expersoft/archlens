-- Os dois usuários do archlens num PostgreSQL. O dono cria e atualiza as tabelas (archlens db migrate); o da aplicação só lê e
-- grava nelas, e recebe as permissões do próprio comando. As senhas daqui são públicas: num servidor de verdade, use outras.
create role archlens_dono login password 'dono-exemplo';
create role archlens_app login password 'app-exemplo';
create database archlens owner archlens_dono;
revoke connect on database archlens from public;
grant connect on database archlens to archlens_app;

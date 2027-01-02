// The chart, read as Helm renders it. Needs helm (and kubeconform, for the schemas of Kubernetes).
//   node --test deploy/tests/chart.test.mjs
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../apps/gui/server/config.ts';
import { CHART, helm, noHelm, render, valuesFile, yaml } from './helm.mjs';

const BASES = [{ id: 'corp', name: 'Corporativo', path: '/data/corp/architecture', create: 'json' }];
const OPEN = { config: { bases: BASES, auth: false } };
const AUTH = { issuer: 'https://login.empresa.com.br/realms/empresa', clientId: 'archlens', clientSecretEnv: 'ARCHLENS_CLIENT_SECRET', sessionKeyEnv: 'ARCHLENS_SESSION_KEY', publicUrl: 'https://archlens.empresa.com.br' };
const LOGIN = { existingSecret: 'archlens-segredos', config: { bases: BASES, auth: AUTH, access: { '*': { arquitetura: 'editor' } } } };
const PG_BASE = { id: 'corp', store: { kind: 'postgres', database: 'principal', base: 'corp' } };
const PG = { existingSecret: 'archlens-segredos', database: { migrate: { enabled: true }, adminSecret: 'banco-admin' },
  config: { auth: false, databases: { principal: { urlEnv: 'DB_URL', adminUrlEnv: 'DB_ADMIN_URL' } }, bases: [PG_BASE] } };
const pod = r => r.one('Deployment').spec.template;
const main = r => pod(r).spec.containers[0];

describe('chart', { skip: noHelm }, () => {
  test('uma cópia só, e a nova sobe depois de a antiga sair', () => {
    const { replicas, strategy } = render(OPEN).one('Deployment').spec;
    assert.deepEqual([replicas, strategy], [1, { type: 'Recreate' }]);
    assert.throws(() => render({ ...OPEN, replicaCount: 3 }), /replicaCount/);
  });

  test('sem privilégio, raiz só de leitura, sem a API do Kubernetes: o perfil restricted', () => {
    const r = render(OPEN);
    const { spec } = pod(r);
    assert.deepEqual(spec.securityContext, { runAsNonRoot: true, runAsUser: 10001, runAsGroup: 10001, fsGroup: 10001, fsGroupChangePolicy: 'OnRootMismatch', seccompProfile: { type: 'RuntimeDefault' } });
    assert.deepEqual(main(r).securityContext, { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } });
    assert.equal(spec.automountServiceAccountToken, false);
    assert.equal(r.one('ServiceAccount').automountServiceAccountToken, false);
    assert.equal(spec.enableServiceLinks, false, 'um Service chamado "archlens" criaria variáveis ARCHLENS_*');
    assert.equal(spec.containers.length, 1);
    assert.equal(spec.terminationGracePeriodSeconds, 120);
  });

  test('início com folga, vida e prontidão, todos pela porta interna', () => {
    const { startupProbe: s, livenessProbe: l, readinessProbe: r } = main(render(OPEN));
    assert.deepEqual([s, l, r].map(p => [p.httpGet.path, p.httpGet.port]), [['/healthz', 'internal'], ['/healthz', 'internal'], ['/readyz', 'internal']]);
    assert.ok(s.periodSeconds * s.failureThreshold >= 300);
    assert.ok(l.periodSeconds * l.failureThreshold >= 60, 'uma pausa não reinicia o servidor');
  });

  test('a porta interna só existe num Service próprio', () => {
    const r = render({ ...OPEN, serviceMonitor: { enabled: true, labels: { release: 'prometheus' } } });
    assert.deepEqual(r.one('Service', 'archlens').spec.ports, [{ name: 'http', port: 80, targetPort: 'http', protocol: 'TCP' }]);
    const internal = r.one('Service', 'archlens-internal');
    assert.deepEqual(internal.spec.ports, [{ name: 'internal', port: 9464, targetPort: 'internal', protocol: 'TCP' }]);
    assert.ok(r.of('Service').every(s => (s.spec.type ?? 'ClusterIP') === 'ClusterIP'));
    for (const s of r.of('Service')) for (const [k, v] of Object.entries(s.spec.selector)) assert.equal(pod(r).metadata.labels[k], v);
    const sm = r.one('ServiceMonitor');
    assert.equal(sm.metadata.labels.release, 'prometheus');
    for (const [k, v] of Object.entries(sm.spec.selector.matchLabels)) assert.equal(internal.metadata.labels[k], v);
    assert.ok(Object.entries(sm.spec.selector.matchLabels).some(([k, v]) => r.one('Service', 'archlens').metadata.labels[k] !== v), 'não pega o público');
    assert.equal(sm.spec.endpoints[0].port, 'internal');
    assert.equal(render(OPEN).of('ServiceMonitor').length, 0);
  });

  test('os volumes ficam quando o chart sai, ou são os que já existem', () => {
    const r = render({ ...OPEN, data: { size: '20Gi', storageClass: 'rapido' } });
    for (const [name, size, storageClassName] of [['archlens-data', '20Gi', 'rapido'], ['archlens-backups', '10Gi', undefined]]) {
      const { metadata, spec } = r.one('PersistentVolumeClaim', name);
      assert.equal(metadata.annotations['helm.sh/resource-policy'], 'keep');
      assert.deepEqual([spec.accessModes, spec.resources.requests.storage, spec.storageClassName], [['ReadWriteOnce'], size, storageClassName]);
    }
    const mounts = Object.fromEntries(main(r).volumeMounts.map(m => [m.mountPath, m.name]));
    assert.deepEqual(Object.keys(mounts).sort(), ['/backups', '/config', '/data', '/tmp']);
    const tmp = pod(r).spec.volumes.find(v => v.name === mounts['/tmp']);
    assert.deepEqual(tmp.emptyDir, { sizeLimit: '2Gi' });
    const own = render({ ...OPEN, data: { existingClaim: 'meu-disco' }, backups: { enabled: false } });
    assert.equal(own.of('PersistentVolumeClaim').length, 0);
    assert.deepEqual(pod(own).spec.volumes.find(v => v.name === 'data'), { name: 'data', persistentVolumeClaim: { claimName: 'meu-disco' } });
    assert.ok(!main(own).volumeMounts.some(m => m.mountPath === '/backups'));
  });

  test('a configuração vai inteira, e mudá-la reinicia o servidor', () => {
    const json = r => JSON.parse(r.one('ConfigMap').data['archlens-gui.json']);
    const sum = r => pod(r).metadata.annotations['checksum/config'];
    const r = render(LOGIN);
    assert.deepEqual(json(r), { ...LOGIN.config, backup: { dir: '/backups', everyHours: 24, keep: 14 } });
    assert.equal(json(render({ config: { ...OPEN.config, llm: { provider: 'anthropic', dailyTokens: 1000000 } }, existingSecret: 's' })).llm.dailyTokens, 1000000);
    assert.match(r.one('ConfigMap').data['archlens-gui.json'], /"publicUrl": "https:\/\/archlens\.empresa\.com\.br"/);
    assert.match(render({ config: { ...OPEN.config, llm: { provider: 'anthropic', dailyTokens: 1000000 } } }).one('ConfigMap').data['archlens-gui.json'], /"dailyTokens": 1000000\b/);
    assert.deepEqual(json(render({ config: { ...OPEN.config, backup: { dir: '/backups', everyHours: 6, keep: 3 } } })).backup, { dir: '/backups', everyHours: 6, keep: 3 });
    assert.equal(json(render({ ...OPEN, backups: { enabled: false } })).backup, undefined);
    assert.notEqual(sum(r), sum(render({ ...LOGIN, config: { ...LOGIN.config, plan: true } })));
    assert.equal(sum(r), sum(render({ ...LOGIN, resources: { limits: { memory: '3Gi' } }, podAnnotations: { a: 'b' } })));
  });

  test('os segredos só são citados, e viram variáveis', () => {
    const r = render(LOGIN);
    assert.deepEqual(main(r).envFrom, [{ secretRef: { name: 'archlens-segredos' } }]);
    assert.equal(r.of('Secret').length, 0);
    assert.equal(main(render(OPEN)).envFrom, undefined);
  });

  test('mudar só a retenção das cópias mantém a pasta e o intervalo', () => {
    const { backup } = JSON.parse(render({ config: { ...OPEN.config, backup: { keep: 30 } } }).one('ConfigMap').data['archlens-gui.json']);
    assert.deepEqual(backup, { dir: '/backups', everyHours: 24, keep: 30 });
  });

  test('o logo da empresa entra por um ConfigMap, ao lado da configuração', () => {
    const r = render({ config: { ...OPEN.config, brand: { logo: 'logo.svg' } }, configFiles: 'marca' });
    assert.deepEqual(pod(r).spec.volumes.find(v => v.name === 'config').projected.sources.map(s => s.configMap.name), ['marca', 'archlens']);
  });

  test('a autoridade da empresa entra por um ConfigMap', () => {
    const r = render({ ...OPEN, extraCa: { configMap: 'empresa-ca', key: 'raiz.pem' } });
    assert.deepEqual(main(r).env.find(e => e.name === 'NODE_EXTRA_CA_CERTS'), { name: 'NODE_EXTRA_CA_CERTS', value: '/ca/raiz.pem' });
    const mount = main(r).volumeMounts.find(m => m.mountPath === '/ca');
    assert.equal(mount.readOnly, true);
    assert.equal(pod(r).spec.volumes.find(v => v.name === mount.name).configMap.name, 'empresa-ca');
  });

  test('a imagem é a da versão do chart, ou a que se pedir', () => {
    const { appVersion } = JSON.parse(JSON.stringify(Object.fromEntries(helm('show', 'chart', CHART).out.split('\n').map(l => l.split(/: /)).filter(x => x.length === 2).map(([k, v]) => [k, v.replace(/["']/g, '')]))));
    assert.equal(main(render(OPEN)).image, `ghcr.io/expersoft/archlens:${appVersion}`);
    const r = render({ ...OPEN, image: { repository: 'interno/archlens', tag: '9', pullPolicy: 'Always', pullSecrets: ['registro'] } });
    assert.deepEqual([main(r).image, main(r).imagePullPolicy, pod(r).spec.imagePullSecrets], ['interno/archlens:9', 'Always', [{ name: 'registro' }]]);
  });

  test('o nome da instalação entra nos nomes, sem repetir', () => {
    const r = helm('template', 'producao', CHART, '-f', valuesFile(OPEN));
    assert.match(r.out, /name: producao-archlens-data/);
  });

  test('sem entrada, a nota só sugere abrir por port-forward quando o servidor aceitaria', () => {
    const notes = config => { const r = helm('install', 'archlens', CHART, '--dry-run=client', '-f', valuesFile({ config, existingSecret: 's' })); assert.equal(r.code, 0, r.err); return r.out.split('NOTES:')[1]; };
    const bases = [{ id: 'loja', path: '/data/loja/architecture' }];
    assert.match(notes({ bases, auth: false }), /port-forward svc\/archlens 5180:80/);
    const withLogin = notes({ bases, auth: { issuer: 'https://login.exemplo', clientId: 'a', clientSecretEnv: 'A', sessionKeyEnv: 'B', publicUrl: 'https://archlens.exemplo.com' } });
    assert.doesNotMatch(withLogin, /port-forward/, 'com login, só o host de publicUrl é atendido');
    assert.match(withLogin, /https:\/\/archlens\.exemplo\.com.*Service archlens, porta 80/s);
  });

  test('o Job de migração roda antes de instalar e de atualizar, e só ele recebe o segredo de administração', () => {
    const r = render({ ...PG, database: { ...PG.database, ca: { configMap: 'banco-ca', key: 'raiz.pem' } }, nodeSelector: { zona: 'a' } });
    const job = r.one('Job');
    assert.equal(job.metadata.annotations['helm.sh/hook'], 'pre-install,pre-upgrade');
    assert.equal(job.spec.backoffLimit, 2);
    const { spec, metadata } = job.spec.template, [c] = spec.containers, server = pod(r).spec;
    assert.deepEqual(c.args, ['db', 'migrate', '--config', '/config/archlens-gui.json']);
    assert.deepEqual(c.envFrom.map(e => e.secretRef.name), ['archlens-segredos', 'banco-admin']);
    assert.ok(!JSON.stringify(r.one('Deployment')).includes('banco-admin'));
    for (const k of ['securityContext', 'automountServiceAccountToken', 'enableServiceLinks', 'nodeSelector']) assert.deepEqual(spec[k], server[k], k);
    assert.deepEqual([c.image, c.securityContext], [main(r).image, main(r).securityContext]);
    assert.equal(spec.serviceAccountName, undefined, 'na primeira instalação, a do chart ainda não existe');
    // its own configuration, for the same reason, and made before it
    const own = r.one('ConfigMap', job.metadata.name);
    assert.deepEqual(spec.volumes.find(v => v.name === 'config').projected.sources, [{ configMap: { name: own.metadata.name } }]);
    assert.ok(Number(own.metadata.annotations['helm.sh/hook-weight']) < 0);
    assert.equal(own.data['archlens-gui.json'], r.one('ConfigMap', 'archlens').data['archlens-gui.json']);
    // neither the Service nor the Deployment takes its pod
    for (const s of r.of('Service')) assert.ok(Object.entries(s.spec.selector).some(([k, v]) => metadata.labels[k] !== v));
    for (const containers of [spec.containers, server.containers]) assert.deepEqual(containers[0].volumeMounts.find(m => m.mountPath === '/database-ca'), { name: 'database-ca', mountPath: '/database-ca', readOnly: true });
    for (const volumes of [spec.volumes, server.volumes]) assert.equal(volumes.find(v => v.name === 'database-ca').configMap.name, 'banco-ca');
  });

  test('sem database.migrate, não há Job; com ele e sem adminSecret, recusa dizendo o campo', () => {
    const { database: _, ...off } = PG;
    assert.equal(render(off).of('Job').length, 0);
    for (const [values, said] of [
      [{ ...PG, database: { migrate: { enabled: true } } }, /database\.adminSecret/],
      [{ ...PG, database: { migrate: { enabled: true }, adminSecret: 'archlens-segredos' } }, /database\.adminSecret.*só dele/],
      [{ ...PG, config: OPEN.config }, /database\.migrate\.enabled.*config\.databases/],
      [{ ...PG, config: { ...PG.config, databases: { principal: { urlEnv: 'A' } } } }, /databases\.principal\.adminUrlEnv/],
      [{ ...PG, existingSecret: '' }, /existingSecret/],
    ]) assert.throws(() => render(values), said);
  });

  test('endereço do banco escrito em config.databases é recusado, sem repeti-lo', () => {
    const address = 'postgres://app:senha@servidor/banco';
    for (const [field, value] of [['url', address], ['urlEnv', address], ['adminUrlEnv', address], ['password', 'senha']]) {
      let message = '';
      try { render({ ...PG, config: { ...PG.config, databases: { principal: { ...PG.config.databases.principal, [field]: value } } } }); } catch (e) { ({ message } = e); }
      assert.match(message, new RegExp(`config\\.databases\\.principal\\.${field}`));
      assert.doesNotMatch(message, /senha|servidor/);
    }
  });

  test('a nota de uma base do banco ensina a conferir o banco e a devolver a cópia', () => {
    const r = helm('install', 'archlens', CHART, '--dry-run=client', '-f', valuesFile(PG));
    assert.match(r.out, /archlens db check --config[^]*store copy \/backups\/<cópia> --to principal\/corp /, r.err);
    assert.doesNotMatch(r.out.split('NOTES:')[1], /nil|restore/);
  });

  test('recusa, dizendo o campo', () => {
    const c = extra => ({ config: { ...OPEN.config, ...extra } });
    for (const [values, said] of [
      [{}, /config\.bases/],
      [{ config: { auth: false, bases: [] } }, /config\.bases|\/config\/bases/],
      [{ config: { auth: false, bases: [{ id: 'a', path: 'bases/a' }] } }, /\/data/],
      [{ config: { bases: BASES } }, /config\.auth/],
      [c({ port: 80 }), /config\.port/], [c({ host: 'x' }), /config\.host/], [c({ internal: {} }), /config\.internal/], [c({ log: {} }), /config\.log/],
      [{ ...LOGIN, existingSecret: '' }, /existingSecret/],
      [{ ...OPEN, backups: { enabled: false }, config: { ...OPEN.config, backup: { dir: '/backups', everyHours: 1, keep: 1 } } }, /config\.backup/],
      [{ ...OPEN, ingress: { enabled: true, host: 'a.b' }, gateway: { enabled: true, host: 'a.b', parentRefs: [{ name: 'g' }] } }, /ingress.*gateway/],
      [{ ...OPEN, ingress: { enabled: true } }, /ingress\.host/],
      [{ ...OPEN, gateway: { enabled: true, host: 'a.b' } }, /gateway\.parentRefs/],
      [{ ...OPEN, recursos: {} }, /recursos/],
      [{ ...OPEN, data: { tamanho: '1Gi' } }, /tamanho/],
      [{ ...LOGIN, config: { ...LOGIN.config, auth: { ...AUTH, clientSecret: 'abc' } } }, /config\.auth\.clientSecret.*clientSecretEnv/],
      [{ ...LOGIN, config: { ...LOGIN.config, auth: { ...AUTH, sessionKey: 'abc' } } }, /config\.auth\.sessionKey.*sessionKeyEnv/],
      [c({ llm: { provider: 'anthropic', apiKey: 'abc' } }), /config\.llm\.apiKey.*apiKeyEnv/],
      [c({ llm: { provider: 'openai', headers: { Authorization: 'Bearer abc' } } }), /config\.llm\.headers\.Authorization.*headersEnv/],
      [c({ plan: { gitToken: 'abc' } }), /config\.plan\.gitToken.*gitTokenEnv/],
      [{ ...LOGIN, config: { ...LOGIN.config, auth: { ...AUTH, clientSecretEnv: 'Q~abc' } } }, /config\.auth\.clientSecretEnv.*nome/],
      [c({ llm: { provider: 'openai', headersEnv: { 'x-a': 'Bearer abc' } } }), /config\.llm\.headersEnv\.x-a.*nome/],
      [c({ brand: { logo: 'logo.svg' } }), /config\.brand.*configFiles/],
      [c({ backup: { dir: '/copias', keep: 30 } }), /config\.backup\.dir.*\/backups/],
      [{ ...LOGIN, ingress: { enabled: true, host: 'outro.empresa.com.br' } }, /ingress\.host.*publicUrl/],
      [{ ...LOGIN, gateway: { enabled: true, host: 'outro.empresa.com.br', parentRefs: [{ name: 'g' }] } }, /gateway\.host.*publicUrl/],
    ]) {
      let message = '';
      try { render(values); } catch (e) { ({ message } = e); }
      assert.match(message, said, JSON.stringify(values));
      assert.doesNotMatch(message, /abc/, 'o valor não aparece');
    }
  });

  test('helm lint e os esquemas do Kubernetes', () => {
    const files = [OPEN, { ...LOGIN, ingress: { enabled: true, host: 'archlens.empresa.com.br' }, extraCa: { configMap: 'x' }, configFiles: 'marca', serviceMonitor: { enabled: true } }, PG].map(valuesFile);
    for (const f of files) {
      const r = helm('lint', '--strict', CHART, '-f', f);
      assert.equal(r.code, 0, r.out + r.err);
    }
    if (!process.env.HELM_REQUIRED && spawnSync('kubeconform', ['-v']).status !== 0) return;
    for (const f of files) conform(helm('template', 'archlens', CHART, '-f', f).out);
  });
});

// What is between < and >, as somebody would fill it in.
const FILLED = { 'endereço do archlens': 'archlens.empresa.com.br', 'região': 'sa-east-1', conta: '123456789012', 'id do certificado': 'abcd-1', 'id do user pool': 'sa-east-1_abc', 'domínio do user pool': 'empresa', 'id do aplicativo': '6f3c-1',
  'id do diretório': '11111111-2222-3333-4444-555555555555', 'endereço do keycloak': 'login.empresa.com.br', realm: 'empresa', 'classe do cluster': 'traefik', 'emissor do cert-manager': 'empresa-ca' };
const example = name => readFileSync(join(CHART, 'examples', `values-${name}.yaml`), 'utf8');
const filled = name => example(name).replace(/<([^<>\s][^<>]*)>/g, (_, k) => FILLED[k] ?? assert.fail(`${name}: <${k}>`));
const login = name => JSON.parse(readFileSync(new URL(`../login/${name}.json`, import.meta.url), 'utf8'));

describe('exemplos por ambiente', { skip: noHelm }, () => {
  for (const [name, provider] of [['eks', 'cognito'], ['aks', 'entra'], ['onprem', 'keycloak']]) {
    test(`${name}: gera manifestos válidos, a configuração é aceita e o login é o de deploy/login/${provider}.json`, () => {
      assert.match(example(name), /^# .*\n(#.*\n)*# .*lida em \d{4}-\d{2}-\d{2}/, 'a data da leitura, no topo');
      const r = render(filled(name));
      const text = r.one('ConfigMap').data['archlens-gui.json'];
      const dir = mkdtempSync(join(tmpdir(), 'archlens-exemplo-'));
      writeFileSync(join(dir, 'gui.json'), text);
      writeFileSync(join(dir, 'e'), `ARCHLENS_CLIENT_SECRET=s\nARCHLENS_SESSION_KEY=${'k'.repeat(32)}\n`);
      const config = loadConfig({ file: join(dir, 'gui.json'), envFile: join(dir, 'e') });
      assert.deepEqual(config.warnings, []);
      const entry = r.of('Ingress')[0]?.spec.rules[0].host ?? r.one('HTTPRoute').spec.hostnames[0];
      assert.equal(`https://${entry}`, config.auth.publicUrl);
      const ours = yaml(example(name)).config, ready = login(provider);
      assert.deepEqual([ours.auth, ours.access], [ready.auth, ready.access]);
      assert.doesNotMatch(example(name), /class(Name|)?: *"?nginx/);
      if (process.env.HELM_REQUIRED || spawnSync('kubeconform', ['-v']).status === 0) conform(r.text);
    });
  }

  test('eks: ALB com o certificado do ACM, espera de 120 s e saúde pela porta interna; disco gp3', () => {
    const r = render(filled('eks'));
    const { metadata: { annotations: a }, spec } = r.one('Ingress');
    const k = s => a[`alb.ingress.kubernetes.io/${s}`];
    assert.equal(spec.ingressClassName, 'alb');
    assert.match(k('certificate-arn'), /^arn:aws:acm:sa-east-1:123456789012:certificate\//);
    assert.deepEqual(['target-type', 'healthcheck-port', 'healthcheck-path', 'load-balancer-attributes', 'ssl-redirect', 'scheme'].map(k), ['ip', '9464', '/readyz', 'idle_timeout.timeout_seconds=120', '443', 'internal']);
    assert.deepEqual(JSON.parse(k('listen-ports')), [{ HTTP: 80 }, { HTTPS: 443 }]);
    assert.deepEqual(r.of('PersistentVolumeClaim').map(p => p.spec.storageClassName), ['gp3', 'gp3']);
  });

  test('aks: HTTPRoute sem limite de tempo, no Gateway citado; disco gerenciado', () => {
    const r = render(filled('aks'));
    const { spec } = r.one('HTTPRoute');
    assert.equal(spec.rules[0].timeouts.request, '0s');
    assert.deepEqual(spec.parentRefs, [{ name: 'entrada', sectionName: 'https' }]);
    assert.match(example('aks'), /# +gatewayClassName: approuting-istio/, 'o Gateway a criar antes');
    assert.equal(r.of('Ingress').length, 0);
    assert.deepEqual(r.of('PersistentVolumeClaim').map(p => p.spec.storageClassName), ['managed-csi', 'managed-csi']);
  });

  test('on-premises: a classe do cluster, o cert-manager e a autoridade da empresa', () => {
    const r = render(filled('onprem'));
    const { metadata, spec } = r.one('Ingress');
    assert.equal(spec.ingressClassName, 'traefik');
    assert.equal(metadata.annotations['cert-manager.io/cluster-issuer'], 'empresa-ca');
    assert.deepEqual(spec.tls, [{ hosts: ['archlens.empresa.com.br'], secretName: 'archlens-tls' }]);
    assert.ok(main(r).env.some(e => e.name === 'NODE_EXTRA_CA_CERTS'));
  });
});

function conform(manifests) {
  const r = spawnSync('kubeconform', ['-strict', '-summary', '-schema-location', 'default', '-schema-location', 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'], { input: manifests, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr + r.error);
  assert.match(r.stdout, /Skipped: 0/);
}

// The chart in a real Kubernetes, with the image just built. Needs helm, kubectl and a kind cluster that has the image:
//   kind create cluster --name archlens && kind load docker-image archlens:teste --name archlens
//   KIND_CLUSTER=archlens ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/kind.test.mjs
import { after, afterEach, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { docker, until, wait } from './docker.mjs';
import { CHART, helm, valuesFile } from './helm.mjs';
import { planned, post } from './plan.mjs';

const CLUSTER = process.env.KIND_CLUSTER;
const opts = { skip: !(CLUSTER && process.env.ARCHLENS_IMAGE) && 'sem KIND_CLUSTER e ARCHLENS_IMAGE', timeout: 300_000 };
const NS = 'arq';
const BASE = '/data/loja/architecture';
const [repository, tag] = (process.env.ARCHLENS_IMAGE ?? 'x:y').split(':');
const IMAGE = { repository, tag, pullPolicy: 'Never' };
const values = (name = 'Loja') => ({ image: IMAGE, config: { bases: [{ id: 'loja', name, path: BASE, create: 'json' }], auth: false, plan: true } });
const LOGIN = { image: IMAGE, existingSecret: 'archlens-segredos', config: { ...values().config, access: { '*': { arquitetura: 'editor' } },
  auth: { issuer: 'https://login.invalid', clientId: 'a', clientSecretEnv: 'ARCHLENS_CLIENT_SECRET', sessionKeyEnv: 'ARCHLENS_SESSION_KEY', publicUrl: 'https://archlens.exemplo.com' } } };

const run = (args, input) => {
  const r = spawnSync('kubectl', ['--context', `kind-${CLUSTER}`, '-n', NS, ...args], { encoding: 'utf8', input, maxBuffer: 1 << 26 });
  return { code: r.status, out: r.stdout.trim(), all: `${r.stdout}${r.stderr}` };
};
const kubectl = (...args) => { const r = run(args); if (r.code !== 0) throw new Error(`kubectl ${args.join(' ')}\n${r.all}`); return r.out; };
const apply = manifests => { const r = run(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'List', items: manifests })); assert.equal(r.code, 0, r.all); };
const chart = (verb, release, v, ...args) => {
  const r = helm(verb, release, CHART, '--kube-context', `kind-${CLUSTER}`, '-n', NS, '-f', valuesFile(v), ...args);
  assert.equal(r.code, 0, r.out + r.err);
};
const WAIT = ['--wait', '--timeout', '4m'];
const uninstall = release => { const r = helm('uninstall', release, '--kube-context', `kind-${CLUSTER}`, '-n', NS, '--wait', '--timeout', '3m'); assert.equal(r.code, 0, r.out + r.err); };
const podOf = (release = 'archlens') => JSON.parse(kubectl('get', 'pods', '-l', `app.kubernetes.io/instance=${release}`, '-o', 'json')).items.find(p => !p.metadata.deletionTimestamp);
const isReady = p => Boolean(p?.status.conditions?.some(c => c.type === 'Ready' && c.status === 'True'));
const archlens = (...args) => kubectl('exec', 'deploy/archlens', '--', 'archlens', ...args);
const names = () => JSON.parse(archlens('extract', BASE)).model.elements.map(e => e.name);

/** `fn` with the address of a Service, as it is from inside the cluster. */
async function through(service, port, fn) {
  const child = spawn('kubectl', ['--context', `kind-${CLUSTER}`, '-n', NS, 'port-forward', `svc/${service}`, `:${port}`], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    let said = '';
    child.stdout.on('data', d => { said += d; });
    const [, local] = await until(() => /127\.0\.0\.1:(\d+)/.exec(said), `port-forward de ${service}`);
    return await fn({ url: `http://127.0.0.1:${local}` });
  } finally { child.kill(); }
}
/** One element, by the same way the screen does it. */
const create = name => through('archlens', 80, async srv => {
  const edited = await (await post(srv, 'plan/edit', { edit: { op: 'create', names: [name], type: 'application-component' } })).json();
  const r = await post(srv, 'plan/apply', { draft: edited.draft, confirm: edited.opsHash });
  assert.equal(r.status, 200, await r.text());
});

describe('chart no Kubernetes', { concurrency: 1 }, () => {
  before(() => {
    if (opts.skip) return;
    apply([{ apiVersion: 'v1', kind: 'Namespace', metadata: { name: NS, labels: { 'pod-security.kubernetes.io/enforce': 'restricted' } } }]);
  });
  afterEach(t => {
    if (t.passed !== false) return;
    for (const args of [['get', 'pods,pvc,events'], ['describe', 'pods'], ['logs', '-l', 'app.kubernetes.io/name=archlens', '--tail', '60', '--prefix']]) console.log(`--- kubectl ${args.join(' ')}\n${run(args).all.slice(-12_000)}`);
  });
  after(() => { if (!opts.skip) run(['delete', 'namespace', NS, '--wait=false']); });

  test('instala no perfil restricted, cria a base, desenha e grava', opts, async () => {
    chart('install', 'archlens', values(), ...WAIT);
    await create('Portal');
    await through('archlens', 80, async srv => {
      const view = await (await post(srv, 'view', { spec: { notation: 'archimate', viewpoint: 'application' } })).json();
      assert.match(view.html, /Portal/);
    });
  });

  test('a saúde e as métricas só pelo Service interno', opts, async () => {
    await through('archlens-internal', 9464, async ({ url }) => {
      assert.match(await (await fetch(`${url}/metrics`)).text(), /archlens_writes_total\{base="loja",result="ok"\} 1/);
      assert.equal((await fetch(`${url}/readyz`)).status, 200);
    });
    await through('archlens', 80, async ({ url }) => {
      for (const path of ['/metrics', '/readyz']) assert.match(await (await fetch(url + path)).text(), /<div id="root">/, path);
    });
  });

  test('mudar a configuração troca o pod, e a base continua', opts, async () => {
    const was = podOf().metadata.name;
    apply([{ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'marca' }, data: { 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' } }]);
    const next = values('Loja Nova');
    chart('upgrade', 'archlens', { ...next, configFiles: 'marca', config: { ...next.config, brand: { logo: 'logo.svg', name: 'Empresa' } } }, ...WAIT);
    assert.notEqual(podOf().metadata.name, was);
    assert.deepEqual(names(), ['Portal']);
    await through('archlens', 80, async ({ url }) => assert.equal((await (await fetch(`${url}/api/bases`)).json())[0].name, 'Loja Nova'));
  });

  test('base corrompida: o pod fica de pé e fora de serviço, sem reiniciar, e o restore o devolve', opts, async () => {
    const copy = JSON.parse(archlens('backup', BASE, '--out', '/backups', '--json'));
    kubectl('exec', 'deploy/archlens', '--', 'sh', '-c', `echo "{ nada" > ${BASE}/archlens.json`);
    kubectl('delete', 'pod', podOf().metadata.name, '--wait');
    await until(() => podOf()?.status.containerStatuses?.[0].started, 'o pod de pé', 120_000);
    await wait(25_000); // more than one turn of the liveness probe
    const pod = podOf();
    assert.equal(pod.status.phase, 'Running');
    assert.equal(isReady(pod), false);
    assert.equal(pod.status.containerStatuses[0].restartCount, 0);
    const events = kubectl('get', 'events', '--field-selector', `involvedObject.name=${pod.metadata.name}`, '-o', 'jsonpath={.items[*].message}');
    assert.match(events, /Readiness probe failed.*503/);
    assert.doesNotMatch(events, /Liveness probe failed/);
    archlens('restore', copy.path, BASE, '--replace');
    await until(() => isReady(podOf()), 'pronto de novo', 90_000);
    assert.equal(podOf().metadata.name, pod.metadata.name, 'o mesmo pod');
    assert.deepEqual(names(), ['Portal']);
  });

  test('apagar o pod no meio de uma gravação: a base abre, de antes ou de depois', opts, async () => {
    await through('archlens', 80, async srv => {
      const plan = await planned(srv, 300);
      const res = await post(srv, 'plan/apply', { ...plan, stream: true });
      const reader = res.body.getReader();
      let seen = '';
      while (!seen.includes('"step":"write"') && !seen.includes('"type":"result"')) { const { value, done } = await reader.read(); if (done) break; seen += Buffer.from(value).toString(); }
      assert.match(seen, /"step":"write"/);
      kubectl('delete', 'pod', podOf().metadata.name, '--wait');
    });
    await until(() => isReady(podOf()), 'pronto de novo', 120_000);
    archlens('validate', BASE);
    assert.ok([1, 301].includes(names().length), `${names().length} elementos`);
  });

  test('desinstalar e instalar de novo: os volumes e a base continuam', opts, async () => {
    const was = names().length;
    uninstall('archlens');
    assert.equal(run(['get', 'deploy', 'archlens']).code, 1);
    chart('install', 'archlens', values(), ...WAIT);
    assert.equal(names().length, was);
    assert.ok(names().includes('Portal'));
  });

  test('num volume que é do root, o servidor consegue gravar', opts, () => {
    const node = `${CLUSTER}-control-plane`;
    for (const d of ['data', 'backups']) assert.equal(docker('exec', node, 'sh', '-c', `mkdir -p /mnt/root-${d} && chown 0:0 /mnt/root-${d} && chmod 755 /mnt/root-${d}`).code, 0);
    // "local", unlike what kind gives by itself, is a volume Kubernetes hands to the fsGroup, as the disk of a cloud
    apply(['data', 'backups'].flatMap(d => [
      { apiVersion: 'v1', kind: 'PersistentVolume', metadata: { name: `root-${d}` }, spec: { capacity: { storage: '1Gi' }, accessModes: ['ReadWriteOnce'], storageClassName: 'do-root', local: { path: `/mnt/root-${d}` },
        nodeAffinity: { required: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'kubernetes.io/hostname', operator: 'In', values: [node] }] }] } } } },
      { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: `root-${d}`, namespace: NS }, spec: { accessModes: ['ReadWriteOnce'], storageClassName: 'do-root', volumeName: `root-${d}`, resources: { requests: { storage: '1Gi' } } } },
    ]));
    chart('install', 'do-root', { ...values(), data: { existingClaim: 'root-data' }, backups: { existingClaim: 'root-backups' } }, ...WAIT);
    kubectl('exec', 'deploy/do-root-archlens', '--', 'archlens', 'validate', BASE);
    uninstall('do-root');
    run(['delete', 'pvc', 'root-data', 'root-backups']);
    run(['delete', 'pv', 'root-data', 'root-backups']);
  });

  test('sem o Secret, ou com uma chave a menos, o que falta é dito pelo nome', opts, async () => {
    chart('install', 'login', LOGIN);
    const said = () => kubectl('get', 'events', '--field-selector', `involvedObject.name=${podOf('login').metadata.name}`, '-o', 'jsonpath={.items[*].message}');
    await until(() => /secret "archlens-segredos" not found/.test(said()), 'o evento com o nome do Secret', 120_000);
    kubectl('create', 'secret', 'generic', 'archlens-segredos', '--from-literal=ARCHLENS_CLIENT_SECRET=so-este');
    await until(() => /ARCHLENS_SESSION_KEY/.test(run(['logs', 'deploy/login-archlens']).all), 'o log com o nome da variável', 120_000);
    assert.doesNotMatch(run(['logs', 'deploy/login-archlens']).all, /so-este/);
    uninstall('login');
  });
});

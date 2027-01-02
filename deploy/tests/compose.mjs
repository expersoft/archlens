// Docker Compose for the tests of this folder: the package an administrator downloads, each time in a new folder.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export function bundle() {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-compose-')), 'archlens-compose');
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/compose-bundle.mjs'), dir], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return dir;
}

/** `docker compose` in `dir`, as a project of its own; everything it made goes away with `end`. */
export function project(dir, { files = [], ...vars } = {}) {
  const env = { ...process.env, COMPOSE_PROJECT_NAME: `archlens-teste-${process.pid}-${Math.random().toString(36).slice(2, 8)}`, ...vars };
  const args = files.flatMap(f => ['-f', f]);
  const run = (...command) => new Promise(ok => {
    const child = spawn('docker', ['compose', ...args, ...command], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', all = '';
    child.stdout.on('data', d => { out += d; all += d; });
    child.stderr.on('data', d => { all += d; });
    child.on('error', e => ok({ code: -1, out: '', all: String(e) }));
    child.on('close', code => ok({ code, out: out.trim(), all }));
  });
  const must = async (...command) => {
    const r = await run(...command);
    if (r.code !== 0) throw new Error(`docker compose ${command.join(' ')}\n${r.all.slice(-6000)}\n${(await run('logs', '--tail', '40')).all.slice(-12_000)}`);
    return r.out;
  };
  return {
    name: env.COMPOSE_PROJECT_NAME, run, must,
    up: () => must('up', '-d', '--wait', '--wait-timeout', '240'),
    logs: async service => (await run('logs', '--no-log-prefix', service)).all,
    end: () => run('down', '-v', '--remove-orphans', '--timeout', '5'),
  };
}

/** Chromium, from the GUI: this folder has no dependency of its own. */
export const browser = () => createRequire(join(ROOT, 'apps/gui/package.json'))('playwright-core').chromium.launch();

/** Goes in through the page of Keycloak, in a clean browser. */
export async function enter(chromium, url, user) {
  const context = await chromium.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 900 } });
  context.setDefaultTimeout(20_000);
  context.on('requestfailed', r => console.log(`${r.method()} ${r.url().split('?')[0]}: ${r.failure()?.errorText}`));
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole('link', { name: 'Entrar com o login da empresa' }).click();
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(`${user}-exemplo`);
  await page.locator('#kc-login').click();
  await page.waitForURL(`${url}/`);
  await page.getByRole('button', { name: 'Sair' }).waitFor();
  const get = path => page.evaluate(p => fetch(p).then(r => r.json()), path);
  return {
    context, page, get,
    can: async () => Object.fromEntries((await get('/api/bases')).map(b => [b.id, b.can.join(' ')])),
    /** Changes to another base, by its name. */
    open: name => page.getByLabel('Base', { exact: true }).selectOption({ label: name }),
    /** Plans a component by the screen; `apply` is the last click. */
    async create(name) {
      const card = page.getByRole('dialog');
      await page.getByTestId('topbar').getByRole('button', { name: 'Novo', exact: true }).click();
      await card.getByLabel('Camada').selectOption('application');
      await card.getByText('Componente de aplicação', { exact: true }).click();
      await card.getByLabel('Nome').fill(name);
      await card.getByRole('button', { name: 'Criar', exact: true }).click();
      await card.waitFor({ state: 'detached' });
      await page.getByRole('heading', { name }).waitFor(); // the panel of the right is its card by now
      await page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name: /Mudanças/ }).click();
      await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
      return { apply: () => card.getByRole('button', { name: 'Confirmar e aplicar' }).click(), done: () => card.getByRole('button', { name: 'Fechar' }).click() };
    },
  };
}

// The entry of the worker of one base: what it does is in base-jobs.ts.
import { parentPort, workerData } from 'node:worker_threads';
import { serveBase } from './base-jobs.ts';
import type { WorkerData } from './base-jobs.ts';

const data = workerData as WorkerData;
const { place } = data;
let connector: ReturnType<typeof import('./database/connector.ts').postgresConnector> | undefined;
if ('at' in place) { // the driver is only loaded by who uses it
  const [{ openDatabase }, { postgresConnector }] = await Promise.all([import('./database/connect.ts'), import('./database/connector.ts')]);
  const { findMs, ...times } = place.times ?? {};
  connector = postgresConnector({ db: openDatabase(place.connection, { ...times, name: place.at.database }), base: place.at.base, ...(findMs === undefined ? {} : { findMs }) });
}
serveBase(parentPort!, data, { connector });

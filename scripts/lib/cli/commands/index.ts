// The commands, in the order of the help (../help.ts).
import type { Command } from '../command.ts';
import { command as plan } from './plan.ts';
import { command as show } from './show.ts';
import { command as scan } from './scan.ts';
import { command as init } from './init.ts';
import { command as apply } from './apply.ts';
import { command as doc } from './doc.ts';
import { command as build } from './build.ts';
import { command as migrate } from './migrate.ts';
import { command as remote } from './remote.ts';
import { command as store } from './store.ts';
import { command as views } from './views.ts';
import { command as query } from './query.ts';
import { command as resolve } from './resolve.ts';
import { command as render } from './render.ts';
import { command as deliver } from './deliver.ts';
import { command as validate } from './validate.ts';
import { command as check } from './check.ts';
import { command as extract } from './extract.ts';
import { command as serve } from './serve.ts';
import { command as loginCheck } from './login-check.ts';
import { command as db } from './db.ts';
import { command as backup } from './backup.ts';
import { command as restore } from './restore.ts';
import { command as merge } from './merge.ts';

export const COMMANDS: readonly Command[] = [
  plan, show, scan, init, apply, doc, build, migrate, remote, store,
  views, query, resolve, render, deliver, validate, check, extract, serve, loginCheck, db, backup, restore, merge,
];

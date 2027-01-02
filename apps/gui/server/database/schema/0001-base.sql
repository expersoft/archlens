-- archlens: compatible=false
-- The bases, one row for each object. `data` is what the base has; the other columns are taken from it, to look for. It is
-- json and not jsonb: jsonb reorders the keys, and the properties of an element would come back in another order.
-- `counts`: how many rows each table has of it, left by each write; a base restored by halves does not match, and is not read.
-- Every key and index starts by org_id, and every table answers only for the organization declared in the transaction.

create table archlens.base (
  org_id text not null, id text not null,
  name text, version text, seq bigint not null, apply_id uuid not null,
  manifest json, outputs json, updated_at timestamptz not null default now(),
  counts json not null default '{"element":0,"relationship":0,"view":0,"doc":0,"note":0,"round":0}',
  primary key (org_id, id)
);

create table archlens.element (
  org_id text not null, base_id text not null, id text not null,
  position integer not null, type text, name text, parent_id text, group_id text, status text, version text, data json not null,
  primary key (org_id, base_id, id),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);

create table archlens.relationship (
  org_id text not null, base_id text not null, id text not null,
  position integer not null, type text, from_id text, to_id text, status text, version text, data json not null,
  primary key (org_id, base_id, id),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);
create index relationship_from on archlens.relationship (org_id, base_id, from_id);
create index relationship_to on archlens.relationship (org_id, base_id, to_id);

create table archlens.view (
  org_id text not null, base_id text not null, key text not null,
  position integer not null, version text, data json not null,
  primary key (org_id, base_id, key),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);

create table archlens.doc (
  org_id text not null, base_id text not null, element_id text not null,
  version text, text text not null,
  primary key (org_id, base_id, element_id),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);

create table archlens.note (
  org_id text not null, base_id text not null, name text not null,
  version text, text text not null,
  primary key (org_id, base_id, name),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);

create table archlens.round (
  org_id text not null, base_id text not null, position integer not null,
  id text, date text, author text, summary text, data json not null,
  primary key (org_id, base_id, position),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);

-- What each write changed, object by object. Nothing is removed from it.
create table archlens.change (
  org_id text not null, base_id text not null, seq bigint not null, ref text not null,
  apply_id uuid not null, round_id text, at timestamptz not null default now(), author text, op text not null, before json, after json,
  primary key (org_id, base_id, seq, ref),
  foreign key (org_id, base_id) references archlens.base (org_id, id) on delete cascade
);
create index change_apply on archlens.change (org_id, base_id, apply_id);

-- After a transaction the setting is '', not null: both are "no organization", and then no row is anybody's.
do $$
declare t text;
begin
  foreach t in array array['base', 'element', 'relationship', 'view', 'doc', 'note', 'round', 'change'] loop
    execute format('alter table archlens.%I enable row level security', t);
    execute format('alter table archlens.%I force row level security', t);
    execute format($p$create policy organization on archlens.%I using (org_id = nullif(current_setting('app.org_id', true), '')) with check (org_id = nullif(current_setting('app.org_id', true), ''))$p$, t);
  end loop;
end $$;

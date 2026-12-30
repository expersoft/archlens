import { useEffect, useMemo, useRef, useState } from 'react';
import { getInfo, logout, type Capability, type FindHit, type Info, type Me, type Quota, type ViewData, type ViewSpec, type ViewSummary } from './api';
import type { AlertAction } from './AlertBadge';
import { alertActions } from './alertActions';
import { ArchTree } from './ArchTree';
import { send } from './bridge';
import { useNarrow } from './card';
import { Center } from './center/Center';
import { useBigView } from './center/useBigView';
import { useBridge, useSelection } from './center/useBridge';
import { CHANGE, isChange } from './changeView';
import { Chat } from './chat/Chat';
import { screenOf, useTalk } from './chat/useTalk';
import { ContextMenu } from './ContextMenu';
import { useEditor } from './edit/useEditor';
import { History } from './History';
import { CloseIcon, PinIcon } from './icons';
import { go } from './login/go';
import { NoAccess } from './login/LoginPage';
import { IncompleteNotice } from './login/SessionNotice';
import { tell as tellTabs } from './login/tabs';
import { currentFor } from './nav/useNavigation';
import { TRIMMED } from './plan/draftStore';
import { LOCKED_SAVE, LOCKED_VIEW, type Lock } from './plan/lock';
import { QuotaNotice } from './QuotaNotice';
import { ChangesPanel, download, TOO_BIG } from './right/ChangesPanel';
import { DetailsPane } from './right/DetailsPane';
import { RightPanel } from './right/RightPanel';
import { useCharts } from './right/useCharts';
import { useEditing } from './right/useEditing';
import { useOpenEdit } from './right/useOpenEdit';
import { useRight, type RightTab } from './right/useRight';
import { looksLikeQuestion } from './search';
import { Shell } from './Shell';
import type { Shown } from './shown';
import { useDiagramTheme, useTheme } from './theme';
import { useBases } from './useBases';
import { useDelayed } from './useDelayed';
import { useWorkspace } from './useWorkspace';
import { ViewsTab } from './ViewsTab';

const NOBODY = 'A busca por nome funciona. Para fazer perguntas em texto livre, quem administra precisa ligar um modelo de linguagem.';
const STILL_EDITS = 'As mudanças feitas pela tela continuam valendo.';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App({ user }: { user?: Me }) {
  const [theme, setTheme] = useTheme();
  const [diagramTheme, setDiagramTheme] = useDiagramTheme(theme);
  const { bases, none: noBase, base, shown: shownBase, status, open: openBase, info: baseInfo } = useBases();
  /** Null: not known yet. */
  const [info, setInfo] = useState<Partial<Info> | null>(null);
  const [quota, setQuota] = useState<Quota>();
  const [presenting, setPresenting] = useState(false);
  const [viewsRequest, setViewsRequest] = useState(0);
  const [treeRequest, setTreeRequest] = useState(0);
  /** The folder the tree is to show; `n` only grows, from one base to another too. */
  const [reveal, setReveal] = useState<{ key: string; n: number } | undefined>(undefined);
  const revealSeq = useRef(0);
  /** What the search found, when more than one; good only for the version it was asked of. */
  const [hits, setHits] = useState<{ stamp: string; list: FindHit[] } | null>(null);
  const edit = useOpenEdit();
  const { dirty } = edit;

  useEffect(() => {
    let dead = false;
    getInfo().then((i) => { if (!dead) { setInfo(i); if (i.quota) setQuota(i.quota); } }).catch(() => { if (!dead) setInfo({}); }); // without it, nobody answers
    return () => { dead = true; };
  }, []);
  useEffect(() => {
    const on = () => setPresenting(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const brandName = info?.brand?.name;
  useEffect(() => { document.title = brandName ? `${brandName} · archlens` : 'archlens'; }, [brandName]);

  // With login, a base not known yet offers nothing; without it, everything.
  const may = (c: Capability) => baseInfo?.can?.includes(c) ?? !user;
  const mayAsk = may('perguntar');
  const askEnabled = info?.ask?.enabled === true && mayAsk;
  const canPlan = info?.plan?.enabled === true && may('planejar') && baseInfo?.plan?.ok !== false;
  /** Asking for changes in the conversation takes a model; editing on screen does not. */
  const canTalkPlan = canPlan && info?.plan?.enabled === true && info.plan.chat !== false;

  /**
   * Before leaving the element, the version or the base: a text not confirmed asks first. While it is being written nothing
   * leaves it: a failure must show on the editor that still holds the text.
   */
  const leave = () => {
    if (!dirty.current) return true;
    if (ws.drafted?.lock === 'save') { ws.nav.say(LOCKED_SAVE); return false; }
    if (!edit.agreed()) return false;
    edit.close();
    return true;
  };

  const sel = useSelection();
  const { selected } = sel;
  const ws = useWorkspace({ base, canPlan, selected, select: sel.select, leave, quota: setQuota });
  const { nav, source, catalog, session, drafted, owner, changes, read, moving } = ws;
  const { hist, step, last, view, notation, notice, say } = nav;
  sel.now.current.step = step;
  const big = useBigView({ nav, source });
  const loading = hist.pending !== null;
  const { menu, closeMenu, onEvent, matrix } = useBridge({ sel, nav, source, busy: loading || moving, leave, onKey: (k) => editor.onKey(k) });

  const narrow = useNarrow();
  const tabs: RightTab[] = ['details', ...(mayAsk ? ['chat' as const] : []), ...(session ? ['changes' as const] : [])];
  const right = useRight(tabs);

  // what the version now on screen does not have is no longer chosen
  const known = useRef(catalog);
  /** Chosen still, only for the text in its editor. */
  const gone = useRef<string | null>(null);
  const has = (c: typeof catalog) => !!c?.elements.some((e) => e.id === selected);
  const lost = !!selected && !has(catalog) && known.current?.id === catalog?.id && has(known.current);
  /** Who is on their way out is not asked about any more. */
  const present = lost && !dirty.current ? null : selected;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another catalog decides it
  useEffect(() => {
    known.current = catalog;
    if (has(catalog)) gone.current = null;
    else if (lost) { if (dirty.current) gone.current = selected; else sel.choose(null); }
  }, [catalog]);
  const onDirty = (who: 'pane' | 'card') => (d: boolean) => {
    edit.hold(who, d);
    if (dirty.current || !gone.current) return;
    if (gone.current === selected) sel.choose(null);
    gone.current = null;
  };

  /** A click in the tree, in Mudanças or in an answer: its card, without changing the diagram. False: the person stayed in the edit. */
  const selectOnly = (id: string) => {
    if (!source || (id !== selected && !leave())) return false;
    sel.select(id, false, true);
    return true;
  };
  const showDetails = (id: string) => { if (selectOnly(id)) right.show('details'); };
  const clearSelection = () => {
    if (!leave()) return;
    sel.choose(null);
    sel.tell(null);
    // the × goes away with the card: the keyboard stays on the diagram, not on the page
    if (sel.frame.current) sel.frame.current.focus(); else big.focusTitle();
  };
  const pickElement = (id: string) => { if (nav.pick(id)) setHits(null); };
  const openMain = (id: string, kind?: 'Visão') => { if (selectOnly(id)) nav.openMain(id, kind); };
  const openCut = (ids: string[], of?: ViewSummary) => { sel.setFromTree(false); nav.openCut(ids, of); };
  const showViews = (s: Shown) => {
    if (s !== ws.showing && (s === 'saved' || ws.showing === 'saved')) {
      if (!leave()) return;
      edit.close();
    }
    ws.show(s);
  };
  /** What Mudanças opens is of the draft. */
  const withDraft = (then: () => void) => { ws.toDraft().then(then, () => { /* the screen says why */ }); };
  const openOfDraft = (spec: ViewSpec, title: string) => withDraft(() => nav.openSpec(spec, title, { kind: isChange(spec) ? 'Mudança' : 'Visão' }));

  const { chat, conversation } = useTalk({
    base, owner, asking: askEnabled && !!info && !canTalkPlan, maxHistory: (info?.ask?.enabled ? info.ask.maxHistory : undefined) ?? 4,
    catalog, at: () => ({ moved: nav.moved(), selected }), quota: setQuota,
    onReply: ({ view: v, element }, question, { moved, selected: had }) => {
      if (v) ws.openLater({ spec: v.spec, label: question || v.title, kind: 'Pergunta', moved });
      else if (element && !dirty.current && moved === nav.moved() && had === selected) showDetails(element.id);
    },
  });
  const ask = (q: string) => {
    if (drafted?.lock === 'save') { say(LOCKED_SAVE); return; }
    right.show('chat');
    conversation?.send({ message: q, screen: screenOf(nav, source, selected) }, q);
  };
  const onSearch = (q: string) => {
    if (!source) return;
    say(null);
    if (askEnabled && looksLikeQuestion(q)) { ask(q); return; }
    // what the person did since (another view, another base) wins over the search
    const moved = nav.moved(), { stamp } = source;
    const live = () => moved === nav.moved() && now.current.stamp === stamp;
    source.find(q).then((r) => {
      if (!live()) return;
      if (r.length === 1) { pickElement(r[0].id); return; }
      setHits(r.length ? { stamp, list: r } : null);
      if (r.length) setTreeRequest((n) => n + 1);
      else if (askEnabled) ask(q);
      else say(`nada encontrado para "${q}"`);
    }).catch((e: unknown) => { if (live()) say(errMsg(e)); });
  };
  const now = useRef({ base, bases, stamp: source?.stamp });
  now.current = { base, bases, stamp: source?.stamp };

  const saving = drafted?.lock === 'save';
  useEffect(() => { if (!saving) say((n) => (n === LOCKED_SAVE ? null : n)); }, [saving, say]);

  const editing = useEditing(session, edit, (id) => now.current.base === id, (id) => now.current.bases.find((x) => x.id === id)?.name ?? id, say);

  const onBase = (id: string) => {
    if (id === base || (drafted?.lock !== 'save' && !leave()) || !editor.mayGo()) return;
    edit.close();
    closeMenu();
    ws.reset();
    sel.choose(null);
    setReveal(undefined);
    setHits(null);
    openBase(id);
  };
  const onLogout = () => {
    if (!leave() || !editor.mayGo()) return;
    logout().then((r) => { tellTabs({ user: null }); go(r.url); }, (e: unknown) => say(`Não consegui sair: ${errMsg(e)}`));
  };

  const charts = useCharts(source, present, currentFor(step, last));
  // the notice of the wait only shows after ~300 ms; what it locks is locked at once
  const waiting = useDelayed(loading || moving);
  const progress = !waiting ? null : loading ? { label: hist.pendingLabel ?? 'visão', onCancel: nav.cancel } : { label: view?.title ?? catalog?.name ?? 'base' };
  const problem = ws.error && (catalog ? `A lista de elementos e visões não foi atualizada: ${ws.error}` : ws.error);
  const shownStatus = hist.error ?? notice ?? problem ?? (catalog ? '' : status);
  const viewData = (step && !step.failed ? view?.data ?? null : null) as ViewData | null;
  const viewNode = selected ? viewData?.nodes?.[selected] ?? null : null;
  // a unit of the view: the box of the map or the frame
  const asUnit = !!selected && !!((view?.summary && viewNode) || viewData?.frames?.[selected] || viewData?.boundaries?.includes(selected));
  const nest = view?.summary ? null : view?.nest ?? null;
  const noPair = !!step?.pair && !step.pair[notation === 'c4' ? 'archimate' : 'c4'];
  const alerts: AlertAction[] = source && view ? alertActions({
    spec: view.spec, nest, notation, pair: step?.pair, selected: view.summary ? null : selected, selectedName: selected ? nav.nameOf(selected) : '',
    layers: view.summary ? [] : [...new Set(Object.values(viewData?.nodes ?? {}).map((n) => n.layer).filter((l): l is string => !!l))],
    layerOf: (id) => catalog?.elements.find((e) => e.id === id)?.layer,
    nestAll: nav.nestAll, runSpec: (sp, label, pair) => nav.openSpec(sp, label, { matrix: false, pair }),
  }) : [];

  const lock: Lock = drafted?.lock || (moving ? 'view' : false);
  /** What is being edited also waits for a view that is loading. */
  const editLock: Lock = lock || (loading ? 'view' : false);
  /** The conversation opened with a text for the person to finish. */
  const [written, setWritten] = useState({ text: '', n: 0 });
  const overMap = (!!view?.summary || big.listOpen) && !hist.home;
  const draft = drafted?.draft ?? null;
  const editor = useEditor({
    sel, session: editing, toDraft: ws.toDraft, catalog, list: read.list, step, notation, presenting, lock: drafted?.lock, opening: editLock,
    covered: narrow && right.open, drawn: !!view && !step?.failed && !hist.home && !overMap && !matrix, home: hist.home, leave, dirty, onDirty: onDirty('card'), say, onElement: showDetails, onDetails: () => right.show('details'),
  });
  edit.closeCard.current = editor.close;
  const { made } = editor;
  if (user && noBase) return <NoAccess user={user} problem={notice} onLogout={onLogout} />;

  const pinned = right.open;
  const pinLabel = pinned ? 'Soltar o cartão' : 'Fixar o cartão ao lado';
  const planOff = may('planejar') && !canTalkPlan && info ? baseInfo?.plan?.reason ?? info.plan?.reason : undefined;
  const reason = info?.ask?.enabled === false ? info.ask.reason : undefined;

  const details = source && (
    <DetailsPane
      key={`${source.base}:${edit.epoch}`}
      source={source} id={present} session={editing} lock={editLock} toDraft={ws.toDraft}
      change={read.list?.find((c) => c.kind === 'element' && c.id === selected)?.sign ?? (read.list?.some((c) => c.kind === 'doc' && c.id === selected) ? '~' : undefined)}
      onDirty={onDirty('pane')} onOpen={editor.open} card={editor.inPane}
      details={{
        viewNode, viewEdges: viewData?.edges ?? [],
        // a unit is in the view without being a node of it, and the home page has no view: neither "in this view" nor "not in it"
        inView: asUnit || !view ? undefined : !!viewNode,
        charts: charts && selected ? { actions: charts, onOpen: (a) => nav.openChart(a, selected, charts) } : undefined,
        headerActions: (
          <>
            <button type="button" className="icon" aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} onClick={() => (pinned ? right.close() : right.show('details'))}><PinIcon /></button>
            {selected && <button type="button" className="icon" aria-label="Fechar o cartão" title="Fechar o cartão (Esc no diagrama)" onClick={clearSelection}><CloseIcon /></button>}
          </>
        ),
        onPick: pickElement,
        onSelectInView: (id) => { if (leave()) sel.select(id); },
        onGlossary: () => send(sel.frame.current, { type: 'act', act: 'glossary' }),
      }}
    />
  );
  const talk = (
    <Chat
      key={source?.base}
      chat={chat} conversation={conversation ?? { send() {}, choose() {}, cancel() {}, clear() {} }}
      screen={() => screenOf(nav, source, selected)} visible={right.open && right.tab === 'chat' && !presenting}
      onOpenView={(v, m) => nav.openSpec(v.spec, v.title, { kind: m.suggested?.includes(v) ? 'Visão' : 'Pergunta' })}
      onOpenElement={showDetails}
      onRefresh={owner ? () => void owner.applying.refresh() : undefined}
      off={askEnabled || canTalkPlan ? undefined : `${NOBODY}${reason ? ` (${reason})` : ''}${canPlan ? ` ${STILL_EDITS}` : ''}`}
      planOff={askEnabled ? planOff : undefined}
      canPlan={canTalkPlan} locked={drafted?.lock} written={written.n ? written : undefined}
      repo={draft?.repo as { url: string } | null | undefined}
      notice={(
        <>
          <QuotaNotice quota={quota} />
          {drafted?.stored === 'too-big' ? (
            <div className="warn plan-notice" role="alert"><span>{TOO_BIG}</span> <button type="button" onClick={() => { if (draft) download(session!.base, draft); }}>Salvar rascunho</button></div>
          ) : drafted?.stored === 'chat-trimmed' ? <div className="warn plan-notice" role="status">{TRIMMED}</div> : null}
        </>
      )}
    />
  );

  return (
    <Shell
      home={{ active: hist.home, onHome: () => { closeMenu(); nav.goHome(); } }}
      create={editor.create} theme={theme} onThemeChange={setTheme} brand={info?.brand} presenting={presenting}
      status={shownStatus} progress={progress}
      notation={notation} onNotation={view && !step?.failed && !loading && !moving && !noPair ? nav.setNotation : undefined}
      notationHint={loading || moving ? LOCKED_VIEW : !view ? 'Abra uma visão para escolher a notação' : noPair ? step?.pair?.noC4 ?? 'Nenhum sistema nem pessoa cruza: não há o que mostrar em C4' : undefined}
      bases={bases} base={shownBase} onBase={onBase} user={user} onLogout={onLogout} notice={user?.incomplete && <IncompleteNotice />}
      onSearch={source ? onSearch : undefined} askEnabled={askEnabled}
      viewsRequest={viewsRequest} treeRequest={treeRequest} onToggleRight={() => right.toggle()}
      leftContent={{
        tree: catalog && (
          <ArchTree
            catalog={catalog} selected={selected} reveal={reveal} onSelect={selectOnly} onOpen={openMain} onOpenFolder={nav.openFolder} edit={editor.tree} onEdit={(id, k) => editor.open(k === 'F2' ? 'edit' : 'remove', id)}
            onCross={nav.openCrossing} onMarks={nav.clearCross} crossNote={nav.crossNote}
            hits={hits && hits.stamp === source?.stamp ? hits.list : undefined} onHit={pickElement} onClearHits={() => setHits(null)}
          />
        ),
        views: catalog && <ViewsTab catalog={catalog} activeTitle={view?.title} onOpenView={(spec, label) => nav.openSpec(spec, label)} />,
        history: <History steps={hist.steps} cur={hist.home ? -1 : hist.cur} onGo={nav.goStep} />,
      }}
      rightContent={(
        <RightPanel
          tabs={tabs} right={right} overlay={narrow} hidden={presenting} card={!!selected && (!overMap || sel.fromTree)}
          changes={read.list?.length} selected={selected ? { id: selected, name: nav.nameOf(selected) } : null}
          panes={{
            details, chat: talk,
            changes: session && owner && editing && (
              <ChangesPanel key={session.base} base={session.base} session={editing} applying={owner.applying} result={read.result} error={ws.blocked ?? read.error} lock={lock}
                mayApply={may('aplicar')} selected={selected} onPick={(id) => { if (id === selected || leave()) withDraft(() => showDetails(id)); }} mayUncreate={editor.mayUncreate} onOpenView={openOfDraft} />
            ),
          }}
        />
      )}
    >
      <Center
        nav={nav} source={source} catalog={catalog} big={big} shown={ws.showing} changes={changes} busy={moving} blocked={ws.blocked}
        onShown={showViews} leftOut={editor.making ? 0 : read.leftOut} onSeeChange={() => openOfDraft(CHANGE, CHANGE.title)} onCloseLeftOut={read.dismiss}
        status={shownStatus} theme={diagramTheme} onTheme={setDiagramTheme} frame={sel.frame} onEvent={onEvent} onCut={openCut} onMap={() => sel.setFromTree(false)}
        overlay={editor.layer}
        made={made && {
          name: made.name, onClose: editor.forgetMade,
          onAsk: canTalkPlan ? () => { editor.forgetMade(); setWritten((w) => ({ text: `Ligue ${made.name} a `, n: w.n + 1 })); right.show('chat'); } : undefined,
        }}
        alertActions={alerts} canPresent={() => true} presenting={presenting}
        home={{
          askEnabled, onAsk: ask, onSearch, onOpenUnit: (id) => openMain(id, 'Visão'), onAllViews: () => setViewsRequest((n) => n + 1),
          onFolder: (key) => { setReveal({ key, n: ++revealSeq.current }); setTreeRequest((n) => n + 1); },
        }}
      />
      {menu && <ContextMenu at={menu.at} title={menu.title} items={menu.items} onPick={(a) => nav.openAction(a, menu.id, 'Menu')} onClose={closeMenu} nest={nest} nodeId={menu.id} onNest={nav.nestOne} edits={editor.menu(menu.id)} />}
    </Shell>
  );
}

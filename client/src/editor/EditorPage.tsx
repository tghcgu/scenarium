// シナリオエディター
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Asset, Phase, PhaseKind, Scenario } from '../../../shared/scenario';
import { createPhase, findAsset, newId, PHASE_KIND_LABEL, PHASE_KIND_TAG } from '../../../shared/scenario';
import { review as lint } from '../../../shared/review';
import { APP_NAME } from '../../../shared/brand';
import { ProjectTools, Translations } from './ProjectTools';
import { LANGUAGES, type Language } from '../../../shared/texts';
import { ApiError, api } from '../lib/api';
import { cx, download } from '../lib/util';
import { Logo, UserChip } from '../pages/Home';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { EdContext, type EditorCtx, type UpdateOpts } from './context';
import { PhaseEditor } from './PhaseEditor';
import { AddPresentation } from './PresentationEditor';
import { VotesEditor } from './VoteEditor';
import { AssetsEditor, CharactersEditor, CutinsEditor, HandoutsEditor, HudEditor, ItemsEditor, LocationsEditor, MetaEditor, VariablesEditor } from './sections';

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

function nextLabel(sc: Scenario, p: Phase): string {
  const name = (id: string) => sc.phases.find((x) => x.id === id)?.name ?? '？';
  switch (p.next.type) {
    case 'next':
      return '一つ下へ';
    case 'goto':
      return name(p.next.phase);
    case 'branch':
      return `分岐${p.next.branches.length}＋その他`;
    case 'end':
      return '終わり';
  }
}


function NoPermission({ id, message }: { id: string; message: string }) {
  return (
    <div className="join-page">
      <div className="card join-card">
        <h2>このシナリオは編集できません</h2>
        <p className="muted small">{message}</p>
        <div className="row">
          <button
            className="btn btn-primary"
            onClick={async () => {
              try {
                const r = await api<{ id: string }>('POST', `/api/scenarios/${id}/duplicate`);
                location.href = `/edit/${r.id}`;
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          >
            複製して自分のシナリオとして編集
          </button>
          <a className="btn" href="/">
            トップへ
          </a>
        </div>
      </div>
    </div>
  );
}

function HistoryModal({ id, onClose, restore, saveNow }: { id: string; onClose: () => void; restore: (ts: number) => Promise<void>; saveNow: () => Promise<boolean> }) {
  const [list, setList] = useState<{ ts: number; label?: string; title: string }[] | null>(null);
  const [label, setLabel] = useState('');
  const load = useCallback(() => {
    api<{ ts: number; label?: string; title: string }[]>('GET', `/api/scenarios/${id}/history`)
      .then(setList)
      .catch((e) => toast(e.message, 'error'));
  }, [id]);
  useEffect(load, [load]);
  return (
    <Modal open onClose={onClose} title="保存履歴">
      <div className="row row-nowrap mb">
        <input className="input grow" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="メモ（例：テストプレイ前）" />
        <button
          className="btn btn-primary"
          onClick={async () => {
            if (!(await saveNow())) return;
            try { await api('POST', `/api/scenarios/${id}/snapshot`, { label }); }
            catch (e) { toast((e as Error).message, 'error'); return; }
            setLabel('');
            toast('今の状態を履歴に残しました', 'success');
            load();
          }}
        >
          今の状態を残す
        </button>
      </div>
      {!list ? (
        <div className="empty">読み込み中…</div>
      ) : !list.length ? (
        <div className="empty">まだ履歴はありません</div>
      ) : (
        list.map((h) => (
          <div key={h.ts} className="member-row">
            <span className="grow">
              <b>{new Date(h.ts).toLocaleString('ja-JP')}</b> <span className="muted small">{h.label}</span>
              <br />
              <span className="small faint">{h.title}</span>
            </span>
            <button
              className="btn btn-sm"
              onClick={async () => {
                if (!confirm('この時点の内容に戻しますか？（今の内容も履歴に残ります）')) return;
                try {
                  if (!(await saveNow())) return;
                  await restore(h.ts);
                  toast('復元しました', 'success');
                  onClose();
                } catch (e) {
                  toast((e as Error).message, 'error');
                }
              }}
            >
              この時点に戻す
            </button>
          </div>
        ))
      )}
    </Modal>
  );
}

type EditorData = { scenario: Scenario; assetUrls: Record<string, string>; visibility: 'private' | 'public'; mine: boolean };

export function EditorPage({ id }: { id: string }) {
  const [owner, setOwner] = useState(false);
  const [language,setLanguage] = useState<Language>('en');
  const [testLang,setTestLang] = useState('');
  const revision = useRef(0);
  const writes = useRef(Promise.resolve());
  const pending = useRef(0);
  const enqueue = useCallback(<T,>(fn: () => Promise<T>) => {
    pending.current++;
    const task = writes.current.then(fn).finally(() => { pending.current--; });
    writes.current = task.then(() => {}, () => {});
    return task;
  }, []);
  const [sc, setSc] = useState<Scenario | null>(null);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');
  const [section, setSection] = useState<string>(() => decodeURIComponent(location.hash.slice(1)) || 'meta');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [, rerender] = useState(0);
  const scRef = useRef<Scenario | null>(null);
  const past = useRef<Scenario[]>([]);
  const future = useRef<Scenario[]>([]);
  const lastKey = useRef<{ key: string; t: number } | null>(null);
  const dragFrom = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const accept = useCallback((r: Pick<EditorData, 'scenario' | 'assetUrls'>) => {
    revision.current = r.scenario.updatedAt!;
    scRef.current = r.scenario;
    setSc(r.scenario);
    setAssetUrls(r.assetUrls);
    setSaveState('saved');
    setSaveError(null);
    document.title = `${r.scenario.meta.title} - エディター | ${APP_NAME}`;
  }, []);

  useEffect(() => {
    if (saveState !== 'saved' || historyOpen) return;
    let disposed = false;
    let busy = false;
    const sync = async () => {
      if (busy || pending.current || (document.hidden && scRef.current)) return;
      const before = scRef.current;
      const version = revision.current;
      busy = true;
      try {
        const r = await api<EditorData & { unchanged?: boolean }>('GET', `/api/scenarios/${id}`, undefined, { 'if-none-match': String(version) });
        if (disposed || pending.current || revision.current !== version || scRef.current !== before) return;
        setVisibility(r.visibility);
        if (r.unchanged) return;
        setError(null);
        setOwner(r.mine);
        past.current = [];
        future.current = [];
        lastKey.current = null;
        accept(r);
        if (before) toast('他の画面で保存された変更を反映しました');
      } catch (e) {
        if (!disposed && (!before || (e instanceof ApiError && [403,404].includes(e.status))))
          setError(e instanceof ApiError ? e : new ApiError(0, String(e), null));
      } finally { busy = false; }
    };
    if (!scRef.current) void sync();
    const timer = setInterval(sync, 5000);
    return () => { disposed = true; clearInterval(timer); };
  }, [id, saveState, historyOpen, accept]);

  useEffect(() => {
    history.replaceState(null, '', `#${encodeURIComponent(section)}`);
    setMenuOpen(false);
  }, [section]);
  useEffect(() => {
    const onHash = () => setSection(decodeURIComponent(location.hash.slice(1)) || 'meta');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const update = useCallback((fn: (d: Scenario) => void, opts: UpdateOpts = {}) => {
    const prev = scRef.current;
    if (!prev) return;
    const next = structuredClone(prev);
    fn(next);
    if (opts.history !== false) {
      const now = Date.now();
      const same = opts.coalesce && lastKey.current && lastKey.current.key === opts.coalesce && now - lastKey.current.t < 1500;
      if (!same) {
        past.current.push(prev);
        if (past.current.length > 100) past.current.shift();
        future.current = [];
      }
      lastKey.current = opts.coalesce ? { key: opts.coalesce, t: now } : null;
    }
    scRef.current = next;
    setSc(next);
    setSaveState('dirty');
  }, []);

  const checkpoint = useCallback(() => {
    if (!scRef.current) return;
    past.current.push(scRef.current);
    future.current = [];
    lastKey.current = null;
  }, []);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev || !scRef.current) return;
    future.current.push(scRef.current);
    scRef.current = prev;
    setSc(prev);
    setSaveState('dirty');
    lastKey.current = null;
  }, []);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next || !scRef.current) return;
    past.current.push(scRef.current);
    scRef.current = next;
    setSc(next);
    setSaveState('dirty');
    lastKey.current = null;
  }, []);

  const saveNow = useCallback(() => enqueue(async (): Promise<boolean> => {
    const cur = scRef.current;
    if (!cur) return false;
    setSaveState('saving');
    try {
      const r = await api<{ updatedAt: number; assetUrls: Record<string, string> }>('PUT', `/api/scenarios/${id}`, { ...cur, updatedAt: revision.current });
      revision.current = r.updatedAt;
      setAssetUrls((u) => ({ ...u, ...r.assetUrls }));
      setSaveState((s) => (s === 'saving' && scRef.current === cur ? 'saved' : 'dirty'));
      setSaveError(null);
      return true;
    } catch (e) {
      setSaveState('error');
      setSaveError((e as Error).message);
      return false;
    }
  }), [id, enqueue]);

  // 自動保存
  useEffect(() => {
    if (saveState !== 'dirty') return;
    const t = setTimeout(() => void saveNow(), 1000);
    return () => clearTimeout(t);
  }, [sc, saveState, saveNow]);

  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (saveState !== 'saved') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [saveState]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        rerender((x) => x + 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        rerender((x) => x + 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveNow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, saveNow]);

  const upload = useCallback(
    (files: FileList | File[]) => enqueue(async (): Promise<Asset[]> => {
      const added: Asset[] = [];
      for (const f of Array.from(files)) {
        try {
          const r = await api<{ asset: Asset; url: string; updatedAt: number }>('POST', `/api/scenarios/${id}/assets`, f, {
            'if-match': String(revision.current),
            'x-filename': encodeURIComponent(f.name),
            'content-type': f.type || 'application/octet-stream',
          });
          revision.current = r.updatedAt;
          added.push(r.asset);
          setAssetUrls((u) => ({ ...u, [r.asset.id]: r.url }));
        } catch (e) {
          toast(`${f.name}：${(e as Error).message}`, 'error');
        }
      }
      if (added.length)
        update(
          (d) => {
            for (const a of added) if (!d.assets.some((x) => x.id === a.id)) d.assets.push(a);
          },
          { history: false },
        );
      return added;
    }),
    [id, update, enqueue],
  );

  const removeAsset = useCallback((assetId: string) => enqueue(async () => {
    const r = await api<{ updatedAt: number }>('DELETE', `/api/scenarios/${id}/assets/${assetId}`, undefined, { 'if-match': String(revision.current) });
    revision.current = r.updatedAt;
    update(d => { d.assets = d.assets.filter(a => a.id !== assetId); }, { history: false });
  }), [id, update, enqueue]);

  const test = useCallback(
    async (phaseId?: string, line?: number) => {
      const w = window.open('about:blank', '_blank');
      try {
        const r = await api<{ code: string }>('POST', `/api/scenarios/${id}/test`, { scenario: scRef.current, phaseId, line, language:testLang });
        const url = `/r/${r.code}`;
        if (w) w.location.href = url;
        else location.href = url;
      } catch (e) {
        w?.close();
        toast((e as Error).message, 'error');
      }
    },
    [id, testLang],
  );

  const assetUrl = useCallback(
    (ref?: string | null) => {
      if (!ref) return undefined;
      if (/^https?:\/\//.test(ref)) return ref;
      const a = findAsset(scRef.current?.assets ?? [], ref);
      return a ? assetUrls[a.id] : undefined;
    },
    [assetUrls],
  );

  const ctx: EditorCtx | null = useMemo(
    () => (sc ? { sc, update, checkpoint, assetUrl, upload, removeAsset, test, select: setSection } : null),
    [sc, update, checkpoint, assetUrl, upload, removeAsset, test],
  );
  const warnings = useMemo(() => (sc ? lint(sc) : {}), [sc]);

  if (error?.status === 403) return <NoPermission id={id} message={error.message} />;
  if (error)
    return (
      <div className="join-page">
        <div className="card join-card">
          <h2>シナリオを開けませんでした</h2>
          <p className="muted">{error.message}</p>
          <a className="btn" href="/">
            トップへ
          </a>
        </div>
      </div>
    );
  if (!sc || !ctx) return <div className="join-page empty">読み込み中…</div>;

  const addPhase = (kind: PhaseKind) => {
    const p = createPhase(kind);
    const curIdx = section.startsWith('phase:') ? sc.phases.findIndex((x) => `phase:${x.id}` === section) : -1;
    update((d) => d.phases.splice(curIdx >= 0 ? curIdx + 1 : d.phases.length, 0, p));
    setSection(`phase:${p.id}`);
  };
  const movePhase = (from: number, to: number) => {
    if (from === to) return;
    update((d) => {
      const [p] = d.phases.splice(from, 1);
      d.phases.splice(to, 0, p);
    });
  };
  const dupPhase = (i: number) => {
    const src = sc.phases[i];
    const copy: Phase = { ...structuredClone(src), id: newId('ph'), name: `${src.name}（コピー）` };
    if (copy.screen) copy.screen.elements = copy.screen.elements.map((el) => ({ ...el, id: newId('el') }));
    update((d) => d.phases.splice(i + 1, 0, copy));
    setSection(`phase:${copy.id}`);
  };
  const delPhase = (i: number) => {
    const p = sc.phases[i];
    if (!confirm(`フェーズ「${p.name}」を削除しますか？`)) return;
    update((d) => d.phases.splice(i, 1));
    const nb = sc.phases[i + 1] ?? sc.phases[i - 1];
    setSection(nb && nb.id !== p.id ? `phase:${nb.id}` : 'meta');
  };

  const exportJson = async (withAssets: boolean, zip = false) => {
    if (saveState !== 'saved' && !(await saveNow())) return;
    const res = await fetch(`/api/scenarios/${id}/export${withAssets ? '?assets=1' : ''}`, { credentials: 'same-origin' });
    if (!res.ok) return toast('書き出しに失敗しました', 'error');
    if (!zip) return download(`${sc.meta.title || id}${withAssets ? '_素材込み' : ''}.json`, await res.blob());
    try {
      const { packScenario } = await import('../lib/archive');
      download((sc.meta.title || id) + '.zip', packScenario(await res.json()));
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const importReplace = async (file: File) => {
    try {
      const { validateScenario } = await import('../../../core/schema');
      const raw = JSON.parse(await file.text());
      const result = validateScenario({ ...raw, id, assets:sc.assets });
      if (!result.ok) throw Error(result.errors.join('\n'));
      const json = result.scenario;
      if (!confirm('今のシナリオの内容を、このJSONの内容で置き換えます（素材は置き換わりません）。よろしいですか？')) return;
      if (!(await saveNow())) return;
      await api('POST', `/api/scenarios/${id}/snapshot`, {label:'JSON読込前'});
      update((d) => {
        const keepAssets = d.assets;
        const keepId = d.id;
        for (const key of Object.keys(d)) Reflect.deleteProperty(d,key);
        Object.assign(d, json, { id: keepId, assets: keepAssets });
      });
      toast('読み込みました（元に戻す ↶ で取り消せます）', 'success');
    } catch (e) {
      toast(`読み込めませんでした：${(e as Error).message}`, 'error');
    }
  };

  const navItem = (key: string, label: string, count?: number) => (
    <button className={cx('ed-nav-item', section === key && 'active')} onClick={() => setSection(key)}>
      {label}
      {count != null && <span className="ed-nav-count">{count}</span>}
    </button>
  );

  const phaseId = section.startsWith('phase:') ? section.slice(6) : null;
  const totalWarn = Object.values(warnings).reduce((s, w) => s + w.length, 0);

  return (
    <EdContext.Provider value={ctx}>
      <div className={cx('editor', menuOpen && 'ed-menu-open')}>
        <header className="ed-top">
          <button className="btn btn-sm ed-nav-toggle" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? '閉じる' : '項目一覧'}</button>
          <Logo />
          <a className="ed-help" href="/guide" target="_blank" rel="noreferrer">使い方</a>
          <span className="ed-title ellipsis" style={{ maxWidth: 300 }}>
            {sc.meta.title || '（無題）'}
          </span>
          <span className="save-state" title={saveError ?? undefined}>
            <span className={cx('dot', saveState === 'saved' && 'dot-on')} style={saveState === 'error' ? { background: 'var(--danger)' } : undefined} />
            {saveState === 'saved' ? '保存済み' : saveState === 'saving' ? '保存中…' : saveState === 'dirty' ? '未保存' : '保存できません'}
          </span>
          {saveState === 'error' && <div className="ed-save-warning row">
          {saveError && (
            <span className="small" style={{ color: '#ff9a9a', whiteSpace: 'pre-line', maxWidth: 380 }}>
              {saveError.split('\n').slice(0, 3).join(' / ')}
            </span>
          )}
            <button className="btn btn-sm" onClick={() => download(sc.meta.title + '_手元の変更.json', new Blob([JSON.stringify(sc, null, 2)], { type: 'application/json' }))}>手元のJSONを保存</button>
            <button className="btn btn-sm" onClick={() => location.reload()}>最新版を開く</button>
          </div>}
          <button className="btn btn-sm ed-account-toggle" popoverTarget="ed-account">その他</button>
          <div popover="auto" id="ed-account" className="card">
            <UserChip />
            <a className="btn btn-sm mt" href="/guide" target="_blank" rel="noreferrer">使い方</a>
            <a className="btn btn-sm mt" href="/">トップに戻る</a>
          </div>
          <div className="ed-tools">
          <button className="icon-btn" title="元に戻す（Ctrl+Z）" disabled={!past.current.length} onClick={() => (undo(), rerender((x) => x + 1))}>
            ↶
          </button>
          <button className="icon-btn" title="やり直す（Ctrl+Y）" disabled={!future.current.length} onClick={() => (redo(), rerender((x) => x + 1))}>
            ↷
          </button>
          <button
            className={visibility === 'public' ? 'btn btn-sm btn-success' : 'btn btn-sm'}
            disabled={!owner}
            title="作品の一覧に公開するかを設定します。部屋作成キーは「共同制作・統計」で設定できます。"
            onClick={async () => {
              const next = visibility === 'public' ? 'private' : 'public';
              if (next === 'public' && !confirm('ログインした全員の一覧に表示します。部屋作成キーを設定していない場合、秘密を含む作品全体を複製できます。公開しますか？')) return;
              if (next === 'public' && saveState !== 'saved' && !(await saveNow())) return;
              try {
                await api('POST', `/api/scenarios/${id}/visibility`, { visibility: next });
                setVisibility(next);
                toast(next === 'public' ? '公開しました' : '非公開にしました', 'success');
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          >
            {visibility === 'public' ? '公開中' : '非公開'}
          </button>
          <select className="select select-sm ed-file-menu" value="" aria-label="ファイル" onChange={(e) => {
            switch (e.target.value) {
              case 'history': setHistoryOpen(true); break;
              case 'import': importRef.current?.click(); break;
              case 'json': void exportJson(false); break;
              case 'media': void exportJson(true); break;
              case 'zip': void exportJson(true, true); break;
            }
          }}>
            <option value="" disabled>ファイル</option>
            <option value="history">保存履歴</option>
            <option value="import">JSON読込</option>
            <optgroup label="書き出し">
              <option value="json">JSON書き出し</option>
              <option value="media">素材込みで書き出し</option>
              <option value="zip">素材付きZIP</option>
            </optgroup>
          </select>
          <input
            ref={importRef}
            type="file"
            hidden
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importReplace(f);
              e.target.value = '';
            }}
          />
          {Object.keys(sc.translations ?? {}).length > 0 && <select className="select select-sm" style={{width:'auto'}} aria-label="テスト言語" value={testLang} onChange={e => setTestLang(e.target.value)}>
            <option value="">原文</option>{Object.keys(sc.translations ?? {}).map(lang => <option key={lang} value={lang}>{LANGUAGES[lang as Language]}</option>)}
          </select>}
          <button className="btn btn-sm btn-primary ed-test" onClick={() => void test()} aria-label="テストプレイ">
            テスト<span>プレイ</span>
          </button>
          </div>
          <div className="ed-account-wide"><UserChip /></div>
        </header>
        <div className="ed-body">
          <nav className="ed-nav">
            {navItem('meta', 'シナリオの設定')}
            {navItem('check', '設定の確認・置換', totalWarn)}
            {navItem('team', '共同制作・統計')}
            {navItem('translations', '翻訳')}
            {navItem('chars', 'キャラクター', sc.characters.length)}
            {navItem('hos', 'HO（あとから配る）', (sc.handouts ?? []).length)}
            {navItem('items', '情報・アイテム', sc.items.length)}
            {navItem('locs', '場所', (sc.locations ?? []).length)}
            {navItem('hud', '共通ボタン')}
            {navItem('assets', '素材', sc.assets.length)}
            {navItem('vars', '変数・フラグ', sc.variables.length)}
            {navItem('cutins', 'カットイン', (sc.cutins ?? []).length)}
            {navItem('votes', '共通の投票', (sc.votes ?? []).length)}
            <div className="ed-nav-h">
              フェーズ（{sc.phases.length}）
              {totalWarn > 0 && (
                <span className="badge badge-yellow" style={{ marginLeft: 6 }} title="フェーズ名の横の「!」にマウスを乗せると内容が見られます">
                  要確認 {totalWarn}
                </span>
              )}
            </div>
            <AddPresentation phaseId={phaseId} />
            {sc.phases.map((p, i) => {
              const w = warnings[p.id];
              const active = phaseId === p.id;
              return (
                <div key={p.id}>
                  <button
                    className={cx('phase-item', active && 'active', dragOver === i && 'drag-over')}
                    draggable
                    onDragStart={() => (dragFrom.current = i)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(i);
                    }}
                    onDragLeave={() => setDragOver((x) => (x === i ? null : x))}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragFrom.current != null) movePhase(dragFrom.current, i);
                      dragFrom.current = null;
                      setDragOver(null);
                    }}
                    onClick={() => setSection(`phase:${p.id}`)}
                  >
                    <span className="phase-num">{String(i + 1).padStart(2, '0')}</span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <div className="phase-name ellipsis">
                        <span className="kind-tag">{PHASE_KIND_TAG[p.kind]}</span> {p.name}
                        {p.isEnding ? '（エンド）' : ''}
                      </div>
                      <div className="phase-sub ellipsis">
                        {PHASE_KIND_LABEL[p.kind]} → {nextLabel(sc, p)}
                        {p.timer ? ` ・${Math.round(p.timer / 60)}分` : ''}
                      </div>
                    </span>
                    {w && (
                      <span className="badge badge-yellow" title={w.join('\n')}>
                        !{w.length}
                      </span>
                    )}
                  </button>
                  {active && (
                    <div className="row" style={{ gap: 2, padding: '2px 0 6px 34px' }}>
                      <button className="icon-btn" title="上へ" disabled={i === 0} onClick={() => movePhase(i, i - 1)}>
                        ↑
                      </button>
                      <button className="icon-btn" title="下へ" disabled={i === sc.phases.length - 1} onClick={() => movePhase(i, i + 1)}>
                        ↓
                      </button>
                      <button className="icon-btn" title="複製" onClick={() => dupPhase(i)}>
                        複製
                      </button>
                      <button className="icon-btn" title="削除" onClick={() => delPhase(i)}>
                        削除
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <select
              className="select select-sm mt"
              value=""
              onChange={(e) => {
                if (e.target.value) addPhase(e.target.value as PhaseKind);
              }}
            >
              <option value="">＋ フェーズを追加…</option>
              {(Object.keys(PHASE_KIND_LABEL) as PhaseKind[]).map((k) => (
                <option key={k} value={k}>
                  {PHASE_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </nav>
          <main className="ed-main">
            {section === 'meta' && <MetaEditor />}
            {section === 'translations' && <Translations language={language} setLanguage={setLanguage} />}
            {(section === 'team' || section === 'check') && <ProjectTools team={section === 'team'} owner={owner} warnings={warnings} />}
            {section === 'chars' && <CharactersEditor />}
            {section === 'items' && <ItemsEditor />}
            {section === 'locs' && <LocationsEditor />}
            {section === 'hud' && <HudEditor />}
            {section === 'assets' && <AssetsEditor />}
            {section === 'vars' && <VariablesEditor />}
            {section === 'hos' && <HandoutsEditor />}
            {section === 'cutins' && <CutinsEditor />}
            {section === 'votes' && <VotesEditor />}
            {phaseId && (
              <>
                {warnings[phaseId] && (
                  <div className="notice notice-warn" style={{ margin: '14px 22px 0' }}>
                    {warnings[phaseId].slice(0, 6).map((w, i) => (
                      <div key={i}>・{w}</div>
                    ))}
                  </div>
                )}
                <PhaseEditor key={phaseId} phaseId={phaseId} />
              </>
            )}
          </main>
        </div>
        {historyOpen && (
          <HistoryModal
            id={id}
            saveNow={saveNow}
            onClose={() => setHistoryOpen(false)}
            restore={ts => enqueue(async () => {
              const r = await api<EditorData>('POST', `/api/scenarios/${id}/restore`, { ts }, { 'if-match': String(revision.current) });
              checkpoint();
              accept(r);
            })}
          />
        )}
      </div>
    </EdContext.Provider>
  );
}

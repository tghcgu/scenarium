import { useEffect, useRef, useState } from 'react';
import type { RoomListItem } from '../../../shared/protocol';
import type { ScenarioListItem, ScenarioTemplate } from '../../../shared/scenario';
import { api, logout } from '../lib/api';
import { useMe } from '../lib/auth';
import { CreateRoomModal, RecentRooms, ScenarioCard } from './RoomCreation';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { copyText } from '../lib/util';
import { GmRooms } from './GmRooms';

import { Logo, RoomCodeForm } from './Welcome';
export { Logo };

export function UserChip() {
  const me = useMe();
  return (
    <span className="row row-nowrap" style={{ gap: 8 }}>
      {me.user.avatar ? <img className="avatar" src={me.user.avatar} alt="" /> : <span className="avatar">{me.user.name.slice(0, 1)}</span>}
      <span className="small ellipsis" style={{ maxWidth: 160 }}>
        {me.user.name}
      </span>
      <button className="btn btn-sm btn-ghost" onClick={() => void logout()}>
        ログアウト
      </button>
    </span>
  );
}

export function Home() {
  const me = useMe();
  const [list, setList] = useState<ScenarioListItem[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [rooms, setRooms] = useState<RoomListItem[]>([]);
  const [creating, setCreating] = useState<ScenarioListItem | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    setLoadError('');
    api<ScenarioListItem[]>('GET', '/api/scenarios')
      .then(setList)
      .catch((e) => setLoadError((e as Error).message));
    api<RoomListItem[]>('GET', '/api/rooms')
      .then(setRooms)
      .catch(() => {});
  };
  useEffect(load, []);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('create');
    if (!id || !list) return;
    const sc = list.find(s => s.id === id);
    if (sc) setCreating(sc);
    else toast('この作品は見つかりません。非公開の場合は作者に参加URLをもらってください。', 'error');
    history.replaceState(null, '', '/');
  }, [list]);

  const startTest = async (id: string) => {
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api<{ code: string }>('POST', `/api/scenarios/${id}/test`, {});
      const url = `/r/${r.code}`;
      if (w) w.location.href = url;
      else location.href = url;
    } catch (e) {
      w?.close();
      toast((e as Error).message, 'error');
    }
  };

  const importJson = async (file: File) => {
    try {
      const { readScenario } = await import('../lib/archive');
      const json = await readScenario(file);
      const sc = await api<{ id: string; title: string }>('POST', '/api/scenarios/import', json);
      toast(`「${sc.title}」を読み込みました`, 'success');
      load();
    } catch (e) {
      toast(`読み込めませんでした：${(e as Error).message}`, 'error');
    }
  };

  const duplicate = async (sc: ScenarioListItem) => {
    try {
      const r = await api<{ id: string }>('POST', `/api/scenarios/${sc.id}/duplicate`);
      toast('複製しました。自分のシナリオとして編集できます', 'success');
      location.href = `/edit/${r.id}`;
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const remove = async (sc: ScenarioListItem) => {
    if (!confirm(`「${sc.title}」を削除します。元に戻せません。よろしいですか？`)) return;
    try {
      await api('DELETE', `/api/scenarios/${sc.id}`);
      toast('削除しました');
      load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const mine = (list ?? []).filter((s) => s.mine || s.shared);
  const others = (list ?? []).filter((s) => !s.mine && !s.shared);

  const card = (sc: ScenarioListItem) => (
    <ScenarioCard key={sc.id} sc={sc}>
      <button className="btn btn-primary btn-sm" onClick={() => setCreating(sc)}>
        部屋を作る
      </button>
      {sc.visibility === 'public' && <a className="btn btn-sm" href={`/solo/${sc.id}`}>1人用</a>}
      {sc.visibility === 'public' && sc.mine && (
        <button className="btn btn-sm" title="秘密を含む全データを読めるリンクです" onClick={async () => {
          try {
            const { key } = await api<{ key: string }>('GET', `/api/scenarios/${sc.id}/solo-key`);
            const link = `${location.origin}/solo/${sc.id}#${key}`;
            if (await copyText(link)) toast('1人用リンクをコピーしました。全員の秘密が見られるので、渡す相手にご注意ください。', 'success');
            else prompt('1人用リンク（全員の秘密を含みます）', link);
          } catch (e) { toast((e as Error).message, 'error'); }
        }}>1人用リンク</button>
      )}
      {sc.canEdit && (
        <>
          <a className="btn btn-sm" href={`/edit/${sc.id}`}>
            編集
          </a>
          <button className="btn btn-sm" onClick={() => startTest(sc.id)} title="自分がGMになり、全キャラを切り替えながら試せます">
            ▶ テスト
          </button>
        </>
      )}
      <span className="spacer" />
      {(!sc.keyRequired || sc.canEdit) && <button className="icon-btn" title="複製して自分のシナリオにする" onClick={() => duplicate(sc)}>
        複製
      </button>}
      {sc.mine && (
        <button className="icon-btn" title="削除" onClick={() => remove(sc)}>
          削除
        </button>
      )}
    </ScenarioCard>
  );

  return (
    <div className="home">
      <div className="home-hero">
        <Logo />
        <a href="/guide">使い方</a>
        <a href="/about">紹介</a>
        <div className="home-tagline grow">ブラウザのみで遊ぶマダミス・ADV・脱出ゲームのシナリオ作成＆オンライン卓ツール</div>
        <UserChip />
      </div>
      <div className="home-grid">
        <div>
          <div className="section-title">
            自分のシナリオ
            <span className="spacer" />
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
              JSON・ZIPを読み込む
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setNewOpen(true)}>
              ＋ 新しいシナリオ
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json,.zip"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importJson(f);
                e.target.value = '';
              }}
            />
          </div>
          {loadError && <div className="notice notice-warn mb" role="alert">
            作品一覧を取得できませんでした。{loadError} <button className="btn btn-sm" onClick={load}>再試行</button>
          </div>}
          {!list ? (
            !loadError && <div className="empty">読み込み中…</div>
          ) : !mine.length ? (
            <div className="card empty mb">まだありません。「＋ 新しいシナリオ」で作るか、下のシナリオを「複製」して改造できます。</div>
          ) : (
            <div className="sc-grid mb">{mine.map(card)}</div>
          )}
          <div className="section-title mt">みんなのシナリオ（公開）</div>
          {list && !others.length ? <div className="card empty">公開されているシナリオはまだありません。</div> : <div className="sc-grid">{others.map(card)}</div>}
        </div>

        <div>
          <div className="card side-card">
            <div className="section-title">
              部屋コードで参加
              <span className="spacer" />
              <GmRooms />
            </div>
            <RoomCodeForm home />
          </div>

          {rooms.length > 0 && (
            <div className="card side-card">
              <div className="section-title">最近の部屋</div>
              <RecentRooms rooms={rooms} />
            </div>
          )}

          <DiscordCard />

          <div className="card side-card">
            <div className="section-title">遊び方</div>
            <ol className="steps">
              <li>遊びたいシナリオの「部屋を作る」を押す</li>
              <li>仲間に参加URLを送る</li>
              <li>参加者はURLを開いてキャラを選ぶ。キャラがいない作品は「この部屋に参加する」を押す</li>
              <li>声で話すときは「通話に入る」を押す</li>
            </ol>
          </div>
        </div>
      </div>

      {creating && <CreateRoomModal botReady={me.discord.botReady} sc={creating} onClose={() => setCreating(null)} />}
      {newOpen && <NewScenarioModal onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function DiscordCard() {
  const me = useMe();
  const d = me.discord;
  return (
    <div className="card side-card">
      <div className="section-title">Discord連携</div>
      {d.botReady ? (
        <>
          <div className="row mb">
            <span className="dot dot-on" /> {d.appName ? `「${d.appName}」とつながっています` : 'Botは使えます'}
          </div>
          <div className="small muted mb">部屋に入ってGMパネルの「Discord」から、サーバーと連携できます。Discordで <code>/game new</code> を使うこともできます。</div>
          {d.inviteUrl && (
            <a className="btn btn-sm btn-block" href={d.inviteUrl} target="_blank" rel="noreferrer">
              Botをサーバーに招待する
            </a>
          )}
        </>
      ) : (
        <div className="small muted">Botはまだ設定されていません（ログインだけ使えます）。</div>
      )}
      {me.admin && (
        <a className="btn btn-sm btn-block btn-ghost mt-sm" href="/setup">
          Discordの設定（管理者）
        </a>
      )}
    </div>
  );
}

function NewScenarioModal({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<ScenarioTemplate>('murder');
  const submit = async () => {
    try {
      const sc = await api<{ id: string }>('POST', '/api/scenarios', { title: title || '新しいシナリオ', template });
      location.href = `/edit/${sc.id}`;
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="新しいシナリオ"
      size="sm"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            やめる
          </button>
          <button className="btn btn-primary" onClick={submit}>
            作成してエディターを開く
          </button>
        </>
      }
    >
      <div className="field">
        <label>シナリオ名</label>
        <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例：雨夜の洋館殺人事件" />
      </div>
      <div className="field">
        <label>ひな形</label>
        {(
          [
            ['murder', 'マーダーミステリー', 'キャラ選択→オープニング→HO→調査→議論→投票→分岐エンディング'],
            ['adv', 'ADV・協力型', 'キャラ選択→章（読み合わせ・選択肢）→エンディング'],
            ['blank', '空っぽ', 'フェーズ1つだけ'],
          ] as const
        ).map(([v, label, help]) => (
          <label key={v} className="check" style={{ alignItems: 'flex-start' }}>
            <input type="radio" checked={template === v} onChange={() => setTemplate(v)} style={{ marginTop: 3 }} />
            <span>
              <b>{label}</b>
              <br />
              <span className="small muted">{help}</span>
            </span>
          </label>
        ))}
      </div>
    </Modal>
  );
}

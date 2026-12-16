import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useRoom } from '../lib/room';
import { savedGame, SoloSession, type SoloSource } from '../lib/solo';
import { PlayScreen } from './PlayScreen';

export default function SoloPage({ id }: { id: string }) {
  const [key, setKey] = useState(() => location.hash.slice(1) || localStorage.getItem(`nz:solo-key:${id}`) || '');
  const [source, setSource] = useState<SoloSource>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [session, setSession] = useState<SoloSession>();
  const load = async (value: string) => {
    setBusy(true);
    try {
      const data = await api<SoloSource>('POST', `/api/scenarios/${id}/solo`, { key: value.trim() });
      setSource(data);
      if (value) localStorage.setItem(`nz:solo-key:${id}`, value.trim());
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };
  useEffect(() => { void load(key); }, [id]);
  const room = useRoom('SOLO', !!session, { solo: session });
  if (session && room.view) return <>
    <PlayScreen room={room} />
    {session.saveFailed && <div className="connection-bar">この端末に保存できません。保存容量とブラウザの設定を確認してください。</div>}
  </>;
  const saved = source && savedGame(id);
  const canResume = saved && saved.revision === source.scenario.updatedAt;
  return (
    <div className="join-page">
      <div className="card join-card">
        <span className="badge badge-accent">1人用</span>
        {source ? (
          <>
            <h2>{source.scenario.meta.title}</h2>
            <p>視点を切り替えて全員を操作できます。進行状況はこのブラウザに自動保存します。</p>
            {saved && !canResume && <p>シナリオが更新されたため、前回の進行データは使えません。</p>}
            {canResume && <button className="btn btn-primary btn-block mb" onClick={() => setSession(new SoloSession(source, true))}>続きから　{new Date(saved.at).toLocaleString('ja-JP')}</button>}
            <button className="btn btn-block mb" onClick={() => {
              if (!saved || confirm('この端末の進行データを上書きして始めますか？ エンディングの記録は残ります。')) setSession(new SoloSession(source, false));
            }}>最初から</button>
            {source.scenario.phases.some((p) => p.isEnding) && (
              <details className="mb"><summary>エンディング一覧</summary>
                {source.scenario.phases.filter((p) => p.isEnding).map((p) =>
                  <p key={p.id}>{saved?.endings.includes(p.id) ? '✓ ' + (p.endingName ?? p.name) : '未到達'}</p>)}
              </details>
            )}
          </>
        ) : busy ? <p>読み込み中…</p> : (
          <form onSubmit={(e) => { e.preventDefault(); void load(key); }}>
            <p>{error}</p>
            <input aria-label="1人用キー" className="input mb" value={key} onChange={(e) => setKey(e.target.value)} placeholder="1人用キー" />
            <button className="btn btn-primary btn-block mb" type="submit">作品を開く</button>
          </form>
        )}
        <a className="btn btn-ghost" href="/">トップへ</a>
      </div>
    </div>
  );
}

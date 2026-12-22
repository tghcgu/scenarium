import { useEffect, useRef, useState } from 'react';
import { webGameUrl } from '../../../shared/game';
import type { PhaseV } from '../../../shared/protocol';
import type { Act } from '../lib/room';
import { RichText } from '../ui/RichText';

type Game = NonNullable<PhaseV['game']>;
export const programDocument = (html: string) => '<!doctype html>' + policy + html;
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none'; connect-src 'none'"><meta name="referrer" content="no-referrer">`;

// 別オリジンのフレームには部屋・ユーザー情報を渡さず、返り値はサーバーで設定済みの結果に限定する。
export function PhaseGameWindow({ game, body, act }: { game: Game; body?:string; act:Act }) {
  const [open,setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const busy = useRef(false);
  const url = game.source === 'url' ? webGameUrl(game.content ?? '') : undefined;
  const available = game.source === 'html' ? !!game.content : !!url;
  const submit = async (result:string,score?:number) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await act({ t:'game.finish',round:game.round,result,score });
      if (res.ok) setOpen(false);
    } finally { busy.current = false; }
  };
  useEffect(() => {
    if (!open) return;
    function receive(event:MessageEvent) {
      if (!frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null') return;
      const data = event.data;
      if (data?.type !== 'scenarium.finish' || typeof data.result !== 'string' || data.result==='skip' || data.result.length>80) return;
      if (data.score !== undefined && (typeof data.score !== 'number' || !Number.isFinite(data.score))) return;
      void submit(data.result,data.score);
    }
    window.addEventListener('message',receive);
    return () => window.removeEventListener('message',receive);
  }, [open,act,game.round]);
  return <div className="game-stage">
    {open && available ? <iframe
      ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer"
      src={url?.href} srcDoc={game.source==='html' ? programDocument(game.content ?? '') : undefined}
      title="作品内ゲーム"
      onLoad={() => { if (game.shared) frame.current?.contentWindow?.postMessage({type:'scenarium.start',session:game.round},'*'); }}
    /> : <div className="game-notice">
      <RichText text={body}/>
      {!game.source ? <p>結果を待っています（{game.done} / {game.total}）</p> : <>
        <p>{url ? '外部サイト '+url.hostname+' のゲームを開きます。' : game.source==='html' ? '作者のプログラムをこの画面で開きます。' : 'ゲームのURLを確認してください。'}</p>
        <p className="small muted">ゲーム内でパスワードや個人情報を入力しないでください。</p>
        <button className="btn btn-primary" disabled={!available} onClick={() => setOpen(true)}>ゲームを開く</button>
      </>}
    </div>}
    {game.source && <div className="row">
      {open && <button className="btn btn-sm" onClick={() => setOpen(false)}>閉じる</button>}
      <button className="btn btn-sm" onClick={() => { if(confirm('ゲームを飛ばしますか？')) void submit('skip'); }}>スキップ</button>
    </div>}
  </div>;
}

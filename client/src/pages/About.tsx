import { useState } from 'react';
import { Logo, RoomCodeForm } from './Welcome';

const scenes = [
  ['序章　書斎', '十二時の鐘が鳴る。机には、まだ乾いていない手紙があった。'],
  ['調査　手紙', '「時計は一時間、進めておきました」\n差出人の名前だけが、雨でにじんでいる。'],
  ['証言　管理人', '「私があの部屋を出たのは、十一時半です」'],
  ['推理', '鐘が鳴ったとき、管理人はまだ書斎にいたのだろうか。'],
];

function Preview() {
  const [step, setStep] = useState(0);
  const [answer, setAnswer] = useState('');
  return <section className="folio" aria-label="物語の体験版">
    <div className="folio-cap"><span>短編体験　／　雨夜の書斎</span><span>0{step+1} — 04</span></div>
    <img src="/study.svg" alt="月明かりの差し込む書斎。置き時計の針は十二時を指している。" />
    <div className="folio-dialogue" aria-live="polite">
      <b>{scenes[step][0]}</b>
      <p>{answer || scenes[step][1]}</p>
      <div className="row">
        {step > 0 && <button className="btn btn-sm btn-ghost" onClick={() => {setAnswer(''); setStep(step - 1);}}>戻る</button>}
        <span className="spacer" />
        {step < 3 ? <button className="btn btn-sm" onClick={() => setStep(step + 1)}>{['手紙を調べる','管理人に聞く','推理する'][step]}　→</button>
          : answer ? <button className="btn btn-sm" onClick={() => {setStep(0); setAnswer('');}}>もう一度</button>
          : <><button className="btn btn-sm" onClick={() => setAnswer('正解。時計が十二時を告げたとき、実際はまだ十一時だった。')}>いた</button>
            <button className="btn btn-sm" onClick={() => setAnswer('時計が一時間進んでいたなら、実際は何時だっただろう。')}>いなかった</button></>}
      </div>
    </div>
  </section>;
}

export default function About() {
  return <div className="public-page">
    <header className="pub-head"><Logo/><span className="spacer"/><a href="/guide">使い方</a><a href="/guide/ai">AI向けガイド</a></header>
    <main>
      <div className="pub-hero">
        <div>
          <div className="pub-label">MURDER MYSTERY　/　ADV　/　ESCAPE</div>
          <h1>物語をつくる。<br/>仲間と演じる。</h1>
          <p>公開作品から部屋を作る人も、招待された人も登録不要。<br/>キャラを選んで、通話も資料の受け取りもブラウザで。</p>
          <RoomCodeForm />
          <a className="btn" href="/">トップへ</a>
        </div>
        <Preview/>
      </div>
      <div className="pub-steps">
        {[
          ['作る', '登場人物を決め、台本にセリフと演出を書き込みます。地図の上には、調べられる場所も置けます。', '/guide#author'],
          ['試す', 'ひとりで全員の視点を切り替えながら、配られる秘密や投票後の分岐を確かめられます。', '/guide#test'],
          ['遊ぶ', '進行役を立てるか、全員で推理に参加するか。場所を移動すると、話せる相手も切り替わります。', '/guide#start'],
        ].map(([title,text,link],i) => <a key={title} href={link}><span className="pub-label">0{i+1}</span><h2>{title}　<span>↗</span></h2><p>{text}</p></a>)}
      </div>
    </main>
    <footer className="pub-head"><Logo/><span className="spacer"/><a href="/guide/ai.txt">ai.txt</a><a href="/guide">使い方</a></footer>
  </div>;
}

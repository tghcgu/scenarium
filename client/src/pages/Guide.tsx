import { useEffect, useState } from 'react';
import { marked } from 'marked';
import start from '../../../docs/start.md?raw';
import author from '../../../docs/scenario-guide.md?raw';
import { APP_NAME } from '../../../shared/brand';
import { copyText } from '../lib/util';
import { Logo } from './Welcome';

// 配布物に同梱する固定の手引きのみをHTML化する。作品本文は対象外。
const chapters: { title: string; id: string }[] = [];
const html = marked.parse(start + '\n\n' + author, { async: false }).replace(/<h([12])>(.*?)<\/h\1>/g, (_, level, title: string) => {
  const id = title === '卓の始め方' ? 'start' : title === 'シナリオの作り方' ? 'author' : title === 'テストプレイ' ? 'test' : 'guide-' + chapters.length;
  chapters.push({ title, id });
  return `<h${level} id="${id}">${title}</h${level}>`;
});

export default function Guide({ ai }: { ai: boolean }) {
  const [text, setText] = useState('読み込み中…');
  const [copy, setCopy] = useState('URLをコピー');
  useEffect(() => {
    document.title = (ai ? 'AI向けガイド' : '使い方') + ' | ' + APP_NAME;
    if (ai) fetch('/guide/ai.txt').then(r => { if (!r.ok) throw Error(); return r.text(); }).then(setText).catch(() => setText('手引きを取得できませんでした。再読み込みしてください。'));
    else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [ai]);
  return <div className="guide-wrap">
    <header className="pub-head"><Logo/><span className="spacer"/><a href="/guide">使い方</a><a href="/guide/ai">AI向けガイド</a></header>
    <main className="guide-body">
      <nav aria-label="目次">{ai ? <>
        <a href="/guide/ai.txt">テキスト版を開く ↗</a>
        <button className="btn btn-sm" onClick={async () => setCopy(await copyText(location.origin + '/guide/ai.txt') ? 'コピーしました' : 'コピーできませんでした')}>{copy}</button>
      </> : chapters.map(c => <a key={c.id} href={'#'+c.id}>{c.title}</a>)}</nav>
      {ai ? <article><h1>AIと一緒に作品を作る</h1><p>AIにテキスト版のURLを渡すと、作品の書き方や台本の記法を共有できます。URLを開けない場合は、必要な部分をコピーしてください。</p><pre>{text}</pre></article>
        : <article dangerouslySetInnerHTML={{ __html: html }}/>}
    </main>
  </div>;
}

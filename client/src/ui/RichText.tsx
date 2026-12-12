// 台本・HO・資料の文章を表示する（太字・色・サイズ・ルビ・画像・見出し・箇条書き）
import { Fragment, type ReactNode } from 'react';
import { cx } from '../lib/util';

const COLORS: Record<string, string> = {
  赤: 'rt-red',
  青: 'rt-blue',
  緑: 'rt-green',
  黄: 'rt-yellow',
  金: 'rt-gold',
  灰: 'rt-gray',
  紫: 'rt-purple',
  大: 'rt-big',
  小: 'rt-small',
};

const INLINE =
  /\*\*(.+?)\*\*|\[(赤|青|緑|黄|金|灰|紫|大|小)\]([\s\S]*?)\[\/\2\]|[｜|]([^｜|《》\n]{1,30})《([^》\n]{1,30})》|([㐀-鿿々〆ヶ豈-﫿]{1,20})《([^》\n]{1,30})》|!\[([^\]\n]*)\]\(([^)\s]+)\)/;

type Resolver = (ref: string) => string | undefined;

function safeUrl(url: string, resolve?: Resolver): string | undefined {
  if (url.startsWith('/media/') || /^https?:\/\//.test(url) || url.startsWith('blob:')) return url;
  return resolve?.(url);
}

export function renderInline(text: string, resolve?: Resolver, keyBase = 'k'): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let i = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const key = `${keyBase}-${i++}`;
    if (m[1] !== undefined) out.push(<strong key={key}>{renderInline(m[1], resolve, key)}</strong>);
    else if (m[2] !== undefined) out.push(<span key={key} className={COLORS[m[2]]}>{renderInline(m[3], resolve, key)}</span>);
    else if (m[4] !== undefined)
      out.push(
        <ruby key={key}>
          {m[4]}
          <rt>{m[5]}</rt>
        </ruby>,
      );
    else if (m[6] !== undefined)
      out.push(
        <ruby key={key}>
          {m[6]}
          <rt>{m[7]}</rt>
        </ruby>,
      );
    else if (m[9] !== undefined) {
      const url = safeUrl(m[9], resolve);
      out.push(url ? <img key={key} className="rt-img" src={url} alt={m[8] ?? ''} /> : `[画像: ${m[9]}]`);
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** 台本と同じ書き方（[[太]] [[赤]]）を、表示用の書き方にそろえる */
function normalize(text: string): string {
  if (!text.includes('[[')) return text;
  return text
    .replace(/\[\[\/?太\]\]/g, '**')
    .replace(/\[\[赤\]\]/g, '[赤]')
    .replace(/\[\[\/赤\]\]/g, '[/赤]');
}

export function RichText({ text, className, inline, resolve }: { text?: string; className?: string; inline?: boolean; resolve?: Resolver }) {
  if (!text) return null;
  text = normalize(text);
  if (inline) {
    const parts = text.split('\n');
    return (
      <span className={className}>
        {parts.map((l, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {renderInline(l, resolve, `i${i}`)}
          </Fragment>
        ))}
      </span>
    );
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => {
    if (!para.length) return;
    const k = `p${blocks.length}`;
    blocks.push(
      <p key={k}>
        {para.map((l, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {renderInline(l, resolve, `${k}-${i}`)}
          </Fragment>
        ))}
      </p>,
    );
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const k = `l${blocks.length}`;
    const items = list.items.map((it, i) => <li key={i}>{renderInline(it, resolve, `${k}-${i}`)}</li>);
    blocks.push(list.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m: RegExpExecArray | null;
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    if ((m = /^([■□])\s*(.+)$/.exec(line.trim()))) {
      flushPara();
      flushList();
      const k = `h${blocks.length}`;
      blocks.push(m[1] === '■' ? <h3 key={k}>{renderInline(m[2], resolve, k)}</h3> : <h4 key={k}>{renderInline(m[2], resolve, k)}</h4>);
      continue;
    }
    if ((m = /^(#{1,3})\s+(.+)$/.exec(line))) {
      flushPara();
      flushList();
      const k = `h${blocks.length}`;
      blocks.push(m[1].length === 1 ? <h3 key={k}>{renderInline(m[2], resolve, k)}</h3> : <h4 key={k}>{renderInline(m[2], resolve, k)}</h4>);
      continue;
    }
    if (/^(-{3,}|―{3,}|ー{3,})$/.test(line.trim())) {
      flushPara();
      flushList();
      blocks.push(<hr key={`hr${blocks.length}`} />);
      continue;
    }
    if ((m = /^\s*(?:[-*・]\s+|・)(.+)$/.exec(line))) {
      flushPara();
      if (list && list.ordered) flushList();
      list ??= { ordered: false, items: [] };
      list.items.push(m[1]);
      continue;
    }
    if ((m = /^\s*\d+[.．)）]\s*(.+)$/.exec(line))) {
      flushPara();
      if (list && !list.ordered) flushList();
      list ??= { ordered: true, items: [] };
      list.items.push(m[1]);
      continue;
    }
    if ((m = /^>\s?(.*)$/.exec(line))) {
      flushPara();
      flushList();
      const k = `q${blocks.length}`;
      blocks.push(<blockquote key={k}>{renderInline(m[1], resolve, k)}</blockquote>);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return <div className={cx('rich', className)}>{blocks}</div>;
}

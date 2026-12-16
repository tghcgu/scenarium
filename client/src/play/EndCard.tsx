// エンドカード（プレイ記録の画像）を自動で作る
import { useEffect, useRef, useState } from 'react';
import type { PlayView } from '../../../shared/protocol';
import { APP_NAME } from '../../../shared/brand';
import { copyText, download } from '../lib/util';
import { toast } from '../ui/Toasts';

const shapes = { wide:[1200,675], portrait:[810,1440], square:[1080,1080], photo:[1200,800] };
const FONT = "'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Yu Gothic UI','Meiryo',sans-serif";

function loadImage(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const ch of text) {
    if (ctx.measureText(cur + ch).width > maxWidth && cur) {
      lines.push(cur);
      cur = ch;
      if (lines.length === maxLines) break;
    } else cur += ch;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && lines.join('').length < text.length) lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`;
  return lines;
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const r = Math.max(w / img.width, h / img.height);
  const iw = img.width * r;
  const ih = img.height * r;
  ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
}

export function cardText(view: PlayView) {
  const r = view.room;
  const cast = view.characters
    .filter((c) => c.playable && c.memberId)
    .map((c) => `${c.name}：${view.members.find((m) => m.id === c.memberId)?.name ?? ''}`)
    .join(' / ');
  return [`『${r.title}』をプレイしました！`, r.endingName && r.endCard?.showEnding !== false ? `エンディング：${r.endingName}` : '', cast && r.endCard?.showCast !== false ? `配役 ${cast}` : '', r.hashtag ?? '']
    .filter(Boolean)
    .join('\n');
}

export function EndCard({ view }: { view: PlayView }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const r = view.room;
  const [W,H] = r.endCard ? shapes[r.endCard.shape] : [1200,630];
  const key = JSON.stringify([r.title, r.endingName, r.titleBg, r.endCard, view.characters.map((c) => [c.id, c.memberId]), view.members.map((m) => m.name)]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      const accent = r.accent || '#7c5cff';
      ctx.fillStyle = '#12131c';
      ctx.fillRect(0, 0, W, H);
      const bg = await loadImage(r.endCard?.background ?? r.titleBg ?? r.cover);
      if (bg) drawCover(ctx, bg, W, H);
      let g = ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, 'rgba(8,9,14,0.94)');
      g.addColorStop(0.55, 'rgba(8,9,14,0.78)');
      g.addColorStop(1, 'rgba(8,9,14,0.35)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      g = ctx.createLinearGradient(0, H - 160, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.6)');
      ctx.fillStyle = g;
      ctx.fillRect(0, H - 160, W, 160);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 14, H);

      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText('PLAY RECORD', 64, 70);

      ctx.fillStyle = '#ffffff';
      ctx.font = `900 58px ${FONT}`;
      const titleLines = wrap(ctx, r.title, W-128, 2);
      const top = H > W ? 230 : 140;
      titleLines.forEach((l, i) => ctx.fillText(l, 64, top + i * 70));
      let y = top + titleLines.length * 70 + 10;

      if (r.endingName && r.endCard?.showEnding !== false) {
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.font = `700 22px ${FONT}`;
        ctx.fillText('ENDING', 64, y + 8);
        ctx.fillStyle = accent;
        ctx.font = `900 46px ${FONT}`;
        ctx.fillText(wrap(ctx, r.endingName, W-232, 1)[0] ?? '', 168, y + 14);
        y += 70;
      }

      const cast = r.endCard?.showCast === false ? [] : view.characters.filter((c) => c.playable && c.memberId);
      const portraits = await Promise.all(cast.map((c) => loadImage(c.portrait)));
      const columns = H > W ? (cast.length <= 10 ? 1 : 2) : (cast.length > 8 ? 3 : 2);
      const colWidth = (W-128) / columns;
      const step = Math.min(H > W ? 96 : 70, (H-y-94) / Math.max(1,Math.ceil(cast.length/columns)));
      cast.forEach((c, i) => {
        ctx.save();
        ctx.translate(64+(i%columns)*colWidth, y + (Math.floor(i/columns)+0.5)*step);
        const scale = Math.min(step/58, colWidth/320);
        ctx.scale(scale,scale);
        const x = 0;
        const cy = 0;
        ctx.save();
        ctx.beginPath();
        ctx.arc(x + 24, cy, 24, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fill();
        ctx.clip();
        const p = portraits[i];
        if (p) {
          const s = 48 / Math.min(p.width, p.height * 0.5);
          ctx.drawImage(p, x + 24 - (p.width * s) / 2, cy - 24, p.width * s, p.height * s);
        }
        ctx.restore();
        ctx.fillStyle = c.color || '#ffffff';
        ctx.font = `800 22px ${FONT}`;
        ctx.fillText(wrap(ctx, c.name, 250, 1)[0] ?? '', x + 60, cy - 2);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = `600 17px ${FONT}`;
        const member = view.members.find((m) => m.id === c.memberId)?.name ?? '';
        ctx.fillText(wrap(ctx, member, 250, 1)[0] ?? '', x + 60, cy + 22);
        ctx.restore();
      });

      const d = new Date(r.endedAt ?? Date.now());
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = `600 20px ${FONT}`;
      if (r.endCard?.showDate !== false) ctx.fillText(`${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`, 64, H - 44);
      if (r.hashtag) {
        ctx.fillStyle = accent;
        ctx.font = `800 26px ${FONT}`;
        ctx.textAlign = 'right';
        ctx.fillText(r.hashtag, W - 48, H - 44, W - 270);
        ctx.textAlign = 'left';
      }
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = `700 16px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(APP_NAME, W - 48, 64);
      ctx.textAlign = 'left';
      if (!cancelled) {
        canvasRef.current = canvas;
        setUrl(canvas.toDataURL('image/png'));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <>
      {url ? <img className="endcard-preview" src={url} alt="エンドカード" /> : <div className="endcard-preview" style={{ aspectRatio: `${W}/${H}`, background: '#1a1c26' }} />}
      <div className="row" style={{ justifyContent: 'center' }}>
        <button
          className="btn btn-primary"
          disabled={!url}
          onClick={() =>
            canvasRef.current?.toBlob((b) => {
              if (b) download(`${r.shortTitle || r.title}_エンドカード.png`, b);
            }, 'image/png')
          }
        >
          画像を保存
        </button>
        <button className="btn" onClick={async () => (await copyText(cardText(view))) && toast('結果の文章をコピーしました', 'success')}>
          結果をコピー
        </button>
      </div>
    </>
  );
}

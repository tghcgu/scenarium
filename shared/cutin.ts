import type { CutinKey, CutinPart, CutinTemplate } from './scenario';
import type { FxEvent } from './protocol';

export type CutinEvent = Extract<FxEvent, { kind:'cutin' }>;

/** プレビューと本番で同じ置き換えを使い、表示しない部品や素材IDは送信しない。 */
export function makeCutin(
  template: CutinTemplate | undefined,
  context: { ref?: string; text?: string; image?: string; speaker?: { name:string; text:string }; phase?: string; sample?: string },
  url: (ref?: string) => string | undefined,
  render: (text: string) => string = text => text,
): CutinEvent {
  const { ref, text, image, speaker, phase } = context;
  const values: Record<string,string> = {
    キャラ名: speaker?.name ?? '', セリフ: text ?? speaker?.text ?? '',
    文字: text ?? context.sample ?? '', 結果: text ?? context.sample ?? '', フェーズ名: phase ?? '',
  };
  const fill = (s: string) => render(s.replace(/\{(キャラ名|セリフ|文字|結果|フェーズ名)\}/g, (_, name: string) => values[name]));
  const seconds = template?.seconds;
  if (template?.style === 'layers') {
    const layers = template.layers?.map(({text: label, image: asset, keys, ...part}) => ({
      ...part,
      text: part.kind === 'text' ? fill(label ?? '') : undefined,
      image: part.kind === 'image' ? url(asset || image || template.image) : undefined,
      keys: part.motion === 'custom' ? keys : undefined,
    }));
    return { kind:'cutin', style:'layers', text:'', seconds, layers };
  }
  return {
    kind:'cutin', style:template?.style ?? 'band', seconds,
    text: template ? fill(template.text ?? '{文字}') : render(text ?? ref ?? ''),
    image: url(template?.image ?? image), color: template?.color, fg: template?.fg,
  };
}

const motions: Record<Exclude<CutinPart['motion'], undefined | 'custom'>, CutinKey[]> = {
  none: [],
  fade: [{at:0, opacity:0}, {at:18}, {at:80}, {at:100, opacity:0}],
  slide: [{at:0, x:-100}, {at:17}, {at:82}, {at:100,x:100}],
  rise: [{at:0, y:16, opacity:0}, {at:22}, {at:100}],
  pop: [{at:0, scale:48, opacity:0}, {at:12,scale:112}, {at:20}, {at:100}],
  flash: [{at:0, opacity:0}, {at:12, opacity:90}, {at:38, opacity:0}, {at:100,opacity:0}],
};

export function motionKeys(part: CutinPart): CutinKey[] {
  return part.motion === 'custom' ? [...(part.keys ?? [])].sort((a, b) => a.at-b.at) : motions[part.motion ?? 'none'];
}

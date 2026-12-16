// エディターのフォーム部品
import { type CSSProperties, type ReactNode, useRef } from 'react';
import type { Asset, Phase } from '../../../shared/scenario';
import { findAsset } from '../../../shared/scenario';
import { cx } from '../lib/util';
import { useEd } from './context';

export function Field({ label, help, children, className }: { label?: ReactNode; help?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('field', className)}>
      {label && <label>{label}</label>}
      {children}
      {help && <div className="field-help">{help}</div>}
    </div>
  );
}

export function TextInput(p: { value?: string; onChange: (v: string) => void; placeholder?: string; className?: string; maxLength?: number; autoFocus?: boolean }) {
  return (
    <input
      className={cx('input', p.className)}
      value={p.value ?? ''}
      placeholder={p.placeholder}
      maxLength={p.maxLength}
      autoFocus={p.autoFocus}
      onChange={(e) => p.onChange(e.target.value)}
    />
  );
}

export function NumInput(p: { value?: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; className?: string; style?: CSSProperties }) {
  return (
    <input
      className={cx('input', p.className)}
      style={p.style}
      type="number"
      value={Number.isFinite(p.value) ? p.value : ''}
      min={p.min}
      max={p.max}
      step={p.step}
      onChange={(e) => p.onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    />
  );
}

export function TextArea(p: { value?: string; onChange: (v: string) => void; rows?: number; placeholder?: string; className?: string; style?: CSSProperties }) {
  return (
    <textarea
      className={cx('textarea', p.className)}
      style={p.style}
      rows={p.rows ?? 4}
      value={p.value ?? ''}
      placeholder={p.placeholder}
      onChange={(e) => p.onChange(e.target.value)}
    />
  );
}

export function Select<T extends string>(p: { value: T; onChange: (v: T) => void; options: [T, string][]; className?: string; disabled?: boolean }) {
  return (
    <select className={cx('select', p.className)} value={p.value} disabled={p.disabled} onChange={(e) => p.onChange(e.target.value as T)}>
      {p.options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ checked, onChange, label }: { checked?: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function ColorInput({ value, onChange, allowEmpty }: { value?: string; onChange: (v: string | undefined) => void; allowEmpty?: boolean }) {
  return (
    <span className="row row-nowrap" style={{ gap: 4 }}>
      <input className="input" type="color" value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={(e) => onChange(e.target.value)} />
      <input className="input input-sm" style={{ width: 90 }} value={value ?? ''} placeholder="#ffffff" onChange={(e) => onChange(e.target.value || undefined)} />
      {allowEmpty && value && (
        <button className="icon-btn" title="なしにする" onClick={() => onChange(undefined)}>
          ✕
        </button>
      )}
    </span>
  );
}

/** 素材の選択（その場でアップロードもできる） */
export function AssetSelect(p: { value?: string | null; onChange: (v: string | undefined) => void; kind: Asset['kind']; noneLabel?: string; className?: string }) {
  const ed = useEd();
  const fileRef = useRef<HTMLInputElement>(null);
  const list = ed.sc.assets.filter((a) => a.kind === p.kind);
  const cur = findAsset(ed.sc.assets, p.value);
  return (
    <div className={cx('asset-pick', p.className)}>
      {p.kind === 'image' && (cur ? <img className="asset-pick-thumb" src={ed.assetUrl(cur.id)} alt="" /> : <span className="asset-pick-thumb" />)}
      <select className="select" value={cur?.id ?? ''} onChange={(e) => p.onChange(e.target.value || undefined)}>
        <option value="">{p.noneLabel ?? '（なし）'}</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        {p.value && !cur && <option value={p.value}>（見つからない素材：{p.value}）</option>}
      </select>
      {p.kind === 'audio' && cur && (
        <button className="icon-btn" title="試聴" onClick={() => void new Audio(ed.assetUrl(cur.id)).play()}>
          ▶
        </button>
      )}
      <button className="btn btn-sm" title="新しくアップロード" onClick={() => fileRef.current?.click()}>
        ⤒
      </button>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept={p.kind === 'pdf' ? 'application/pdf' : `${p.kind}/*`}
        onChange={async (e) => {
          const f = e.target.files;
          if (f?.length) {
            const added = await ed.upload(f);
            if (added[0]) p.onChange(added[0].id);
          }
          e.target.value = '';
        }}
      />
    </div>
  );
}

export function CharSelect(p: {
  value?: string;
  onChange: (v: string) => void;
  extra?: [string, string][];
  playableOnly?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const { sc } = useEd();
  const chars = sc.characters.filter((c) => !p.playableOnly || c.playable);
  return (
    <select className={cx('select', p.className)} value={p.value ?? ''} onChange={(e) => p.onChange(e.target.value)}>
      {p.placeholder !== undefined && <option value="">{p.placeholder}</option>}
      {(p.extra ?? []).map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
      {chars.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.playable ? '' : '（NPC）'}
        </option>
      ))}
    </select>
  );
}

export function ItemSelect({ value, onChange, className }: { value?: string; onChange: (v: string) => void; className?: string }) {
  const { sc } = useEd();
  return (
    <select className={cx('select', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">（情報・アイテムを選ぶ）</option>
      {sc.items.map((i) => (
        <option key={i.id} value={i.id}>
          {i.name}
        </option>
      ))}
      {value && !sc.items.some((i) => i.id === value) && <option value={value}>（見つからない：{value}）</option>}
    </select>
  );
}

export function VarSelect({ value, onChange, numberOnly, className }: { value?: string; onChange: (v: string) => void; numberOnly?: boolean; className?: string }) {
  const { sc } = useEd();
  return (
    <select className={cx('select', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">（変数を選ぶ）</option>
      {sc.variables
        .filter((v) => !numberOnly || v.type === 'number')
        .map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
            {v.perCharacter ? '（キャラごと）' : ''}
          </option>
        ))}
      {value && !sc.variables.some((v) => v.id === value) && <option value={value}>（見つからない：{value}）</option>}
    </select>
  );
}

export function PhaseSelect({ value, onChange, filter, className, placeholder }: { value?: string; onChange: (v: string) => void; filter?: (p: Phase) => boolean; className?: string; placeholder?: string }) {
  const { sc } = useEd();
  return (
    <select className={cx('select', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder ?? '（フェーズを選ぶ）'}</option>
      {sc.phases.map((p, i) =>
        !filter || filter(p) ? (
          <option key={p.id} value={p.id}>
            {i + 1}. {p.name}
          </option>
        ) : null,
      )}
      {value && !sc.phases.some((p) => p.id === value) && <option value={value}>（見つからない：{value}）</option>}
    </select>
  );
}

/** 渡す相手・表示する相手 */
export function TargetSelect({ value, onChange, withPublic, withAll }: { value?: string; onChange: (v: string) => void; withPublic?: boolean; withAll?: boolean }) {
  const extra: [string, string][] = [['actor', '押した人（選んだ人）']];
  if (withPublic) extra.push(['public', '全員に公開']);
  if (withAll) extra.push(['all', '全員']);
  return <CharSelect value={value} onChange={onChange} extra={extra} playableOnly />;
}

export function HandoutSelect({ value, onChange, className }: { value?: string; onChange: (v: string) => void; className?: string }) {
  const { sc } = useEd();
  const list = sc.handouts ?? [];
  return (
    <select className={cx('select', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{list.length ? '（HOを選ぶ）' : '（「HO」でHOを作ってください）'}</option>
      {list.map((h) => (
        <option key={h.id} value={h.id}>
          {h.name}
        </option>
      ))}
      {value && !list.some((h) => h.id === value) && <option value={value}>（見つからない：{value}）</option>}
    </select>
  );
}

export function CutinSelect({ value, onChange, className }: { value?: string; onChange: (v: string) => void; className?: string }) {
  const { sc } = useEd();
  const list = sc.cutins ?? [];
  return (
    <select className={cx('select', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">（型を使わず文字だけ）</option>
      {list.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
      {value && !list.some((c) => c.id === value) && <option value={value}>（見つからない：{value}）</option>}
    </select>
  );
}

export function LocationSelect({ value, onChange, className, placeholder }: { value?: string; onChange: (v: string) => void; className?: string; placeholder?: string }) {
  const { sc } = useEd();
  const locs = sc.locations ?? [];
  return (
    <select className={cx('select', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder ?? '（場所を選ぶ）'}</option>
      {locs.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
      {value && !locs.some((l) => l.id === value) && <option value={value}>（見つからない：{value}）</option>}
    </select>
  );
}

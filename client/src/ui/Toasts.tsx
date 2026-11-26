import { useSyncExternalStore } from 'react';
import { cx } from '../lib/util';

export type ToastLevel = 'info' | 'error' | 'success';
interface ToastItem {
  id: number;
  text: string;
  level: ToastLevel;
}

let items: ToastItem[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function toast(text: string, level: ToastLevel = 'info') {
  const t = { id: ++seq, text, level };
  items = [...items.slice(-4), t];
  emit();
  setTimeout(
    () => {
      items = items.filter((x) => x.id !== t.id);
      emit();
    },
    level === 'error' ? 5500 : 3200,
  );
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export function ToastHost() {
  const list = useSyncExternalStore(subscribe, () => items);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={cx('toast', `toast-${t.level}`)}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

import { createContext, useContext } from 'react';
import type { Asset, Scenario } from '../../../shared/scenario';

export interface UpdateOpts {
  history?: boolean; // 元に戻す履歴に積む（既定 true）
  coalesce?: string; // 同じキーの連続した変更は1つにまとめる（文字入力など）
}

export interface EditorCtx {
  sc: Scenario;
  update: (fn: (draft: Scenario) => void, opts?: UpdateOpts) => void;
  checkpoint: () => void;
  assetUrl: (ref?: string | null) => string | undefined;
  upload: (files: FileList | File[]) => Promise<Asset[]>;
  removeAsset: (assetId: string) => Promise<void>;
  test: (phaseId?: string, line?: number) => void;
  select: (section: string) => void;
}

export const EdContext = createContext<EditorCtx | null>(null);

export function useEd(): EditorCtx {
  const c = useContext(EdContext);
  if (!c) throw new Error('EdContext missing');
  return c;
}

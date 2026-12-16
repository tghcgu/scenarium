import { useState } from 'react';
import type { ScenarioProgram } from '../../../shared/scenario';
import { programDocument } from './PhaseGame';
import { Modal } from '../ui/Modal';
import './programs.css';

type Props = { programs?: ScenarioProgram[]; place: ScenarioProgram['place']; preview?: boolean };

export function ProgramButtons({ programs, place, preview }: Props) {
  const [open, setOpen] = useState<string>();
  const options = programs?.filter(p => p.place === place);
  if (!options?.length) return null;
  const current = options.find(p => p.id === open);
  const overlay = place === 'overlay' && !preview;
  const close = () => setOpen(undefined);
  const frame = current && <iframe title={current.label || '作品内プログラム'}
    className="program-frame" referrerPolicy="no-referrer" sandbox="allow-scripts"
    srcDoc={programDocument(current.content)} />;
  return <>
    <div className={overlay ? 'row program-trigger' : 'row mb'}>
      {options.map(p => <button className="btn btn-sm" key={p.id} type="button" onClick={() => {
        if (preview || confirm('作者が作成したプログラムを開きます。個人情報やパスワードを入力しないでください。')) setOpen(p.id);
      }}>{preview ? '動作を確認' : p.label || '作品内プログラム'}</button>)}
    </div>
    {current && (overlay
      ? <div className="program-overlay">{frame}<button type="button" className="btn btn-sm" onClick={close}>演出を閉じる</button></div>
      : <Modal open size="lg" title={current.label} onClose={close}>{frame}</Modal>
    )}
  </>;
}

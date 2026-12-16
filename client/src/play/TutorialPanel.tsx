import type { ElementV, PlayView } from '../../../shared/protocol';
import { Modal } from '../ui/Modal';
import { tutorialSteps, type TutorialIcon } from './tutorial';
import './tutorial.css';

// 図は操作の形だけを描く。盤面上の実際の絵や答えは使わない。
const diagrams: Record<TutorialIcon, [string,string]> = {
  read: ['M7 10h50v26H25l-9 6v-6H7z M14 18h34 M14 25h24', 'M44 28h7l-3.5 4z'],
  tap: ['M8 12h43v20H8z M14 22h14', 'M35 22l18 7-7 2 5 8-4 2-5-8-4 6z M32 18l-3-3 M38 17l2-4 M30 24l-4 2'],
  drag: ['M6 12h16v24H6z M42 12h16v24H42z M46 18h8 M46 23h5', 'M14 24h22m-5-5 5 5-5 5 M44 39h12'],
  zoom: ['M8 10h28v27H8z M13 30l7-8 4 5 4-3 4 6', 'M51 18a10 10 0 1 1-20 0a10 10 0 0 1 20 0 M48 25l10 11 M36 18h10 M41 13v10'],
  type: ['M6 14h34v20H6z M13 26h11 M29 20v8 M44 14h14v20H44z', 'M47 24l3 3 5-6'],
  select: ['M10 9h44v12H10z M10 27h44v12H10z M27 15h19 M27 33h19', 'M15 14l3 3 5-6'],
  route: ['M10 30v8h14M40 11h14v8 M15 24c0 0 4-10 13-5s8 14 19 7', 'M47 20l6 5-5 6 M15 24a3 3 0 1 1-6 0a3 3 0 0 1 6 0'],
  book: ['M32 14Q23 8 8 10v26q15-2 24 4q9-6 24-4V10q-15-2-24 4v26 M14 17l12 2 M14 24l12 2', 'M40 12v15l4-3 4 2V10'],
  clock: ['M48 25a16 16 0 1 1-32 0a16 16 0 0 1 32 0 M28 5h8 M32 5v4', 'M32 15v10l8 4 M45 11l3-3'],
  sound: ['M10 19h9l11-9v28l-11-9h-9z', 'M37 18q6 6 0 12 M43 13q11 11 0 22 M49 9q15 15 0 30'],
};

function Diagram({ icon }: { icon: TutorialIcon }) {
  const [outline,accent] = diagrams[icon];
  return <svg viewBox="0 0 64 48" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path stroke="currentColor" d={outline}/>
    <path stroke="var(--accent-2)" d={accent}/>
  </svg>;
}

export function Tutorial({ title, view, hud, onClose }: {
  title: string;
  view: PlayView;
  hud: ElementV[];
  onClose: () => void;
}) {
  return (
    <Modal open title={title} onClose={onClose} className="play-tutorial">
      <p className="small muted">今の画面で使える操作</p>
      <ul>
        {tutorialSteps(view,hud).map(({ icon,title,body },i) => (
          <li key={i}>
            <Diagram icon={icon}/>
            <div><strong>{title}</strong><p>{body}</p></div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

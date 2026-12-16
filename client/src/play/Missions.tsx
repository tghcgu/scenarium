import type { HandoutV } from '../../../shared/protocol';
import { RichText } from '../ui/RichText';

export function Missions({ handout }: { handout: HandoutV }) {
  const missions = handout.missions;
  if (!missions?.length) return null;
  const scored = missions.every((m) => m.achieved !== undefined);
  const score = missions.reduce((sum, m) => sum + (m.achieved ? m.score : 0), 0);
  return (
    <div className="mission-list">
      <strong>個人ミッション{scored && `　合計 ${score}点`}</strong>
      {missions.map((m) => (
        <div key={m.id}>
          <div className="row">
            <b>{m.title}</b>
            <span>{m.score}点</span>
            {scored && <span className={m.achieved ? 'badge badge-green' : 'badge'}>{m.achieved ? '達成' : '未達成'}</span>}
          </div>
          {m.description && <RichText text={m.description} />}
        </div>
      ))}
    </div>
  );
}

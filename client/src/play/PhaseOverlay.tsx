import { useEffect, useRef, useState } from 'react';
import type { PhaseV, PlayView, ScriptLineV } from '../../../shared/protocol';
import { audio } from '../lib/audio';
import type { Act } from '../lib/room';
import { RichText } from '../ui/RichText';
import './phase.css';

export function PhaseOverlay({ phase, act, now }: { phase: PhaseV; act: Act; now: () => number }) {
  const chapter = phase.chapterTitle;
  const gate = phase.gate;
  const [recent] = useState(() => !!phase.enteredAt && now() - phase.enteredAt < 5000);
  const [dismissed, dismiss] = useState(false);
  useEffect(() => {
    if (gate || !recent || !phase.startInstruction) return;
    const t = setTimeout(() => dismiss(true), 5000);
    return () => clearTimeout(t);
  }, [gate?.id, recent, phase.startInstruction]);

  return (
    <>
      {(phase.sceneMark || phase.progressLabel) && (
        <div className="phase-label">
          {phase.sceneMark && <b>{phase.sceneMark}</b>}
          {phase.progressLabel && <span><RichText inline text={phase.progressLabel} /></span>}
        </div>
      )}
      {!gate && recent && !dismissed && phase.startInstruction && (
        <button type="button" className="phase-banner" onClick={() => dismiss(true)} aria-label="案内を閉じる">
          <RichText inline text={phase.startInstruction} />
        </button>
      )}
      {gate && (
        <div className="layer phase-gate">
          {chapter?.image && <img className="phase-art" src={chapter.image} alt="" />}
          <div className="phase-gate-body">
            {chapter?.label && <div className="phase-kicker">{chapter.label}</div>}
            <div className="phase-heading">{chapter?.title ?? phase.name}</div>
            {gate.text && <RichText text={gate.text} />}
            {(!chapter || chapter.hold) && (
              <div className="phase-confirm">
                {gate.by === 'all' && <span>確認済み　{gate.count} / {gate.total}人</span>}
                {gate.canConfirm
                  ? <button className="btn btn-primary" onClick={() => void act({ t: 'phase.confirm', id: gate.id })}>{gate.label}</button>
                  : <span>{gate.by === 'gm' ? '進行役の確認待ち' : 'ほかの人の確認待ち'}</span>}
              </div>
            )}
          </div>
        </div>
      )}
      {phase.fade && recent && <div aria-hidden="true" className="layer phase-fade" />}
    </>
  );
}

export function VideoScene({ view, act, line, pane }: { view: PlayView; act: Act; line: ScriptLineV; pane: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(!line.video);
  const [finished, setFinished] = useState(false);
  const paused = !!view.room.pause;
  const s = view.script!;
  const activePane = !pane || view.test?.options[1]?.memberId === view.me.memberId;
  const advance = () => {
    if (s.canAdvance && !paused) void act({ t: 'advance', step: s.step });
  };
  useEffect(() => {
    const a = video.current;
    if (!a || failed || finished) return;
    const apply = () => { a.volume = ((line.video?.volume ?? 100) / 100) * audio.seVolume; };
    apply();
    if (paused) a.pause();
    else a.play().then(() => setWaiting(false), () => setWaiting(true));
    return audio.subscribe(apply);
  }, [paused, failed, finished, line.video?.volume]);
  return (
    <div className="layer phase-video">
      {failed ? '動画を再生できませんでした' : (
        <video ref={video} playsInline muted={!activePane} src={line.video?.url} onError={() => setFailed(true)}
          onEnded={() => { setFinished(true); if (activePane) advance(); }} />
      )}
      {waiting && !failed && !paused && (
        <button className="btn btn-primary" onClick={() => void video.current?.play().then(() => setWaiting(false), () => setFailed(true))}>動画を再生</button>
      )}
      {s.canAdvance && (line.video?.allowSkip || failed || finished) && (
        <button className="btn video-next" onClick={advance}>{failed || finished ? '次へ' : 'スキップ'} ▶</button>
      )}
    </div>
  );
}

import { EditorPage } from './editor/EditorPage';
import { AuthGate } from './lib/auth';
import { Home } from './pages/Home';
import { SetupPage } from './pages/Setup';
import { RoomPage } from './play/RoomPage';
import { ToastHost } from './ui/Toasts';
import { lazy, Suspense } from 'react';
import { WatchPage } from './play/RoomPage';

const About = lazy(() => import('./pages/About'));
const Guide = lazy(() => import('./pages/Guide'));
const SoloPage = lazy(() => import('./play/SoloPage'));

export function App() {
  const parts = location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'about') return <Suspense fallback={null}><About /></Suspense>;
  if (parts[0] === 'guide') return <Suspense fallback={<div className="empty">読み込み中…</div>}><Guide ai={parts[1] === 'ai'}/></Suspense>;
  if (parts[0] === 'solo' && parts[1])
    return <><Suspense fallback={<div className="empty">読み込み中…</div>}><SoloPage id={parts[1]} /></Suspense><ToastHost /></>;
  if (parts[0] === 'watch' && parts[1])
    return <><WatchPage code={parts[1].toUpperCase()} /><ToastHost /></>;
  // 最初の設定はログイン前に開く画面
  if (parts[0] === 'setup')
    return (
      <>
        <SetupPage />
        <ToastHost />
      </>
    );
  let page;
  const room = parts[0] === 'r' && parts[1] ? decodeURIComponent(parts[1]).toUpperCase() : undefined;
  if (parts[0] === 'r' && parts[1]) page = <RoomPage code={decodeURIComponent(parts[1]).toUpperCase()} />;
  else if (parts[0] === 'edit' && parts[1]) page = <EditorPage id={decodeURIComponent(parts[1])} />;
  else page = <Home />;
  return (
    <>
      <AuthGate room={room}>{page}</AuthGate>
      <ToastHost />
    </>
  );
}

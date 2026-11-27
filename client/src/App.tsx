import { EditorPage } from './editor/EditorPage';
import { AuthGate } from './lib/auth';
import { Home } from './pages/Home';
import { RoomPage } from './play/RoomPage';
import { ToastHost } from './ui/Toasts';

export function App() {
  const parts = location.pathname.split('/').filter(Boolean);
  let page;
  if (parts[0] === 'r' && parts[1]) page = <RoomPage code={decodeURIComponent(parts[1]).toUpperCase()} />;
  else if (parts[0] === 'edit' && parts[1]) page = <EditorPage id={decodeURIComponent(parts[1])} />;
  else page = <Home />;
  return (
    <>
      <AuthGate>{page}</AuthGate>
      <ToastHost />
    </>
  );
}

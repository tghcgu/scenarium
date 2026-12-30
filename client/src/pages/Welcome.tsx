import { useState, type ReactNode } from 'react';
import { APP_MARK, APP_NAME } from '../../../shared/brand';
import './public.css';

export function Logo() {
  return <a className="logo" href="/"><span className="logo-mark" aria-hidden="true">{APP_MARK}</span>{APP_NAME}</a>;
}

export function RoomCodeForm({ home = false }: { home?: boolean }) {
  const [code, setCode] = useState('');
  return (
    <form
      className={home ? 'row row-nowrap' : 'room-form'}
      onSubmit={e => {
        e.preventDefault();
        if (code) location.assign('/r/' + encodeURIComponent(code));
      }}
    >
      <input
        className={home ? 'input code-input grow' : 'input'}
        aria-label="部屋コード"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        placeholder={home ? 'ABC123' : '部屋コード'}
        maxLength={8}
        required
        pattern="[A-Z0-9]{4,8}"
        title="4〜8文字の英数字で部屋コードを入力してください"
        value={code}
        onChange={e => setCode(e.target.value.normalize('NFKC').toUpperCase().trim())}
      />
      <button className="btn btn-primary" type="submit">{home ? '参加' : '部屋に参加'}</button>
    </form>
  );
}

export function Welcome({ children }: { children: ReactNode }) {
  return (
    <main className="welcome">
      <div className="welcome-inner">
        <h1><Logo /></h1>
        {children}
      </div>
    </main>
  );
}

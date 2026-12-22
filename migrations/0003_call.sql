-- サイトの中の通話。音声はブラウザどうしで直接やり取りし、サーバーは通さない。
ALTER TABLE room_members ADD COLUMN call_peer TEXT;
ALTER TABLE room_members ADD COLUMN call_seen INTEGER;

-- つなぐための合図。IPアドレスを含むので、相手が受け取ったら消す（受け取られなくても1分で消す）。
CREATE TABLE IF NOT EXISTS call_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target TEXT NOT NULL,
  sender TEXT NOT NULL,
  data TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_call_signals ON call_signals (target, id);

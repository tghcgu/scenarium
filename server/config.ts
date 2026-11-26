import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const port = Number(process.env.PORT || 3000);

export const config = {
  root,
  port,
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  editorPassword: process.env.EDITOR_PASSWORD || '',
  discordToken: process.env.DISCORD_TOKEN || '',
  discordGmRole: process.env.DISCORD_GM_ROLE || '',
  dataDir: process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, 'data'),
  samplesDir: path.join(root, 'samples'),
  distDir: path.join(root, 'dist', 'client'),
};

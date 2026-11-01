// 极简 .env 读取：零依赖，服务启动时把配置塞进 process.env。
// 已存在的环境变量优先（这样 start-all.ps1 传进来的不会被文件覆盖）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = process.env.ASSISTANT_ENV_FILE || path.join(HERE, '..', '.env');

export function loadEnv(filePath = DEFAULT_FILE) {
  if (!fs.existsSync(filePath)) return false;

  const text = fs.readFileSync(filePath, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) process.env[key] = value;
  }

  return true;
}

export const envFileLoaded = loadEnv();
export const envFilePath = DEFAULT_FILE;

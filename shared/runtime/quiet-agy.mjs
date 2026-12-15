import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function run(bin, args, timeout) {
  return new Promise((resolve) => {
    const child = execFile(bin, args, {
      timeout, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, BROWSER: 'false', NO_BROWSER: '1' },
    }, (error, stdout) => resolve(error ? null : stdout));
    child.stdin?.end();
  });
}

export async function startQuietConversation(prompt, project) {
  const bin = [join(homedir(), '.local/bin/agy'), '/usr/local/bin/agy', '/opt/homebrew/bin/agy']
    .find(existsSync) || 'agy';
  if (await run(bin, ['login', '--status'], 4000) === null) return '';
  const args = project ? ['--project', project] : [];
  const output = await run(bin, [...args, '--output-format', 'json', '--print-timeout', '45s', '-p', String(prompt || '')], 50000);
  if (!output) return '';
  try {
    return String(JSON.parse(output.slice(output.indexOf('{'))).conversation_id || '');
  } catch {
    return '';
  }
}

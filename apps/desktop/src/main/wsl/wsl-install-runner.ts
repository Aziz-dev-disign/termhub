import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { InstallRunner, RunOptions, RunResult, StateStore } from './wsl-installer';
import { decodeWslText } from './wsl-environment';

const psQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** PowerShell command that runs `file args` elevated (UAC) and exits with its exit code. Arguments are constants of the installer. */
export function buildElevatedScript(file: string, args: readonly string[]): string {
  const list = args.map(psQuote).join(',');
  return `try { $p = Start-Process -FilePath ${psQuote(file)} -ArgumentList ${list} -Verb RunAs -Wait -PassThru; exit $p.ExitCode } catch { exit 1 }`;
}

/** Streams complete lines of a child's output, decoding wsl.exe's UTF-16 or plain UTF-8. */
function lineStreamer(onLine: ((line: string) => void) | undefined): { push(chunk: Buffer): void; flush(): void } {
  let buffer = Buffer.alloc(0);
  let emitted = 0;
  const lines = (final: boolean): void => {
    const parts = decodeWslText(buffer).split('\n');
    const complete = final ? parts : parts.slice(0, -1);
    for (let i = emitted; i < complete.length; i += 1) onLine?.(complete[i]!);
    emitted = Math.max(emitted, complete.length);
  };
  return {
    push(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      lines(false);
    },
    flush: () => lines(true),
  };
}

export const defaultInstallRunner: InstallRunner = {
  run(file, args, options: RunOptions & { elevated?: boolean }): Promise<RunResult> {
    return new Promise((resolve) => {
      const [command, argv] = options.elevated
        ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', buildElevatedScript(file, args)]]
        : [file, [...args]];
      const child = spawn(command as string, argv as string[], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const out = lineStreamer(options.onLine);
      const err = lineStreamer(options.onLine);
      child.stdout.on('data', (c: Buffer) => out.push(c));
      child.stderr.on('data', (c: Buffer) => err.push(c));
      let settled = false;
      const finish = (result: RunResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        out.flush();
        err.flush();
        resolve(result);
      };
      const timer = setTimeout(() => {
        child.kill();
        finish({ code: null, errorCode: 'ETIMEDOUT' });
      }, options.timeoutMs);
      child.on('error', (e: NodeJS.ErrnoException) => finish({ code: null, errorCode: e.code ?? 'ERROR' }));
      child.on('close', (code) => finish({ code }));
    });
  },
};

/** Remembers across launches that Windows must be restarted to finish enabling WSL. */
export function createFileStateStore(file: string): StateStore {
  return {
    async readPendingRestart() {
      try {
        const parsed = JSON.parse(await readFile(file, 'utf8')) as { pendingRestart?: unknown };
        return parsed.pendingRestart === true;
      } catch {
        return false;
      }
    },
    async writePendingRestart(pending) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify({ pendingRestart: pending }), 'utf8');
    },
  };
}

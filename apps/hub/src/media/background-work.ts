import { execFile, type ChildProcess } from 'node:child_process';
import { availableParallelism, setPriority } from 'node:os';
import { promisify } from 'node:util';
import { ffmpegPath } from './ffmpeg-path';

const run = promisify(execFile);

export const BACKGROUND_PRIORITY = 19;

export function backgroundThreads(): number {
  return Math.max(1, Math.floor(availableParallelism() / 2));
}

export function lowerPriority(child: ChildProcess): void {
  if (child.pid !== undefined) setPriority(child.pid, BACKGROUND_PRIORITY);
}

export class WorkSlots {
  private busy = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(readonly size: number) {
    if (!Number.isInteger(size) || size < 1)
      throw new Error(`work slots need a positive whole size, not ${String(size)}`);
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.take();
    try {
      return await work();
    } finally {
      this.give();
    }
  }

  private take(): Promise<void> {
    if (this.busy < this.size) {
      this.busy += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiting.push(resolve);
    });
  }

  private give(): void {
    const next = this.waiting.shift();
    if (next === undefined) this.busy -= 1;
    else next();
  }
}

export const backgroundVideo = new WorkSlots(backgroundThreads());

export function runBackgroundFfmpeg(args: readonly string[], signal?: AbortSignal): Promise<void> {
  return backgroundVideo.run(async () => {
    const running = run(ffmpegPath(), [...args], signal === undefined ? {} : { signal });
    lowerPriority(running.child);
    await running;
  });
}

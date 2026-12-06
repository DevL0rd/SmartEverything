import * as os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_PRIORITY,
  backgroundThreads,
  backgroundVideo,
  runBackgroundFfmpeg,
  WorkSlots,
} from '../../src/media/background-work';
import { sceneFrames } from '../../src/vision/faces/source';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof os>();
  return { ...actual, setPriority: vi.fn(actual.setPriority) };
});

const SOURCE = ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5:duration=1'];

function lowered(): number[] {
  return vi
    .mocked(os.setPriority)
    .mock.calls.filter(([, priority]) => priority === BACKGROUND_PRIORITY)
    .map(([pid]) => pid);
}

function held(slots: WorkSlots, count: number): () => void {
  const releases: (() => void)[] = [];
  for (let index = 0; index < count; index += 1)
    void slots.run(
      () =>
        new Promise<void>((resolve) => {
          releases.push(resolve);
        }),
    );
  return (): void => {
    for (const release of releases.splice(0)) release();
  };
}

let scratch = '';

beforeEach(async () => {
  scratch = await mkdtemp(join(os.tmpdir(), 'background-work-'));
  vi.mocked(os.setPriority).mockClear();
});

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('work slots', () => {
  it('runs at most its size at once and starts the waiting work in order', async () => {
    const slots = new WorkSlots(2);
    const started: number[] = [];
    let running = 0;
    let most = 0;
    const releases: (() => void)[] = [];
    const all = [1, 2, 3, 4, 5].map((n) =>
      slots.run(async () => {
        started.push(n);
        running += 1;
        most = Math.max(most, running);
        await new Promise<void>((resolve) => releases.push(resolve));
        running -= 1;
        return n;
      }),
    );
    await setImmediate();
    expect(started).toEqual([1, 2]);
    while (releases.length > 0) {
      for (const release of releases.splice(0)) release();
      await setImmediate();
    }
    expect(await Promise.all(all)).toEqual([1, 2, 3, 4, 5]);
    expect(started).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
  });

  it('frees the slot of work that fails', async () => {
    const slots = new WorkSlots(1);
    await expect(slots.run(() => Promise.reject(new Error('broken')))).rejects.toThrow('broken');
    expect(await slots.run(() => Promise.resolve('next'))).toBe('next');
  });

  it('refuses a size that is not a positive whole number', () => {
    expect(() => new WorkSlots(0)).toThrow(/positive whole size/u);
  });
});

describe('background ffmpeg', () => {
  it('shares half the cores among heavy video runs', () => {
    expect(backgroundVideo.size).toBe(backgroundThreads());
    expect(backgroundThreads()).toBe(Math.max(1, Math.floor(os.availableParallelism() / 2)));
  });

  it('runs ffmpeg at the lowest CPU priority', async () => {
    await runBackgroundFfmpeg([...SOURCE, '-f', 'null', '-']);
    expect(lowered()).toHaveLength(1);
  });

  it('waits for a free slot before starting ffmpeg', async () => {
    const release = held(backgroundVideo, backgroundVideo.size);
    const run = runBackgroundFfmpeg([...SOURCE, '-f', 'null', '-']);
    await setImmediate();
    expect(lowered()).toEqual([]);
    release();
    await run;
    expect(lowered()).toHaveLength(1);
  });

  it('extracts face scene frames through the low priority slots', async () => {
    const video = join(scratch, 'scene.mp4');
    await runBackgroundFfmpeg([...SOURCE, '-pix_fmt', 'yuv420p', '-y', video]);
    vi.mocked(os.setPriority).mockClear();
    await sceneFrames(video, scratch, new AbortController().signal);
    expect(lowered()).toHaveLength(1);
  });
});

import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearTemporaryFolder } from '../../src/service/temporary-folder';

let base = '';

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'hub-temporary-folder-'));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('the Hub temporary folder at start', () => {
  it('removes what a killed run left behind and names it', async () => {
    const folder = join(base, 'tmp');
    await mkdir(join(folder, 'smarteverything-media-a1'), { recursive: true });
    await writeFile(join(folder, 'smarteverything-media-a1', 'source'), 'video');
    await mkdir(join(folder, 'faces-frames-b2'));

    expect(await clearTemporaryFolder(folder)).toEqual([
      'faces-frames-b2',
      'smarteverything-media-a1',
    ]);
    expect(await readdir(folder)).toEqual([]);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
  });

  it('creates a missing folder and reports nothing left behind', async () => {
    const folder = join(base, 'tmp');

    expect(await clearTemporaryFolder(folder)).toEqual([]);
    expect(await readdir(folder)).toEqual([]);
  });
});

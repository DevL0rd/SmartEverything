import { mkdir, readdir, rm } from 'node:fs/promises';
import { fsCode } from '../fs-code';

async function entriesOf(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (cause) {
    if (fsCode(cause) === 'ENOENT') return [];
    throw cause;
  }
}

export async function clearTemporaryFolder(folder: string): Promise<readonly string[]> {
  const leftovers = (await entriesOf(folder)).toSorted();
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return leftovers;
}

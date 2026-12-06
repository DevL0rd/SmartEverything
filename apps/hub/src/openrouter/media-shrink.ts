import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runBackgroundFfmpeg } from '../media/background-work';

const MEDIA_SCRATCH_PREFIX = 'smarteverything-media-';

export const REQUEST_BYTES_MAX = 18 * 1024 * 1024;
const BASE_TIMEOUT_MS = 90_000;
const TIMEOUT_PER_MIB_MS = 30_000;

export function requestTimeoutMs(bytes: number): number {
  return BASE_TIMEOUT_MS + Math.ceil(bytes / (1024 * 1024)) * TIMEOUT_PER_MIB_MS;
}

export interface MediaFile {
  readonly path: string;
  readonly mime: string;
}

export interface RequestMedia {
  readonly data: Buffer;
  readonly mime: string;
}

interface Shrunk extends RequestMedia {
  readonly extension: string;
}

const SPEECH = {
  mime: 'audio/ogg',
  extension: 'ogg',
  args: ['-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '16k'],
} as const;
const VIDEO = {
  mime: 'video/mp4',
  extension: 'mp4',
  args: [
    ...['-vf', 'scale=-2:360,fps=5', '-c:v', 'libx264', '-crf', '35', '-preset', 'veryfast'],
    ...['-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '24k', '-movflags', '+faststart'],
  ],
} as const;
const STILL = {
  mime: 'image/jpeg',
  extension: 'jpg',
  args: ['-vf', "scale='min(2048,iw)':-2", '-frames:v', '1', '-q:v', '4'],
} as const;

function recipeOf(mime: string): typeof SPEECH | typeof VIDEO | typeof STILL | undefined {
  if (mime.startsWith('audio/')) return SPEECH;
  if (mime.startsWith('video/')) return VIDEO;
  if (mime.startsWith('image/')) return STILL;
  return undefined;
}

async function inScratch<T>(tmp: string, work: (directory: string) => Promise<T>): Promise<T> {
  await mkdir(tmp, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(tmp, MEDIA_SCRATCH_PREFIX));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function shrinkMedia(
  tmp: string,
  source: MediaFile,
  limit: number = REQUEST_BYTES_MAX,
  signal?: AbortSignal,
): Promise<Shrunk | undefined> {
  const recipe = recipeOf(source.mime);
  if (recipe === undefined) return undefined;
  return inScratch(tmp, async (directory) => {
    const target = join(directory, `shrunk.${recipe.extension}`);
    await runBackgroundFfmpeg(
      ['-v', 'error', '-i', source.path, ...recipe.args, '-fs', String(limit + 1), '-y', target],
      signal,
    );
    if ((await stat(target)).size > limit) return undefined;
    return { data: await readFile(target), mime: recipe.mime, extension: recipe.extension };
  });
}

export async function shrinkHeldMedia(
  tmp: string,
  data: Buffer,
  mime: string,
  limit: number = REQUEST_BYTES_MAX,
): Promise<Shrunk | undefined> {
  return inScratch(tmp, async (directory) => {
    const source = join(directory, 'source');
    await writeFile(source, data);
    return shrinkMedia(tmp, { path: source, mime }, limit);
  });
}

export async function requestMedia(
  tmp: string,
  file: MediaFile,
  limit: number = REQUEST_BYTES_MAX,
  signal?: AbortSignal,
): Promise<RequestMedia | undefined> {
  if ((await stat(file.path)).size <= limit)
    return { mime: file.mime, data: await readFile(file.path) };
  return shrinkMedia(tmp, file, limit, signal);
}

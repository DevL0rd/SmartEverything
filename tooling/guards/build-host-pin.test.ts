import type * as Fs from 'node:fs';
import { expect, it, vi } from 'vitest';

it('carries the pin in the module without reading build-host-pin.json at run time', async () => {
  vi.resetModules();
  const reads: string[] = [];
  vi.doMock('node:fs', async (importOriginal) => {
    const actual: typeof Fs = await importOriginal();
    return {
      ...actual,
      readFileSync: (
        ...args: Parameters<typeof Fs.readFileSync>
      ): ReturnType<typeof Fs.readFileSync> => {
        if (args[0].toString().endsWith('build-host-pin.json')) {
          reads.push(args[0].toString());
          throw new Error('ENOENT: build-host-pin.json is not shipped');
        }
        return actual.readFileSync(...args);
      },
    };
  });
  const { readBuildHostPin } = await import('../build-host-pin.ts');
  expect(readBuildHostPin().jdkMajor).toBeGreaterThan(0);
  expect(readBuildHostPin().go.version).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(reads).toEqual([]);
  vi.doUnmock('node:fs');
  vi.resetModules();
});

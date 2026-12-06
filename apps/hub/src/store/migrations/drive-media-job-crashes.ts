import type { Migration } from './migration';

export const DRIVE_MEDIA_JOB_CRASHES_MIGRATION: Migration = {
  version: 242,
  name: 'drive-media-job-crashes',
  statements: [
    'alter table drive_media_jobs add column crashes integer not null default 0 check (crashes >= 0)',
  ],
};

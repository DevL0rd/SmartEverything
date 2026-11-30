import type { Logger } from '@smarteverything/logging';
import { failureLine } from '@smarteverything/logging';

export interface CloudLookup {
  readonly host: string | null;
  readonly online: boolean;
}

export interface ReachabilityOptions {
  readonly did: string;
  readonly online: boolean;
  readonly proven: boolean;
  readonly lookup: (did: string) => Promise<CloudLookup>;
  readonly publish: (did: string, online: boolean) => void;
  readonly log: Logger;
}

export class Reachability {
  private current: boolean;
  private heardLast: boolean;
  private checking: Promise<CloudLookup | null> | null = null;
  private listKeepsOnline = false;
  private closed = false;

  constructor(private readonly options: ReachabilityOptions) {
    this.current = options.online || options.proven;
    this.heardLast = options.proven;
  }

  get online(): boolean {
    return this.current;
  }

  get proven(): boolean {
    return this.heardLast;
  }

  heard(): void {
    this.heardLast = true;
    this.listKeepsOnline = false;
    this.set(true);
  }

  close(): void {
    this.closed = true;
  }

  async unanswered(): Promise<void> {
    this.heardLast = false;
    if (!this.current || this.listKeepsOnline) {
      return;
    }
    const found = await this.confirm();
    if (found?.online === true && this.listDecides()) {
      this.listKeepsOnline = true;
    }
  }

  private listDecides(): boolean {
    return this.current && !this.heardLast;
  }

  lostContact(): Promise<CloudLookup | null> {
    this.heardLast = false;
    return this.confirm();
  }

  confirm(): Promise<CloudLookup | null> {
    this.checking ??= this.lookupOnce().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async lookupOnce(): Promise<CloudLookup | null> {
    const { did, lookup, log } = this.options;
    try {
      const found = await lookup(did);
      if (!this.heardLast) {
        this.set(found.online);
      }
      return found;
    } catch (error) {
      log.warn('xiaomi_device.lookup_failed', { did, reason: failureLine(error) });
      return null;
    }
  }

  private set(online: boolean): void {
    if (this.closed || online === this.current) {
      return;
    }
    this.current = online;
    this.listKeepsOnline = false;
    this.options.log.info('xiaomi_device.online_changed', { did: this.options.did, online });
    this.options.publish(this.options.did, online);
  }
}

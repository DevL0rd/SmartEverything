import type { DiscoveredDevice } from '@smarteverything/domain';
import { Logger } from '@smarteverything/logging';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Reachability, type CloudLookup } from '../../src/adapters/xiaomi/reachability';
import { recorder, waitFor } from './harness';
import { createWorld, destroyWorld, startAdapter, type World } from './world';

const PURIFIER = '100001';

function reachability(
  listed: { online: boolean },
  proven = false,
): {
  readonly reach: Reachability;
  readonly published: boolean[];
  readonly lookups: () => number;
} {
  const published: boolean[] = [];
  let lookups = 0;
  const reach = new Reachability({
    did: PURIFIER,
    online: listed.online,
    proven,
    lookup: (): Promise<CloudLookup> => {
      lookups += 1;
      return Promise.resolve({ host: null, online: listed.online });
    },
    publish: (_did, online): void => {
      published.push(online);
    },
    log: new Logger('tool.xiaomi-test'),
  });
  return { reach, published, lookups: () => lookups };
}

describe('Reachability prefers what the hub heard over the Xiaomi device list', () => {
  it('goes online when the device answers although the list calls it offline', async () => {
    const listed = { online: false };
    const { reach, published } = reachability(listed);
    reach.heard();
    expect(reach.online).toBe(true);
    await reach.confirm();
    reach.heard();
    await reach.confirm();
    expect(reach.online).toBe(true);
    expect(published).toEqual([true]);
  });

  it('lets the list decide once the device stops answering', async () => {
    const listed = { online: false };
    const { reach, published } = reachability(listed);
    reach.heard();
    await reach.unanswered();
    expect(reach.online).toBe(false);
    expect(published).toEqual([true, false]);
  });

  it('asks the list once while it keeps an unanswering device online', async () => {
    const listed = { online: true };
    const { reach, lookups } = reachability(listed);
    await reach.unanswered();
    await reach.unanswered();
    expect(reach.online).toBe(true);
    expect(lookups()).toBe(1);
    reach.heard();
    await reach.unanswered();
    expect(lookups()).toBe(2);
  });

  it('starts online with carried evidence and keeps it against the list', async () => {
    const { reach, published } = reachability({ online: false }, true);
    expect(reach.online).toBe(true);
    await reach.confirm();
    expect(reach.online).toBe(true);
    expect(published).toEqual([]);
  });

  it('drops the evidence when the hub loses contact', async () => {
    const { reach } = reachability({ online: false }, true);
    await reach.lostContact();
    expect(reach.online).toBe(false);
  });
});

describe('a cloud Xiaomi device the device list calls offline', () => {
  let world: World;

  beforeEach(async () => {
    world = await createWorld();
    const listed = world.cloud.devices.find((entry) => JSON.stringify(entry).includes(PURIFIER));
    if (typeof listed !== 'object' || listed === null || Array.isArray(listed)) {
      throw new Error('the purifier is not listed');
    }
    Object.assign(listed, { localip: '', isOnline: false });
  });

  afterEach(async () => {
    await destroyWorld(world);
  });

  it('is online once its cloud reads return values and stays online', async () => {
    world.cloud.cloudProperties.set(`${PURIFIER}/2.1`, true);
    world.cloud.cloudProperties.set(`${PURIFIER}/3.4`, 12);
    const adapter = await startAdapter(world);
    const purifierOf = (devices: readonly DiscoveredDevice[]): DiscoveredDevice | undefined =>
      devices.find((device) => device.externalId === PURIFIER);
    expect(purifierOf(await adapter.discover())?.online).toBe(false);
    const recorded = recorder();
    const online: boolean[] = [];
    world.unsubscribers.push(
      await adapter.subscribe({
        ...recorded.sink,
        online: (did, now): void => {
          if (did === PURIFIER) online.push(now);
        },
      }),
    );
    await waitFor(() => online.includes(true), 5000);
    for (const power of [false, true]) {
      world.cloud.cloudProperties.set(`${PURIFIER}/2.1`, power);
      await waitFor(
        () =>
          recorded.states.some(
            (state) =>
              state.externalId === PURIFIER &&
              state.capability === 'power' &&
              state.value === power,
          ),
        5000,
      );
    }
    await adapter.refresh([PURIFIER]);
    const rediscovered = purifierOf(await adapter.discover());
    expect(rediscovered?.details['transport']).toBe('cloud');
    expect(rediscovered?.online).toBe(true);
    expect(online).toEqual([true]);
  });

  it('stays offline while its cloud reads return only errors', async () => {
    const adapter = await startAdapter(world);
    await adapter.discover();
    const recorded = recorder();
    const online: boolean[] = [];
    world.unsubscribers.push(
      await adapter.subscribe({
        ...recorded.sink,
        online: (did, now): void => {
          if (did === PURIFIER) online.push(now);
        },
      }),
    );
    await waitFor(
      () =>
        world.harness.logs.filter(
          (record) =>
            record.event === 'xiaomi_device.property_unread' &&
            record.payload['did'] === PURIFIER &&
            record.payload['siid'] === 2 &&
            record.payload['piid'] === 1,
        ).length >= 3,
      5000,
    );
    expect(online).toEqual([]);
    expect(
      (await adapter.discover()).find((device) => device.externalId === PURIFIER)?.online,
    ).toBe(false);
  });
});

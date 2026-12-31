import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { iceServers, loginFor } from '../src/infrastructure/network/iceServers';

describe('ways through strict networks', () => {
  it('logs in to the open relay for a day, the way TURN servers check it', async () => {
    const now = Date.UTC(2030, 0, 1);
    const { username, credential } = await loginFor('secret', now);
    expect(Number(username.split(':')[0])).toBe(now / 1000 + 24 * 3600);
    expect(credential).toBe(createHmac('sha1', 'secret').update(username).digest('base64'));
  });

  it('has a relay that also works where only web pages get through', async () => {
    const relays = (await iceServers()).filter(({ username }) => username);
    expect(relays.length).toBeGreaterThan(1);
    expect(relays.flatMap(({ urls }) => urls).some((url) => /^turns:.*:443\?transport=tcp$/.test(url))).toBe(true);
    for (const { credential } of relays) expect(credential).toBeTruthy();
  });
});

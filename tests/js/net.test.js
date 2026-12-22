// A dropped connection is tried again; a missing file or a server that stays away is reported.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { getJSON } from '../../web/js/net.js';

const res = (body, ok = true) => ({ ok, status: ok ? 200 : 404, url: 'x', text: async () => body });
afterEach(() => vi.unstubAllGlobals());
describe('loading files', () => {
  it('tries again after dropped connections', async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(res('{"a":1}'));
    vi.stubGlobal('fetch', f); expect(await getJSON('x')).toEqual({ a: 1 }); expect(f).toHaveBeenCalledTimes(3);
  });
  it('does not retry a missing file, and gives up in the end', async () => {
    const f = vi.fn().mockResolvedValue(res('', false)); vi.stubGlobal('fetch', f); await expect(getJSON('x')).rejects.toThrow('404'); expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')); vi.stubGlobal('fetch', g); await expect(getJSON('x')).rejects.toThrow('Failed to fetch'); expect(g).toHaveBeenCalledTimes(4);
  });
});

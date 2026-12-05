import spotify, {
  attachBearer,
  createRetryOn429,
  DEFAULT_RETRY_AFTER_SECONDS,
} from '../../app/api/spotify';
import { ACCESS_TOKEN_KEY } from '../../app/auth/useSpotifyAuth';

const error429 = (retryAfter, extra = {}) => ({
  config: { url: '/me', ...extra },
  response: {
    status: 429,
    headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
  },
});

describe('attachBearer', () => {
  beforeEach(() => sessionStorage.clear());

  it('adds a Bearer header when a token is stored', () => {
    sessionStorage.setItem(ACCESS_TOKEN_KEY, 'abc123');
    const config = attachBearer({ headers: {} });
    expect(config.headers.Authorization).toBe('Bearer abc123');
  });

  it('sends no Authorization header when there is no token', () => {
    const config = attachBearer({ headers: {} });
    expect(Object.keys(config.headers)).not.toContain('Authorization');
  });

  it('removes a stale Authorization header when there is no token', () => {
    const config = attachBearer({ headers: { Authorization: 'Bearer old' } });
    expect(Object.keys(config.headers)).not.toContain('Authorization');
  });
});

// jest 27 has no advanceTimersByTimeAsync: advance, then let microtasks settle.
async function advance(ms) {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe('createRetryOn429', () => {
  let retry;
  let handler;

  beforeEach(() => {
    jest.useFakeTimers();
    retry = jest.fn().mockResolvedValue('retried');
    handler = createRetryOn429(retry);
  });

  afterEach(() => jest.useRealTimers());

  it('waits Retry-After seconds then re-issues the request once', async () => {
    const err = error429('2');
    const result = handler(err);

    await advance(1999);
    expect(retry).not.toHaveBeenCalled();
    await advance(1);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith(err.config);
    await expect(result).resolves.toBe('retried');
  });

  it('rejects a second 429 on the same request', async () => {
    const err = error429('1', { __retried429: true });
    await expect(handler(err)).rejects.toBe(err);
    expect(retry).not.toHaveBeenCalled();
  });

  it('marks the config so the retried request cannot retry again', async () => {
    const err = error429('1');
    const result = handler(err);
    await advance(1000);
    await result;
    await expect(handler(err)).rejects.toBe(err);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing', undefined],
    ['junk', 'soon'],
    ['empty', ''],
  ])('retries after the default when Retry-After is %s', async (_, value) => {
    const result = handler(error429(value));
    await advance(DEFAULT_RETRY_AFTER_SECONDS * 1000 - 1);
    expect(retry).not.toHaveBeenCalled();
    await advance(1);
    expect(retry).toHaveBeenCalledTimes(1);
    await result;
  });

  it('propagates a 401 untouched without retrying', async () => {
    const err = { config: {}, response: { status: 401, headers: {} } };
    await expect(handler(err)).rejects.toBe(err);
    expect(retry).not.toHaveBeenCalled();
  });

  it('propagates a network error with no response without retrying', async () => {
    const err = new Error('Network Error');
    err.config = {};
    await expect(handler(err)).rejects.toBe(err);
    expect(retry).not.toHaveBeenCalled();
  });
});

describe('spotify instance', () => {
  it('targets the Spotify Web API', () => {
    expect(spotify.defaults.baseURL).toBe('https://api.spotify.com/v1');
  });
});

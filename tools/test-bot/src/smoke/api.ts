/** An error's message, whatever was thrown. */
function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Read and parse a 2xx JSON body. A body cut off in transit fails with a bare
 * "Unterminated string in JSON at position N" (or undici's "terminated" when
 * the stream itself breaks) that names no request. Both are re-thrown naming
 * the method, the path and — for a parse failure — the byte count received.
 *
 * Nothing is retried: a truncated body from the API under test is a defect to
 * surface, not one to paper over on a green run, and re-sending a mutation
 * after a truncated response would apply it twice.
 */
async function parseJson<T>(method: string, path: string, res: Response): Promise<T> {
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    throw new Error(`${method} ${path} → body read failed: ${errMsg(err)}`, { cause: err });
  }
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    const bytes = Buffer.byteLength(text, 'utf8');
    throw new Error(`${method} ${path} → unparseable JSON (${bytes} bytes): ${errMsg(err)}`, {
      cause: err,
    });
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Per-request client timeout (TDB:4650). Without one, a request stuck behind
 * a server-side wait (discord.js's rate-limit queue in `createWebhook`) dies
 * at Node's 300s default as a bare `fetch failed` that names nothing, and the
 * server finishes the write after the test's cleanup already ran.
 */
export const REQUEST_TIMEOUT_MS = 90_000;

/**
 * ROK-1350 diagnostic: log undici's transport cause (`ECONNRESET`,
 * `UND_ERR_SOCKET`, …) of a failed fetch, which the rethrown message drops.
 */
function logTransportCause(method: string, path: string, err: unknown): void {
  const cause = err instanceof Error ? err.cause : undefined;
  if (!(cause instanceof Error)) return;
  const code = 'code' in cause && typeof cause.code === 'string' ? cause.code : 'none';
  console.warn(`[api] ${method} ${path} fetch failed: cause.code=${code} cause.message=${cause.message}`);
}

/**
 * `fetch`, bounded by `timeoutMs`, re-throwing any transport failure with the
 * verb and path in front. Never retries: a re-sent mutation could apply twice.
 */
async function fetchNamed(
  method: string,
  path: string,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    logTransportCause(method, path, err);
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new Error(`${method} ${path} → no response after ${timeoutMs}ms (client timeout)`, {
        cause: err,
      });
    }
    throw new Error(`${method} ${path} → ${errMsg(err)}`, { cause: err });
  }
}

interface LoginResponse {
  access_token: string;
  user: { id: number };
}

/** POST /auth/local; throws `Login failed: <status>` on a non-2xx. */
async function fetchLogin(
  baseUrl: string,
  email: string,
  password: string,
): Promise<LoginResponse> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  };
  const url = `${baseUrl}/auth/local`;
  const res = await fetchNamed('POST', '/auth/local', url, init, REQUEST_TIMEOUT_MS);
  if (!res.ok) throw new Error(`Login failed: ${res.status}`);
  return parseJson<LoginResponse>('POST', '/auth/local', res);
}

/**
 * The error a non-2xx response raises. GET and DELETE name the status only;
 * the mutating verbs append the response text.
 */
async function httpError(method: Method, path: string, res: Response): Promise<Error> {
  if (method === 'GET' || method === 'DELETE') {
    return new Error(`${method} ${path} → ${res.status}`);
  }
  const text = await res.text().catch(() => '');
  return new Error(`${method} ${path} → ${res.status}: ${text}`);
}

/** Thin HTTP client wrapping fetch with JWT auth. */
export class ApiClient {
  /** User ID from login response */
  userId = 0;

  /**
   * Mints a fresh token with the credentials `login()` was given. Unset on a
   * client built from a bare JWT, which therefore never re-logs in.
   */
  private relogin?: () => Promise<string>;

  /** The re-login in flight; every request that hit the same expiry awaits it. */
  private reloginInFlight: Promise<void> | undefined;

  /** @param timeoutMs - per-request limit; tests pass a small one. */
  constructor(
    private baseUrl: string,
    private token: string,
    private timeoutMs: number = REQUEST_TIMEOUT_MS,
  ) {}

  static async login(
    baseUrl: string,
    email: string,
    password: string,
  ): Promise<ApiClient> {
    const data = await fetchLogin(baseUrl, email, password);
    const client = new ApiClient(baseUrl, data.access_token);
    client.userId = data.user.id;
    client.relogin = async () =>
      (await fetchLogin(baseUrl, email, password)).access_token;
    return client;
  }

  async get<T = unknown>(path: string): Promise<T> {
    return parseJson<T>('GET', path, await this.request('GET', path));
  }

  /**
   * @param opts.timeoutMs - overrides the client's per-request limit, for a
   *   route that legitimately runs long (reset-to-seed, demo install).
   */
  async post<T = unknown>(
    path: string,
    body?: unknown,
    opts?: { timeoutMs?: number },
  ): Promise<T> {
    const json = body ? JSON.stringify(body) : undefined;
    const res = await this.request('POST', path, json, opts?.timeoutMs);
    return parseJson<T>('POST', path, res);
  }

  /** POST to a 204 No Content route: there is no body to parse. */
  async postNoContent(path: string, body?: unknown): Promise<void> {
    const json = body ? JSON.stringify(body) : undefined;
    await this.request('POST', path, json);
  }

  async put<T = unknown>(path: string, body: unknown): Promise<T> {
    const json = JSON.stringify(body);
    return parseJson<T>('PUT', path, await this.request('PUT', path, json));
  }

  async patch<T = unknown>(path: string, body: unknown): Promise<T> {
    const json = JSON.stringify(body);
    return parseJson<T>('PATCH', path, await this.request('PATCH', path, json));
  }

  async delete(path: string): Promise<void> {
    await this.request('DELETE', path);
  }

  /**
   * Send once and return the 2xx response, or throw the verb's error.
   *
   * A 401 on a login-made client means the JWT expired mid-suite (1h
   * lifetime): refresh the token (see `refreshToken`) and re-send ONCE. The
   * API rejects a 401 before any handler runs, so the re-send cannot apply a
   * mutation twice. A second 401 throws the normal error; a failed re-login
   * throws the original 401 error with the re-login failure as its cause.
   * No other status is ever re-sent.
   */
  private async request(
    method: Method,
    path: string,
    body?: string,
    timeoutMs: number = this.timeoutMs,
  ): Promise<Response> {
    const sentWith = this.token;
    let res = await this.send(method, path, body, timeoutMs);
    if (res.status === 401 && this.relogin) {
      const original = await httpError(method, path, res);
      try {
        await this.refreshToken(this.relogin, sentWith);
      } catch (err) {
        throw new Error(original.message, { cause: err });
      }
      res = await this.send(method, path, body, timeoutMs);
    }
    if (!res.ok) throw await httpError(method, path, res);
    return res;
  }

  /**
   * Replace the `stale` token, single-flight. One client is shared by up to
   * SMOKE_CONCURRENCY tests, so an expiry 401s every request in flight; each
   * re-logging in on its own would burst POST /auth/local, which is
   * rate-limited (10/min outside test envs) and would turn the expiry into a
   * 429. All of them await ONE re-login instead, and a request whose token
   * was already replaced after it was sent just re-sends.
   */
  private refreshToken(relogin: () => Promise<string>, stale: string): Promise<void> {
    if (this.token !== stale) return Promise.resolve();
    this.reloginInFlight ??= relogin()
      .then((fresh) => {
        this.token = fresh;
      })
      .finally(() => {
        this.reloginInFlight = undefined;
      });
    return this.reloginInFlight;
  }

  private send(
    method: Method,
    path: string,
    body: string | undefined,
    timeoutMs: number,
  ): Promise<Response> {
    const init: RequestInit = {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.token}`,
      },
      ...(body !== undefined && { body }),
    };
    return fetchNamed(method, path, `${this.baseUrl}${path}`, init, timeoutMs);
  }
}

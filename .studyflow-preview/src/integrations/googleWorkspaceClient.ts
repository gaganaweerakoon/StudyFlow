// The OAuth session cookie is shared across workspaces in the same browser origin.
export function withGoogleConnectionLock<T>(work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) {
    return Promise.reject(new GoogleWorkspaceApiError(
      400, 'transport_error', 'This browser cannot coordinate Google connections across tabs.',
    ));
  }
  return navigator.locks.request('studyflow-google-workspace-connection', work).then(value=>value);
}

export interface GoogleWorkspaceCalendarBindingSummary {
  calendarId: string;
  summary: string;
  timeZone: string;
  lastSyncedAt: string | null;
  ownedEventCount: number;
}

export interface GoogleWorkspaceStatusResponse {
  enabled: boolean;
  disabledReason: string | null;
  authenticated?: boolean;
  connected: boolean;
  accountSub: string | null;
  grantedScopes: string[];
  calendarBinding: GoogleWorkspaceCalendarBindingSummary | null;
}

export class GoogleWorkspaceApiError extends Error {
  readonly httpStatus: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(httpStatus: number, code: string, message: string, retryable = false) {
    super(message);
    this.name = 'GoogleWorkspaceApiError';
    this.httpStatus = httpStatus;
    this.code = code;
    this.retryable = retryable;
  }
}

export interface GoogleWorkspaceClientOptions {
  baseUrl?: string;
  getIdToken: () => Promise<string | null>;
  fetchImpl?: typeof globalThis.fetch;
}

export class GoogleWorkspaceClient {
  private readonly baseUrl: string;
  private readonly getIdToken: () => Promise<string | null>;
  private readonly fetchImpl: typeof globalThis.fetch;
  private cachedStatus: GoogleWorkspaceStatusResponse | null = null;

  constructor(options: GoogleWorkspaceClientOptions) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.getIdToken = options.getIdToken;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  getCachedStatus(): GoogleWorkspaceStatusResponse | null {
    return this.cachedStatus;
  }

  updateCachedCalendarBinding(patch: Partial<GoogleWorkspaceCalendarBindingSummary> & { calendarId: string }): void {
    if (!this.cachedStatus) return;
    const prev = this.cachedStatus.calendarBinding;
    this.cachedStatus = {
      ...this.cachedStatus,
      calendarBinding: {
        calendarId: patch.calendarId,
        summary: patch.summary ?? prev?.summary ?? 'StudyFlow',
        timeZone: patch.timeZone ?? prev?.timeZone ?? 'UTC',
        lastSyncedAt: patch.lastSyncedAt ?? prev?.lastSyncedAt ?? null,
        ownedEventCount: patch.ownedEventCount ?? prev?.ownedEventCount ?? 0,
      },
    };
  }

  private async requestJson<T>(
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown; requireAuth?: boolean; bodyLimit?: { bytes: number; message: string } },
  ): Promise<T> {
    const jsonBody = init.body === undefined ? undefined : JSON.stringify(init.body);
    if (jsonBody !== undefined && init.bodyLimit &&
        new TextEncoder().encode(jsonBody).byteLength > init.bodyLimit.bytes) {
      throw new GoogleWorkspaceApiError(413, 'size_limit_exceeded', init.bodyLimit.message);
    }
    const token = await this.getIdToken();
    if (init.requireAuth !== false && !token) {
      throw new GoogleWorkspaceApiError(
        401,
        'revoked',
        'Sign in to StudyFlow before using Google Workspace.',
        false,
      );
    }

    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method,
        headers,
        credentials: 'same-origin',
        ...(jsonBody !== undefined ? { body: jsonBody } : {}),
      });
    } catch {
      throw new GoogleWorkspaceApiError(
        0,
        'offline',
        'Network error while contacting StudyFlow server.',
        true,
      );
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }

    if (!response.ok) {
      throw new GoogleWorkspaceApiError(
        response.status,
        typeof payload.code === 'string' ? payload.code : 'transport_error',
        typeof payload.message === 'string'
          ? payload.message
          : `Request failed with HTTP ${response.status}.`,
        Boolean(payload.retryable),
      );
    }

    return payload as unknown as T;
  }

  async getStatus(): Promise<GoogleWorkspaceStatusResponse> {
    const status = await this.requestJson<GoogleWorkspaceStatusResponse>(
      '/api/integrations/google/status',
      { method: 'GET', requireAuth: false },
    );
    this.cachedStatus = status;
    return status;
  }

  async startOAuth(): Promise<{ authUrl: string }> {
    return this.requestJson<{ authUrl: string }>(
      '/api/integrations/google/oauth/start',
      { method: 'POST', body: {} },
    );
  }

  async disconnect(expectedAccountSub?: string): Promise<void> {
    const disconnect = async () => {
      if (expectedAccountSub && (await this.getStatus()).accountSub !== expectedAccountSub) {
        throw new GoogleWorkspaceApiError(409, 'wrong_account', 'The Google connection changed in another tab. Reload and try again.');
      }
      await this.requestJson<{ ok: boolean }>(
        '/api/integrations/google/oauth/disconnect',
        { method: 'POST', body: {} },
      );
      this.cachedStatus = this.cachedStatus
        ? { ...this.cachedStatus, connected: false, accountSub: null, grantedScopes: [] }
        : null;
    };
    return typeof window === 'undefined' ? disconnect() : withGoogleConnectionLock(disconnect);
  }

  async connectWithPopup(): Promise<GoogleWorkspaceStatusResponse> {
    if (typeof window === 'undefined') {
      throw new GoogleWorkspaceApiError(
        400,
        'transport_error',
        'Interactive Google sign-in requires a browser window.',
        false,
      );
    }

    const width = 520;
    const height = 640;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
    const popup = window.open(
      'about:blank',
      '_blank',
      `width=${width},height=${height},left=${left},top=${top},noopener=no`,
    );

    if (!popup) {
      throw new GoogleWorkspaceApiError(
        400,
        'popup_blocked',
        'Sign-in popup was blocked by your browser. Allow popups for StudyFlow and try again.',
        false,
      );
    }

    try {
      return await withGoogleConnectionLock(async () => {
        if (popup.closed) {
          throw new GoogleWorkspaceApiError(400, 'popup_closed', 'The Google sign-in window was closed.');
        }
        const status = await this.getStatus();
        if (!status.enabled) {
          throw new GoogleWorkspaceApiError(
            503, 'disabled', status.disabledReason ?? 'Live Google Workspace integrations are disabled on this server.',
          );
        }
        if (status.connected) return status;
        if (popup.closed) {
          throw new GoogleWorkspaceApiError(400, 'popup_closed', 'The Google sign-in window was closed.');
        }
        const { authUrl } = await this.startOAuth();
        popup.location.replace(authUrl);
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const cleanup = () => {
            window.removeEventListener('message', onMessage);
            window.clearInterval(pollTimer);
            window.clearTimeout(timeoutTimer);
          };

          const finishResolve = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve();
          };

          const finishReject = (err: Error) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
          };

          const onMessage = (event: MessageEvent) => {
            if (event.origin !== window.location.origin || event.source !== popup) return;
            const data = event.data as
              | { type?: string; ok?: boolean; errorCode?: string; message?: string }
              | null;
            if (!data || data.type !== 'studyflow:google-oauth-result') return;
            if (data.ok) {
              finishResolve();
            } else {
              finishReject(
                new GoogleWorkspaceApiError(
                  400,
                  data.errorCode ?? 'oauth_error',
                  data.message ?? 'Google connection was not completed.',
                  false,
                ),
              );
            }
          };

          const pollTimer = window.setInterval(() => {
            if (popup.closed) {
              finishResolve();
            }
          }, 350);

          const timeoutTimer = window.setTimeout(() => {
            try {
              if (!popup.closed) popup.close();
            } catch {
              // ignore
            }
            finishReject(
              new GoogleWorkspaceApiError(
                408,
                'timeout',
                'Google sign-in timed out. Try connecting again.',
                true,
              ),
            );
          }, 180_000);

          window.addEventListener('message', onMessage);
        });

        return this.getStatus();
      });
    } finally {
      if (!popup.closed) popup.close();
    }
  }

  post<T>(path: string, body: unknown, bodyLimit?: { bytes: number; message: string }): Promise<T> {
    return this.requestJson<T>(path, { method: 'POST', body, bodyLimit });
  }

  get<T>(path: string): Promise<T> {
    return this.requestJson<T>(path, { method: 'GET' });
  }
}

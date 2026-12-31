// Raw upstream diagnostics can include request URLs, identifiers and excerpts.
export function requestFailure(status?: number): string {
  switch (status) {
    case 401:
    case 403: return 'Check your connection and access key in AI Settings, then retry.';
    case 413: return 'This request is too large. Remove a file or send a shorter section.';
    case 400:
    case 422: return 'Pip couldn’t read this request. Try a shorter message or a different file.';
    case 404: return 'Choose another model in AI Settings and retry.';
    case 408:
    case 504: return 'The request timed out. Retry or send a smaller section.';
    case 429: return 'You’ve reached the request limit. Wait for the countdown, then retry.';
    case 500:
    case 502:
    case 503: return 'Pip’s online service is temporarily unavailable. Try again shortly.';
    default: return 'Pip couldn’t finish the reply. Check your connection and retry.';
  }
}

export class RequestFailure extends Error {
  constructor(status?: number) {
    super(requestFailure(status));
  }
}

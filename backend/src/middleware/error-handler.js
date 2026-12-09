export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof ApiError) {
    const { status, code, message, details } = error;
    return res.status(status).json({ error: { code, message, details } });
  }
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body contains invalid JSON.' } });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'Request body is too large.' } });
  }
  if (error.status === 415) {
    return res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported request body format.' } });
  }
  if (error instanceof URIError) {
    return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid URL encoding.' } });
  }

  console.error('Unexpected API error:', error.name);
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
}

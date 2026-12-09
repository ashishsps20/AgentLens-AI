import { ApiError } from './error-handler.js';
import { serverCredentials } from '../config.js';
import { readAuthCookies } from './auth.js';
import { jsonContainsCredential } from '../execution/trace.js';

export function validate(schemas) {
  return (req, res, next) => {
    const input = {};
    const details = [];
    const credentials = [...serverCredentials(), ...Object.values(readAuthCookies(req))];
    if (schemas.body && jsonContainsCredential(req.body, credentials)) {
      return next(new ApiError(400, 'SENSITIVE_INPUT', 'Remove server credentials from the request body.'));
    }

    for (const [key, schema] of Object.entries(schemas)) {
      const result = schema.safeParse(req[key]);
      if (result.success) {
        input[key] = result.data;
      } else {
        details.push(...result.error.issues.map((issue) => ({
          path: [key, ...issue.path],
          message: issue.message,
        })));
      }
    }

    if (details.length) {
      return next(new ApiError(400, 'INVALID_REQUEST', 'Request validation failed.', details));
    }
    res.locals.input = input;
    return next();
  };
}

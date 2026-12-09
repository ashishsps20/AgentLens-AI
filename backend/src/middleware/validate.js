import { ApiError } from './error-handler.js';

export function validate(schemas) {
  return (req, res, next) => {
    const input = {};
    const details = [];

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

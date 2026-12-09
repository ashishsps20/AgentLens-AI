import { z } from 'zod';
import { isSafeToolField } from './definition.js';
import { ToolExecutionError } from './execution-error.js';

const calendarDate = z.iso.date();

function invalid(message) {
  throw new ToolExecutionError('INVALID_ARGUMENTS', message);
}

export function validateToolArguments(args, schema, maxBytes) {
  if (!args || (Object.getPrototypeOf(args) !== Object.prototype && Object.getPrototypeOf(args) !== null)) {
    invalid('Tool arguments must be a JSON object.');
  }

  const keys = Reflect.ownKeys(args);
  const required = schema.required ?? [];
  if (keys.some((key) => typeof key !== 'string' || !isSafeToolField(key) || !Object.hasOwn(schema.properties, key))) {
    invalid('Tool arguments contain an undeclared or unsafe field.');
  }
  if (required.some((name) => !Object.hasOwn(args, name))) invalid('A required tool argument is missing.');

  let stringBytes = 0;
  for (const name of keys) {
    const { type, format, minimum, maximum } = schema.properties[name];
    const property = Object.getOwnPropertyDescriptor(args, name);
    if (!property.enumerable || !Object.hasOwn(property, 'value')) invalid('Tool arguments must be JSON values.');
    const { value } = property;
    if ((type === 'integer' && !Number.isSafeInteger(value))
        || (type === 'number' && !Number.isFinite(value))
        || ((type === 'string' || type === 'boolean') && typeof value !== type)) {
      invalid(`Argument "${name}" must be of type ${type}.`);
    }
    if ((minimum !== undefined && value < minimum) || (maximum !== undefined && value > maximum)) {
      invalid(`Argument "${name}" is outside the allowed range.`);
    }
    if (format === 'date' && !calendarDate.safeParse(value).success) {
      invalid(`Argument "${name}" must be a valid calendar date in YYYY-MM-DD format.`);
    }
    if (typeof value === 'string') {
      stringBytes += Buffer.byteLength(value);
      if (stringBytes > maxBytes) invalid('Tool arguments exceed the byte limit.');
    }
  }
  if (Buffer.byteLength(JSON.stringify(args)) > maxBytes) invalid('Tool arguments exceed the byte limit.');
}

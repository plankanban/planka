/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const MAX_STRING_ID = '9223372036854775807';
const ID_REGEX = /^[1-9][0-9]*$/;
const ISO_8601_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2}))?$/;

class McpToolError extends Error {
  constructor(message, code = 'TOOL_ERROR') {
    super(message);
    this.name = 'McpToolError';
    this.code = code;
  }
}

const isValidId = (value) =>
  typeof value === 'string' &&
  value.length <= MAX_STRING_ID.length &&
  ID_REGEX.test(value) &&
  (value.length < MAX_STRING_ID.length || value <= MAX_STRING_ID);

const assertPlainObject = (value, fieldName = 'arguments') => {
  if (value === undefined || value === null) {
    return {};
  }

  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new McpToolError(`${fieldName} must be an object`, 'INVALID_PARAMS');
  }

  return value;
};

const assertId = (value, fieldName, { required = true, allowNull = false } = {}) => {
  if (value === undefined) {
    if (required) {
      throw new McpToolError(`${fieldName} is required`, 'INVALID_PARAMS');
    }
    return undefined;
  }

  if (value === null) {
    if (allowNull) {
      return null;
    }
    throw new McpToolError(`${fieldName} cannot be null`, 'INVALID_PARAMS');
  }

  if (!isValidId(value)) {
    throw new McpToolError(`${fieldName} must be a valid PLANKA record ID`, 'INVALID_PARAMS');
  }

  return value;
};

const assertString = (
  value,
  fieldName,
  { required = false, allowNull = false, allowEmpty = false, maxLength } = {},
) => {
  if (value === undefined) {
    if (required) {
      throw new McpToolError(`${fieldName} is required`, 'INVALID_PARAMS');
    }
    return undefined;
  }

  if (value === null) {
    if (allowNull) {
      return null;
    }
    throw new McpToolError(`${fieldName} cannot be null`, 'INVALID_PARAMS');
  }

  if (typeof value !== 'string') {
    throw new McpToolError(`${fieldName} must be a string`, 'INVALID_PARAMS');
  }

  if (!allowEmpty && value.trim().length === 0) {
    throw new McpToolError(`${fieldName} must be a non-empty string`, 'INVALID_PARAMS');
  }

  if (maxLength !== undefined && value.length > maxLength) {
    throw new McpToolError(
      `${fieldName} must be at most ${maxLength} characters`,
      'INVALID_PARAMS',
    );
  }

  return value;
};

const assertBoolean = (value, fieldName, { required = false, allowNull = false } = {}) => {
  if (value === undefined) {
    if (required) {
      throw new McpToolError(`${fieldName} is required`, 'INVALID_PARAMS');
    }
    return undefined;
  }

  if (value === null) {
    if (allowNull) {
      return null;
    }
    throw new McpToolError(`${fieldName} cannot be null`, 'INVALID_PARAMS');
  }

  if (typeof value !== 'boolean') {
    throw new McpToolError(`${fieldName} must be a boolean`, 'INVALID_PARAMS');
  }

  return value;
};

const assertNumber = (
  value,
  fieldName,
  { required = false, allowNull = false, min, max, integer = false } = {},
) => {
  if (value === undefined) {
    if (required) {
      throw new McpToolError(`${fieldName} is required`, 'INVALID_PARAMS');
    }
    return undefined;
  }

  if (value === null) {
    if (allowNull) {
      return null;
    }
    throw new McpToolError(`${fieldName} cannot be null`, 'INVALID_PARAMS');
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new McpToolError(`${fieldName} must be a finite number`, 'INVALID_PARAMS');
  }

  if (integer && !Number.isInteger(value)) {
    throw new McpToolError(`${fieldName} must be an integer`, 'INVALID_PARAMS');
  }

  if (min !== undefined && value < min) {
    throw new McpToolError(`${fieldName} must be at least ${min}`, 'INVALID_PARAMS');
  }

  if (max !== undefined && value > max) {
    throw new McpToolError(`${fieldName} must be at most ${max}`, 'INVALID_PARAMS');
  }

  return value;
};

const assertEnum = (value, fieldName, allowedValues, { required = false } = {}) => {
  if (value === undefined) {
    if (required) {
      throw new McpToolError(`${fieldName} is required`, 'INVALID_PARAMS');
    }
    return undefined;
  }

  if (!allowedValues.includes(value)) {
    throw new McpToolError(
      `${fieldName} must be one of: ${allowedValues.join(', ')}`,
      'INVALID_PARAMS',
    );
  }

  return value;
};

const assertIsoDate = (value, fieldName, { required = false, allowNull = false } = {}) => {
  if (value === undefined) {
    if (required) {
      throw new McpToolError(`${fieldName} is required`, 'INVALID_PARAMS');
    }
    return undefined;
  }

  if (value === null) {
    if (allowNull) {
      return null;
    }
    throw new McpToolError(`${fieldName} cannot be null`, 'INVALID_PARAMS');
  }

  if (
    typeof value !== 'string' ||
    !ISO_8601_DATE_REGEX.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new McpToolError(
      `${fieldName} must be a valid ISO 8601 date-time string`,
      'INVALID_PARAMS',
    );
  }

  return new Date(value).toISOString();
};

module.exports = {
  McpToolError,
  isValidId,
  assertPlainObject,
  assertId,
  assertString,
  assertBoolean,
  assertNumber,
  assertEnum,
  assertIsoDate,
};

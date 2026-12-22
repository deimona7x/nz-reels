'use strict';

class ServiceError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'ServiceError';
    this.public = true;
    this.code = options.code || 'SERVICE_ERROR';
    this.retryable = options.retryable !== false;
    this.cause = options.cause;
  }
}

module.exports = { ServiceError };

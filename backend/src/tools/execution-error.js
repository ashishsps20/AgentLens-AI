export class ToolExecutionError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

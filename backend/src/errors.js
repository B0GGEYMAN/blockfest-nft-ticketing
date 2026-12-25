/** An error that is safe to show to the client. `code` is stable; `message` is for people. */
export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

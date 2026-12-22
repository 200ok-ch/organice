// The sync back-end refused to write a file because it changed since
// organice downloaded it, or, for a new file, because it already exists.
export default class FileChangedError extends Error {
  constructor(message = 'The file changed on the server.') {
    super(message);
    this.name = 'FileChangedError';
  }
}

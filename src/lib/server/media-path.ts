/** Whether a stored file is in the account's own folder. */
export function ownsPath(owner: string, path: unknown): path is string {
  return typeof path === 'string' && path.length <= 500 && path.startsWith(owner + '/') &&
    path.split('/').every(part => part && part !== '.' && part !== '..') && !/[\x00-\x1f\\]/.test(path);
}

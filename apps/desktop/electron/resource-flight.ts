// Share only pending work. The next call retries failures or rechecks the durable cache.
export function sharePending<T>(
  requests: Map<string, Promise<T>>,
  key: string,
  start: () => Promise<T>,
): Promise<T> {
  const existing = requests.get(key);
  if (existing) return existing;
  const request = start().finally(() => requests.delete(key));
  requests.set(key, request);
  return request;
}

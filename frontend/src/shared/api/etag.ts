const etags = new Map<string, string>();

export function rememberEtag(name: string, etag: string) {
  etags.set(name, etag);
}

export function currentEtag(name: string): string | undefined {
  return etags.get(name);
}

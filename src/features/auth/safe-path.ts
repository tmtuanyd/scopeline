/** Where to go after signing in. Only a path on this site: anything else could send people to a copycat. */
export function safePath(value: string | undefined, fallback: string): string {
  if (!value || !value.startsWith("/") || /^\/[/\\]/.test(value) || /[\\\s]/.test(value)) return fallback;
  return value;
}

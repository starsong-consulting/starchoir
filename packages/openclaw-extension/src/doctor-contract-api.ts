export function normalizeCompatibilityConfig<T>({ cfg }: { cfg: T }): { config: T; changes: string[] } {
  return { config: cfg, changes: [] };
}

export const LAUNCH_DEFAULTS_KEY = 'starchoir-launch-defaults-v1';
export interface LaunchDefaults { machine: string; cwd: string; label?: string; }
export function validLaunchDirectory(value: string) { return value.length <= 4096 && (value.startsWith('/') || value === '~' || value.startsWith('~/')) && !/[\x00-\x1f\x7f]/.test(value); }
export function parseLaunchDefaults(raw: string | null): LaunchDefaults | undefined {
  if (!raw || raw.length > 8192) return;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value.machine !== 'string' || value.machine.length > 128 || /[\x00-\x1f\x7f]/.test(value.machine) || typeof value.cwd !== 'string' || !validLaunchDirectory(value.cwd)) return;
    return { machine: value.machine, cwd: value.cwd, ...(typeof value.label === 'string' && value.label.length <= 256 ? { label: value.label } : {}) };
  } catch { return; }
}

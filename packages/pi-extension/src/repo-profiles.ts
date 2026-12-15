import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoProfilesFile, type RepoProfilesReport } from '../../protocol/src/agent-profiles.ts';

export function readRepoProfiles(cwd: string): RepoProfilesReport {
  try {
    const value = JSON.parse(readFileSync(join(cwd, '.starchoir', 'profiles.json'), 'utf8'));
    const parsed = repoProfilesFile.safeParse(value);
    if (!parsed.success) return { status: 'invalid', error: parsed.error.issues[0]?.message.slice(0, 500) ?? 'Invalid profiles.' };
    return { status: 'ok', profiles: parsed.data.profiles };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid', error: 'Could not read valid JSON from .starchoir/profiles.json.' };
  }
}

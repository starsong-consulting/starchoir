import { z } from 'zod';
import type { Store } from './store.ts';
import { MAX_MODEL_KEY } from '../../../packages/protocol/src/index.ts';

export const MAX_PINNED_MODELS = 100;
export const pinnedModels = z.array(z.string().min(1).max(MAX_MODEL_KEY).regex(/^[^\x00-\x1f\x7f]*$/)).max(MAX_PINNED_MODELS);
export const pinnedModelMutation = z.object({ models: pinnedModels, revision: z.number().int().nonnegative() }).strict();
export type PinnedModelMutation = z.infer<typeof pinnedModelMutation>;

export class PinnedModelError extends Error { constructor(public status: number, message: string) { super(message); } }

/** One coordinator-wide list, shared by every host and browser that connects here. */
export class PinnedModels {
  constructor(private store: Store) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS pinned_models(id INTEGER PRIMARY KEY CHECK(id=1), models TEXT NOT NULL, revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO pinned_models VALUES(1,'[]',0);`);
  }
  read(): { models: string[]; revision: number } {
    const row = this.store.db.prepare('SELECT models,revision FROM pinned_models WHERE id=1').get() as { models: string; revision: number };
    return { models: JSON.parse(row.models) as string[], revision: row.revision };
  }
  mutate(input: unknown): { models: string[]; revision: number } {
    const data = pinnedModelMutation.parse(input);
    return this.store.transaction(() => {
      const current = this.read();
      if (current.revision !== data.revision) throw new PinnedModelError(409, 'Pinned models changed elsewhere. Reopen the model picker and try again.');
      const models = [...new Set(data.models)];
      this.store.db.prepare('UPDATE pinned_models SET models=?,revision=revision+1 WHERE id=1').run(JSON.stringify(models));
      return { models, revision: current.revision + 1 };
    });
  }
}

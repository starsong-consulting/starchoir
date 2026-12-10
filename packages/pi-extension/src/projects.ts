import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { projectPlan } from '../../protocol/src/projects.ts';
import type { AgentClient } from './client.ts';

export function projectTools(pi: ExtensionAPI, client: () => AgentClient | undefined) {
  if (typeof pi.registerTool !== 'function') return;
  pi.registerTool({
    name: 'project_inventory', label: 'Project inventory',
    description: 'Read the connected Pi sessions and the current Starchoir project hierarchy from the coordinator. Use this before proposing projects. Values contain session names, paths, activity state and project assignments, not conversation text. Propose a hierarchy that fits the work; projects may contain nested subprojects and many session-sized tasks.',
    parameters: Type.Object({}),
    execute: async (_id, _params, signal) => {
      const state = await client()?.projectState(signal);
      return state ? { content: [{ type: 'text', text: JSON.stringify(state) }], details: { sessions: state.sessions.length, projects: state.projects.length } } : { content: [{ type: 'text', text: 'Project inventory unavailable. Connect this Pi session to the coordinator first.' }], details: { sessions: 0, projects: 0 } };
    },
  });
  pi.registerTool({
    name: 'project_apply', label: 'Apply project plan',
    description: 'Create or update Starchoir projects and assign connected sessions to them. Pass a JSON object: {"projects":[{"key":"optional-stable-key","name":"Project name","description":"optional","parent":null}],"assignments":[{"machine":"...","localId":"...","project":"key-or-name"}]}. Projects must appear parent-before-child. Existing manual assignments are preserved. This updates the coordinator and mirrors projects to Bretto when configured.',
    parameters: Type.Object({ plan: Type.String({ minLength: 2, maxLength: 200_000, description: 'JSON plan matching the documented shape.' }) }),
    execute: async (_id, params, signal) => {
      let parsed: unknown; try { parsed = JSON.parse(params.plan); } catch { return { content: [{ type: 'text', text: 'Project plan is not valid JSON.' }], details: { error: 'invalid_json' } }; }
      const plan = projectPlan.safeParse(parsed); if (!plan.success) return { content: [{ type: 'text', text: 'Project plan does not match the required shape.' }], details: { error: 'invalid_plan' } };
      const result = await client()?.applyProjects(plan.data, signal);
      return result ? { content: [{ type: 'text', text: 'error' in result ? `Project update failed: ${result.error}.` : `Projects applied: ${result.created} created, ${result.updated} updated, ${result.assignments} assignments.` }], details: result } : { content: [{ type: 'text', text: 'Project update unavailable. Connect this Pi session to the coordinator first.' }], details: { error: 'unavailable' } };
    },
  });
}

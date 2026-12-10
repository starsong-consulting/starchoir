import { randomUUID } from 'node:crypto';
import type { Projects } from './projects.ts';
import type { Project } from '../../../packages/protocol/src/projects.ts';

const ENDPOINT = 'https://bretto.org/api/graphql';
const PROJECT_MARK = '<!-- starchoir:project:';
const SESSION_MARK = '<!-- starchoir:session:';
const projectMarker = (id: string) => `${PROJECT_MARK}${id} -->`;
const sessionMarker = (machine: string, localId: string) => `${SESSION_MARK}${encodeURIComponent(machine)}/${encodeURIComponent(localId)} -->`;
interface BrettoCard { id: string; title: string; description: string | null; listId: string; parentId: string | null; position: string; updatedAt: string; archived: boolean }
interface BrettoList { id: string; name: string; cards: BrettoCard[] }
interface BrettoBoard { id: string; name: string; workspaceId: string; lists: BrettoList[] }

export function brettoBoard(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.origin !== 'https://bretto.org' || url.username || url.password || url.search || url.hash || !/^\/[A-Za-z0-9_-]+\/boards\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return;
    const parts = url.pathname.split('/').filter(Boolean);
    return { boardId: parts[2], boardUrl: `https://bretto.org/${parts[0]}/boards/${parts[2]}` };
  } catch { return; }
}
async function graphql<T>(token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20_000) });
  const text = await response.text();
  if (text.length > 2_000_000) throw new Error('Bretto response too large');
  let data: { data?: T; errors?: { message?: string }[] };
  try { data = JSON.parse(text) as typeof data; } catch { throw new Error(`Bretto returned ${response.status}`); }
  if (!response.ok || data.errors?.length || !data.data) throw new Error(data.errors?.[0]?.message?.slice(0, 300) || `Bretto request failed (${response.status})`);
  return data.data;
}
const BOARD_QUERY = `query($id:ID!){board(id:$id){id name workspaceId lists{id name cards(includeArchived:true){id title description listId parentId position updatedAt archived}}}}`;
const CREATE_LIST = `mutation($boardId:ID!,$name:String!){createList(boardId:$boardId,name:$name){id name}}`;
const CREATE_CARD = `mutation($listId:ID!,$title:String!){createCard(listId:$listId,title:$title){id title description listId parentId position updatedAt}}`;
const UPDATE_CARD = `mutation($id:ID!,$title:String,$description:String){updateCard(id:$id,title:$title,description:$description){id title description parentId updatedAt}}`;
const SET_PARENT = `mutation($cardId:ID!,$parentId:ID){setCardParent(cardId:$cardId,parentId:$parentId){id parentId updatedAt}}`;

export class BrettoSync {
  constructor(private projects: Projects) {}
  async verify(boardUrl: string, token: string) {
    const board = brettoBoard(boardUrl); if (!board) throw new Error('Enter a Bretto board URL');
    await graphql<{ board: BrettoBoard | null }>(token, BOARD_QUERY, { id: board.boardId }).then(value => { if (!value.board) throw new Error('Bretto board not found or not accessible'); });
    return board;
  }
  async sync() {
    const config = this.projects.brettoConfig(); if (!config.token || !config.boardId) throw new Error('Bretto is not configured');
    const board = (await graphql<{ board: BrettoBoard | null }>(config.token, BOARD_QUERY, { id: config.boardId })).board;
    if (!board) throw new Error('Bretto board not found');
    let lists = board.lists.filter(list => !list.name.startsWith('Archived'));
    const ensure = async (name: string) => {
      const found = lists.find(list => list.name === name); if (found) return found;
      const created = await graphql<{ createList: { id: string; name: string } }>(config.token!, CREATE_LIST, { boardId: board.id, name });
      const list = { ...created.createList, cards: [] }; lists = [...lists, list]; return list;
    };
    const projectList = await ensure('Projects'); const sessionList = await ensure('Sessions');
    // Cards marked before the renames carry conning: or pi-remote: markers.
    const cards = lists.flatMap(list => list.cards.map(card => ({ ...card, description: card.description?.replaceAll('<!-- conning:', '<!-- starchoir:').replaceAll('<!-- pi-remote:', '<!-- starchoir:') ?? null, listName: list.name })));
    const cardById = new Map(cards.map(card => [card.id, card])); const projects = this.projects.projects(); const byId = new Map(projects.map(project => [project.id, project]));
    const markerId = (description: string | null, prefix: string) => { if (!description) return undefined; const start = description.indexOf(prefix); if (start < 0) return undefined; const end = description.indexOf(' -->', start + prefix.length); return end < 0 ? undefined : description.slice(start + prefix.length, end); };
    const clean = (description: string | null) => (description ?? '').replace(/<!-- starchoir:(?:project|session):[^>]*-->\s*/g, '').trim();
    const projectCards = cards.filter(card => markerId(card.description, PROJECT_MARK));
    const sessionCards = cards.filter(card => markerId(card.description, SESSION_MARK));
    const cardProject = new Map<string, string>(); for (const card of projectCards) { const id = markerId(card.description, PROJECT_MARK)!; if (/^[a-f0-9-]{36}$/i.test(id) && !byId.has(id)) { byId.set(id, { id, parentId: null, name: card.title, description: clean(card.description), revision: 1, updated: Date.parse(card.updatedAt) || Date.now(), source: 'bretto', brettoCardId: card.id, syncState: 'synced' }); } cardProject.set(card.id, id); }
    for (const project of byId.values()) {
      const card = project.brettoCardId ? cardById.get(project.brettoCardId) : projectCards.find(candidate => markerId(candidate.description, PROJECT_MARK) === project.id);
      if (card) { project.brettoCardId = card.id; if (Date.parse(card.updatedAt) > project.updated) { this.projects.update(project.id, { name: card.title, description: clean(card.description) }, 'bretto'); } }
    }
    let pushed = 0; let pulled = 0;
    for (const project of this.projects.projects()) {
      const current = project.brettoCardId ? cardById.get(project.brettoCardId) : undefined;
      if (!current) {
        const created = await graphql<{ createCard: BrettoCard }>(config.token, CREATE_CARD, { listId: projectList.id, title: project.name }); const card = created.createCard;
        await graphql(config.token, UPDATE_CARD, { id: card.id, title: project.name, description: `${projectMarker(project.id)}${project.description ? ` ${project.description}` : ''}` });
        this.projects.link(project.id, card.id, projectList.id); pushed++;
      } else if (project.syncState !== 'synced' || Date.parse(current.updatedAt) < project.updated) {
        await graphql(config.token, UPDATE_CARD, { id: current.id, title: project.name, description: `${projectMarker(project.id)}${project.description ? ` ${project.description}` : ''}` }); pushed++;
      }
    }
    const refreshed = this.projects.projects(); const projectCardById = new Map(refreshed.filter(project => project.brettoCardId).map(project => [project.brettoCardId!, project]));
    for (const card of projectCards) { const remoteParent = card.parentId ? cardProject.get(card.parentId) : undefined; const project = projectCardById.get(card.id); if (project && remoteParent && remoteParent !== project.parentId && cardProject.has(card.parentId!)) { const parent = byId.get(remoteParent); if (parent) this.projects.update(project.id, { parentId: parent.id }, 'bretto'); pulled++; } }
    const assignments = this.projects.assignments(); const assigned = new Set(assignments.map(assignment => `${assignment.machine}/${assignment.localId}`));
    for (const assignment of assignments) {
      const project = this.projects.projects().find(value => value.id === assignment.projectId); if (!project?.brettoCardId) continue;
      const marker = sessionMarker(assignment.machine, assignment.localId); const existing = sessionCards.find(card => markerId(card.description, SESSION_MARK)?.replace(/\//, '/') === `${assignment.machine}/${assignment.localId}`);
      if (!existing) { const created = await graphql<{ createCard: BrettoCard }>(config.token, CREATE_CARD, { listId: sessionList.id, title: assignment.localId }); await graphql(config.token, UPDATE_CARD, { id: created.createCard.id, title: assignment.localId, description: `${marker} ${assignment.machine}` }); await graphql(config.token, SET_PARENT, { cardId: created.createCard.id, parentId: project.brettoCardId }); pushed++; }
      else { if (existing.parentId !== project.brettoCardId) { await graphql(config.token, SET_PARENT, { cardId: existing.id, parentId: project.brettoCardId }); pushed++; } if (clean(existing.description) !== assignment.machine) { await graphql(config.token, UPDATE_CARD, { id: existing.id, title: assignment.localId, description: `${marker} ${assignment.machine}` }); pushed++; } }
    }
    for (const card of sessionCards) {
      const identity = markerId(card.description, SESSION_MARK); if (!identity) continue; const [machine, localId] = identity.split('/').map(decodeURIComponent); if (!machine || !localId || assigned.has(`${machine}/${localId}`)) continue;
      const parentProject = card.parentId ? projectCards.find(projectCard => projectCard.id === card.parentId) : undefined; const id = parentProject ? markerId(parentProject.description, PROJECT_MARK) : undefined;
      if (id && byId.has(id)) { this.projects.assign(machine, localId, id, 'bretto'); pulled++; }
    }
    this.projects.setSyncResult(pushed, pulled, '');
    return { pushed, pulled };
  }
}

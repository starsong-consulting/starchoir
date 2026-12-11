import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePeerInput, peerInput, type MessageProvenance } from '../packages/protocol/src/messages.ts';

const machine = '52aafc15-0586-4104-8afd-d0967a72314f', runtime = 'c9847f59-8b8b-4e10-8cf8-40149f320ae9', id = '1606e829-dd6f-42ec-b0bc-a324ab24e2bb';
const coordinator = (extra: Partial<MessageProvenance> = {}): MessageProvenance => ({ source: 'coordinator', origin: 'agent', trust: 'authenticated', id, threadId: id,
  sender: { id: `${machine}/${runtime}/claude:abc`, name: 'docs writer' }, ...extra });

test('peer prompts in a transcript turn back into the message, its sender and family relation', () => {
  const plain = parsePeerInput(peerInput(coordinator(), 'Line one\nLine two'));
  assert.equal(plain?.text, 'Line one\nLine two');
  assert.deepEqual(plain?.provenance.sender, { id: `${machine}/claude:abc`, name: 'docs writer' });
  assert.equal(plain?.provenance.source, 'coordinator'); assert.equal(plain?.provenance.thread, undefined); assert.equal(plain?.provenance.threadId, id);

  assert.deepEqual(parsePeerInput(peerInput(coordinator({ thread: { relation: 'parent' } }), 'Do it'))?.provenance.thread, { relation: 'parent' });
  assert.deepEqual(parsePeerInput(peerInput(coordinator({ thread: { relation: 'child', report: true, title: 'Fix (the) build' } }), 'Done'))?.provenance.thread, { relation: 'child', report: true, title: 'Fix (the) build' });
  assert.deepEqual(parsePeerInput(peerInput(coordinator({ thread: { relation: 'sibling', title: 'Docs' } }), 'Hi'))?.provenance.thread, { relation: 'sibling', title: 'Docs' });
  const intercom = parsePeerInput(peerInput({ source: 'intercom', origin: 'agent', trust: 'local-extension', id: 'x1', sender: { id: 'local:7', name: 'Shell' } }, 'Ping'));
  assert.equal(intercom?.provenance.source, 'intercom'); assert.equal(intercom?.provenance.sender.id, 'local:7');
  const relay = parsePeerInput(peerInput(coordinator({ operator: { at: 0, user: 'alex', excerpt: 'please' } }), 'Relay'));
  assert.equal(relay?.text, 'Relay');
});

test('prompts written before the rename still parse, and ordinary prompts do not', () => {
  const old = `Message from Chat client via Conning (reply with remote_reply, replyTo=${id})\n${JSON.stringify({ sender: { name: 'Chat client', machine, localId: 'claude:r', runtime }, threadId: id, text: 'Thanks.' })}`;
  assert.deepEqual(parsePeerInput(old)?.provenance.sender, { id: `${machine}/claude:r`, name: 'Chat client' });
  assert.equal(parsePeerInput('Message from Alex via email (reply soon)\n{"text":"x","sender":{"name":"a"}}'), undefined);
  assert.equal(parsePeerInput(`Message from A via Starchoir (reply with remote_reply, replyTo=${id})\nnot json`), undefined);
  assert.equal(parsePeerInput(`Message from A via Starchoir (reply with remote_reply, replyTo=${id})\n{"sender":{"name":"A"}}`), undefined);
  assert.equal(parsePeerInput('Just a prompt'), undefined);
});

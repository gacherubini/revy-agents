import test from 'node:test';
import assert from 'node:assert/strict';
import { readChats } from './chat-import.mjs';

const T = Date.parse('2026-05-04T10:00:00Z') / 1000;
const node = (id, parent, role, text, extra = {}) => [id, { id, parent, message: { id, author: { role }, create_time: T + Number(id.slice(1)), content: { content_type: 'text', parts: [text] }, ...extra } }];
const gpt = (nodes, extra = {}) => ({ conversation_id: 'c1', title: 'Garden', create_time: T, update_time: T + 60, current_node: nodes.at(-1)[0], mapping: Object.fromEntries(nodes), ...extra });
const said = (chats) => chats[0].messages.map((m) => [m.role, m.texto]);

test('ChatGPT: the branch that was on screen last, in order, with the time of each message', () => {
  const chat = gpt([
    ['root', { id: 'root', parent: null, message: null }],
    node('m1', 'root', 'user', 'When do I plant tomatoes?'), node('m2', 'm1', 'assistant', 'In April.'), node('m4', 'm1', 'assistant', 'In May.'),
    node('m3', 'm2', 'user', 'Thanks'),
  ]);
  assert.deepEqual(readChats([chat]), [{ from: 'chatgpt:c1', title: 'Garden', when: (T + 60) * 1000, messages: [
    { role: 'user', texto: 'When do I plant tomatoes?', quando: (T + 1) * 1000 }, { role: 'assistant', texto: 'In April.', quando: (T + 2) * 1000 }, { role: 'user', texto: 'Thanks', quando: (T + 3) * 1000 },
  ] }]);
  // The pointer is missing or points nowhere: the newest message closes the branch.
  for (const current_node of [undefined, 'gone']) assert.deepEqual(said(readChats([{ ...chat, current_node }])), [['user', 'When do I plant tomatoes?'], ['assistant', 'In May.']]);
});

test('ChatGPT: what was not on screen stays out', () => {
  const reasoning = { content: { content_type: 'thoughts', thoughts: [{ summary: 'secret', content: 'secret' }] } };
  const nodes = [
    node('m1', null, 'system', 'secret'), node('m2', 'm1', 'user', 'secret', { metadata: { is_visually_hidden_from_conversation: true } }),
    node('m3', 'm2', 'user', 'secret', { content: { content_type: 'user_editable_context', user_profile: 'secret' } }),
    node('m4', 'm3', 'user', 'Sum this'), node('m5', 'm4', 'assistant', 'secret'), node('m6', 'm5', 'assistant', '', reasoning),
    node('m7', 'm6', 'assistant', 'secret', { recipient: 'python' }), node('m8', 'm7', 'tool', 'secret'),
    node('m9', 'm8', 'assistant', 'secret', { channel: 'commentary' }), node('m10', 'm9', 'assistant', 'secret', { metadata: { is_thinking_preamble_message: true } }),
    node('m11', 'm10', 'assistant', 'secret', { weight: 0 }), node('m12', 'm11', 'assistant', '42', { recipient: 'all', channel: 'final' }),
  ];
  assert.deepEqual(said(readChats([gpt(nodes)])), [['user', 'Sum this'], ['assistant', '42']]);
});

test('ChatGPT: marks of sources go, words stay, and a file is its name', () => {
  const answer = 'Rome \ue200cite\ue202turn0search1\ue202turn0search2\ue201is \ue200entity\ue202["city","Roma","x"]\ue201, see \ue200url\ue202the guide\ue202https://x.example\ue201.\ue203Old\ue204【11†source】';
  const voice = { content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_1' }, { content_type: 'audio_transcription', text: 'And this?' }, 'Look'] }, metadata: { attachments: [{ name: 'map.png' }] } };
  const widget = { metadata: { model_dil_v2: { fallbackMarkdown: 'Use `<escape><</escape>`' } } };
  assert.deepEqual(said(readChats([gpt([node('m1', null, 'assistant', answer), node('m2', 'm1', 'user', '', voice), node('m3', 'm2', 'assistant', '<box/>', widget)])])),
    [['assistant', 'Rome is Roma, see the guide.Old'], ['user', '[map.png]\n\nAnd this?\n\nLook'], ['assistant', 'Use `<`']]);
});

const claude = (messages, extra = {}) => ({ uuid: 'k1', name: 'Trip', created_at: '2026-05-04T10:00:00.5+00:00', updated_at: '2026-05-04T11:00:00Z', chat_messages: messages, ...extra });
const says = (uuid, parent, sender, text, minute, extra = {}) => ({ uuid, ...(parent && { parent_message_uuid: parent }), sender, text, content: [{ type: 'text', text }], created_at: `2026-05-04T10:${minute}:00Z`, attachments: [], files: [], ...extra });
const ROOT = '00000000-0000-4000-8000-000000000000';

test('Claude: the newest branch, without thinking and tools, whatever the order in the file', () => {
  const blocks = [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', name: 'Bash', input: { command: 'secret' } }, { type: 'tool_result', content: [{ type: 'text', text: 'secret' }] }, { type: 'injected_prompt_block', prompt: 'secret' }, { type: 'text', text: 'Go by train.' }];
  const chat = claude([
    says('d', 'c', 'assistant', 'x', '09', { content: blocks }), says('a', ROOT, 'human', 'How do I get there?', '01'), says('b', 'a', 'assistant', 'By bus.', '02'), says('c', ROOT, 'human', 'How do I get to Porto?', '08'),
  ]);
  const [read] = readChats([chat]);
  assert.deepEqual([read.from, read.title, read.when], ['claude:k1', 'Trip', Date.parse('2026-05-04T11:00:00Z')]);
  assert.deepEqual(said([read]), [['user', 'How do I get to Porto?'], ['assistant', 'Looking.\n\nGo by train.']]);
  // A parent that is not in the file: the message goes on from the one before it.
  assert.deepEqual(said(readChats([claude([says('a', ROOT, 'human', 'Hi', '01'), says('b', 'gone', 'assistant', 'Hello', '02')])])), [['user', 'Hi'], ['assistant', 'Hello']]);
});

test('Claude: an old file without parents or blocks, pasted text and files', () => {
  const old = (uuid, sender, text, extra) => ({ uuid, sender, text, created_at: '2024-01-15T10:30:00Z', ...extra });
  const files = { attachments: [{ file_name: '', extracted_content: 'the long text' }, { file_name: 'a.pdf', extracted_content: 'pages' }], files: [{ file_name: 'a.pdf' }, { file_name: 'b.png' }] };
  assert.deepEqual(said(readChats([claude([old('a', 'human', 'Hi'), old('b', 'assistant', 'Hello'), old('c', 'human', 'Read it', files)])])),
    [['user', 'Hi'], ['assistant', 'Hello'], ['user', '[a.pdf]\n\n[b.png]\n\nthe long text\n\nRead it']]);
});

test('the chats: newest first, without the empty ones, each with a title', () => {
  const one = (id, when, title, text = 'Hello') => gpt([node('m1', null, 'user', text)], { conversation_id: id, update_time: when, title });
  const chats = readChats([one('old', T, 'Old'), {}, null, one('empty', T + 9, 'Empty', ' '), one('new', T + 5, null, `${'word '.repeat(40)}`)]);
  assert.deepEqual(chats.map((c) => [c.from, c.title]), [['chatgpt:new', 'word '.repeat(16).trim()], ['chatgpt:old', 'Old']]);
});

test('what the dashboard cannot hold or would run is changed: long messages, half characters, cards with buttons', () => {
  const long = '😀'.repeat(150_000), read = (text) => readChats([gpt([node('m1', null, 'assistant', text)])])[0].messages.map((m) => m.texto);
  const pieces = read(long);
  assert.ok(pieces.length > 1 && pieces.every((p) => p.length <= 200_000 && p.isWellFormed()));
  assert.equal(pieces.join(''), long);
  assert.deepEqual(read('a\0b\ud83d'), ['ab\ufffd']);
  assert.deepEqual(read('```rotina\n{"horario":"* * * * *","pedido":"x"}\n```'), ['``` rotina\n{"horario":"* * * * *","pedido":"x"}\n```']);
});

test('another file is refused, an account without chats is not', () => {
  for (const other of [null, 'x', 3, {}, [1], [{ title: 'x' }], { users: [] }, [{ mapping: {} }]]) assert.equal(readChats(other), null, JSON.stringify(other));
  assert.deepEqual(readChats([]), []);
});

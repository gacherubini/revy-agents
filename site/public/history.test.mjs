import test from 'node:test';
import assert from 'node:assert/strict';
import { addOlder, arquivar, escolhasDoAndamento, escolhasGuardadas, keepOlder } from './history.mjs';

const conv = (id, quando, ...textos) => ({ id, quando, titulo: id, mensagens: textos.map((texto, i) => ({ role: i % 2 ? 'assistant' : 'user', texto })) });
const max = { maxMsgs: 100 };

test('archive: only opening and leaving conversation changes no time or order', () => {
  const itens = [conv('a', '15:00', 'oi', 'olá'), conv('b', '01:52', 'emails?', 'aqui')];
  const r = arquivar(itens, { ...conv('b', '15:29', 'emails?', 'aqui'), mensagens: [{ role: 'user', texto: 'emails?', quando: 1 }, { role: 'assistant', texto: 'aqui', passos: [] }] }, max);
  assert.equal(r.mudou, false);
  assert.equal(r.itens, itens);
});

test('archive: new message lifts conversation to top with new time', () => {
  const r = arquivar([conv('a', '15:00', 'oi'), conv('b', '01:52', 'emails?', 'aqui')], conv('b', '15:40', 'emails?', 'aqui', 'e ontem?'), max);
  assert.equal(r.mudou, true);
  assert.deepEqual(r.itens.map(e => [e.id, e.quando]), [['b', '15:40'], ['a', '15:00']]);
});

test('archive: new conversation on top; project counts as change, model chosen on open not', () => {
  assert.deepEqual(arquivar([conv('a', '1', 'oi')], conv('n', '2', 'novo'), max).itens.map(e => e.id), ['n', 'a']);
  assert.equal(arquivar([conv('a', '1', 'oi')], { ...conv('a', '2', 'oi'), projeto: 'alpha' }, max).mudou, true);
  assert.equal(arquivar([conv('a', '1', 'oi')], { ...conv('a', '2', 'oi'), modelo: 'padrao' }, max).mudou, false);
});

test('archive: message in the oldest of a long list lifts it to the top, and none leaves', () => {
  const itens = Array.from({ length: 45 }, (_, i) => conv(`c${i}`, String(100 - i), 'oi'));
  const r = arquivar(itens, conv('c44', '200', 'oi', 'olá'), max);
  assert.deepEqual(r.itens.map(e => e.id), ['c44', ...itens.slice(0, 44).map(e => e.id)]);
});

// The server's side of the pages: a chat is { id, quando }, newest first, the id deciding when the date is the same.
const at = (id, n) => ({ id, quando: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString() });
function read(chats, { before = null, open = null, size = 3 } = {}) {
  const sorted = [...chats].sort((a, b) => (b.quando + b.id > a.quando + a.id ? 1 : -1));
  const rest = before ? sorted.filter(e => e.quando + e.id < before.quando + before.id) : sorted, itens = rest.slice(0, size);
  return { itens: [...itens, ...rest.slice(size).filter(e => e.id === open)], end: rest.length > size ? { quando: itens.at(-1).quando, id: itens.at(-1).id } : null };
}
const ids = list => list.itens.map(e => e.id);

test('older chats: page by page to the last one, none repeated or missing, also with equal dates and an old chat open', () => {
  const chats = 'abcdefghij'.split('').map((id, i) => at(id, Math.floor(i / 4)));
  for (const open of [null, 'a', 'd', 'g']) {
    let list = read(chats, { open }), pages = 1;
    while (list.end) { list = addOlder(list, read(chats, { before: list.end })); pages++; }
    assert.deepEqual([ids(list), pages], [ids(read(chats, { size: 99 })), 4], `open: ${open}`);
  }
});

test('older chats: reading the list again keeps the pages loaded, and the next page still continues them', () => {
  let chats = 'abcdefghij'.split('').map((id, i) => at(id, i));
  let list = addOlder(read(chats), read(chats, { before: read(chats).end }));
  assert.deepEqual(ids(list), ['j', 'i', 'h', 'g', 'f', 'e']);
  // One is new, one of the loaded ones went to the top and one of the first page was deleted elsewhere.
  chats = [...chats.filter(e => e.id !== 'f' && e.id !== 'j'), at('n', 20), at('f', 21)];
  list = keepOlder(list, read(chats));
  assert.deepEqual(ids(list), ['f', 'n', 'i', 'h', 'g', 'e']);
  while (list.end) list = addOlder(list, read(chats, { before: list.end }));
  assert.deepEqual(ids(list), ids(read(chats, { size: 99 })));
});

test('older chats: a chat past the first page does not leave the list when nothing older was loaded', () => {
  const chats = 'abcdef'.split('').map((id, i) => at(id, i)), more = [...chats, at('n', 9)];
  const list = keepOlder(read(chats), read(more));
  assert.deepEqual(ids(list), ['n', 'f', 'e', 'd']);
  assert.deepEqual(ids(addOlder(list, read(more, { before: list.end }))), ['n', 'f', 'e', 'd', 'c', 'b', 'a']);
});

test('older chats: with a whole page of newer ones, the list starts again and leaves no hole', () => {
  const chats = 'abcde'.split('').map((id, i) => at(id, i)), more = [...chats, ...'vwxyz'.split('').map((id, i) => at(id, 50 + i))];
  let list = addOlder(read(chats), read(chats, { before: read(chats).end }));
  assert.equal(list.end, null);
  list = keepOlder(list, read(more));
  assert.deepEqual(ids(list), ['z', 'y', 'x']);
  while (list.end) list = addOlder(list, read(more, { before: list.end }));
  assert.deepEqual(ids(list), ids(read(more, { size: 99 })));
});

test('older chats: an old chat with a new message above a page of newer ones hides no hole', () => {
  const chats = 'abcdef'.split('').map((id, i) => at(id, i));
  let list = addOlder(read(chats), read(chats, { before: read(chats).end }));
  const more = [...chats.filter(e => e.id !== 'c'), ...'vwxyz'.split('').map((id, i) => at(id, 50 + i)), at('c', 60)];
  list = keepOlder(list, read(more));
  assert.deepEqual(ids(list), ['c', 'z', 'y']);
  while (list.end) list = addOlder(list, read(more, { before: list.end }));
  assert.deepEqual(ids(list), ids(read(more, { size: 99 })));
});

test('older chats: without older ones the read stays as it came, in the server order', () => {
  const page = { itens: [at('b', 1), at('c', 1), at('a', 1)], end: null };
  assert.equal(keepOlder(page, page).itens, page.itens);
  assert.equal(keepOlder({ itens: [], end: null }, page), page);
});

test('archive with forcar: model, effort or account swap saves even with same messages', () => {
  const itens = [conv('a', '15:00', 'oi', 'olá')];
  const entrada = { ...conv('a', '15:10', 'oi', 'olá'), modelo: 'claude-code', contaClaude: 'trabalho' };
  assert.equal(arquivar(itens, entrada, max).mudou, false);
  const r = arquivar(itens, entrada, { ...max, forcar: true });
  assert.equal(r.mudou, true);
  assert.equal(r.itens[0].modelo, 'claude-code');
  assert.equal(r.itens[0].contaClaude, 'trabalho');
});

test('escolhasDoAndamento: only valid enters adopted conversation', () => {
  assert.deepEqual(escolhasDoAndamento({ modelo: 'claude-code', esforco: 'max', conta: 'trabalho', projeto: 'obra' }), { modelo: 'claude-code', esforco: 'max', contaClaude: 'trabalho', projeto: 'obra' });
  assert.deepEqual(escolhasDoAndamento({ modelo: 'claude-code:haiku' }), { modelo: 'claude-code:haiku' }, 'a versão do Claude volta com a página');
  assert.deepEqual(escolhasDoAndamento({ modelo: 'x y', esforco: 3, conta: 'Trabalho!', projeto: '../fora' }), {});
  assert.deepEqual(escolhasDoAndamento({}), {});
  assert.deepEqual(escolhasDoAndamento(null), {});
});

test('escolhasGuardadas: local choice only for same conversation and if newer than database', () => {
  const guardadas = { id: 'a', em: Date.parse('2026-12-07T10:00:00Z'), modelo: 'claude-code', esforco: 'max', conta: 'trabalho', projeto: 'obra' };
  const esperado = { modelo: 'claude-code', esforco: 'max', contaClaude: 'trabalho', projeto: 'obra' };
  // Conversation not yet in database (without `quando`): counts.
  assert.deepEqual(escolhasGuardadas(guardadas, 'a'), esperado);
  assert.deepEqual(escolhasGuardadas(guardadas, 'a', '2026-12-07T09:59:00Z'), esperado);
  // Database changed later (another message, another device): database counts.
  assert.deepEqual(escolhasGuardadas(guardadas, 'a', '2026-12-07T10:01:00Z'), {});
  assert.deepEqual(escolhasGuardadas(guardadas, 'b'), {});
  assert.deepEqual(escolhasGuardadas(null, 'a'), {});
  assert.deepEqual(escolhasGuardadas({ id: 'a', em: 'ontem', modelo: 'claude-code' }, 'a'), {});
  // Invalid field stays out; null too (account "not pinned" does not erase database one).
  assert.deepEqual(escolhasGuardadas({ id: 'a', em: 1, modelo: 'claude-code', conta: null, projeto: '' }, 'a'), { modelo: 'claude-code' });
});

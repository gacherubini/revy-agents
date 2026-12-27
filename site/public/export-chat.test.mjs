import test from 'node:test';
import assert from 'node:assert/strict';
import { chatFileName, chatToMarkdown } from './export-chat.mjs';
import { MARCA_DO_DONO, MARCA_DO_PAINEL } from './dashboard-format.mjs';

const user = (texto, more = {}) => ({ role: 'user', texto, ...more });
const agent = (texto, more = {}) => ({ role: 'assistant', texto, ...more });
const md = (messages, more = {}) => chatToMarkdown({ title: 'Fechar o mês', messages, agent: 'Finanças', max: 100, ...more });

test('export: title, then each message under who wrote it, in order', () => {
  assert.equal(md([user('Quanto entrou?'), agent('Entrou **R$ 10**.\n\n- a\n- b'), user('E saiu?')]),
    '# Fechar o mês\n\n## Você\n\nQuanto entrou?\n\n## Finanças\n\nEntrou **R$ 10**.\n\n- a\n- b\n\n## Você\n\nE saiu?\n');
});

test('export: steps, reasoning, screenshots, approvals and attachments stay out', () => {
  const out = md([
    user('Veja', { anexos: [{ nome: 'SECRET-file.png' }], sessao: 'SECRET-session' }),
    agent('Vi.', { passos: [{ rotulo: 'SECRET-step', saida: 'SECRET-output', prints: ['SECRET-print.png'] }], pensamento: 'SECRET-thought', aprovacoes: [{ titulo: 'SECRET-approval' }], custo: 1, modelo: 'SECRET-model' }),
    agent('', { passos: [{ rotulo: 'SECRET-only-steps' }] }),
    { role: 'system', texto: 'SECRET-system' },
  ]);
  assert.equal(out, '# Fechar o mês\n\n## Você\n\nVeja\n\n## Finanças\n\nVi.\n');
});

test('export: what the screen hides in the text stays out too', () => {
  const out = md([
    user(`${MARCA_DO_PAINEL}\nSECRET instruction\n\n${MARCA_DO_DONO}\nMinha pergunta`),
    agent('Pronto.\nMEDIA: /home/ana/privado/ana/arquivos/SECRET.pdf\nFonte: Spaces/revy/MEMORY.md · /home/ana/SECRET.md'),
    agent('Montei a rotina.\n\n```rotina\n{"nome": "Bom dia", "horario": "0 8 * * 1-5", "pedido": "SECRET"}\n```'),
  ]);
  assert.equal(out, '# Fechar o mês\n\n## Você\n\nMinha pergunta\n\n## Finanças\n\nPronto.\n\nFonte: Spaces/revy/MEMORY.md\n\n## Finanças\n\nMontei a rotina.\n');
});

test('export: a question with buttons keeps the question and its options', () => {
  assert.match(md([agent('Antes de seguir:\n\n```opcoes\n{"pergunta": "Qual mês?", "opcoes": ["Maio", "Junho"]}\n```'), user('Maio')]),
    /## Finanças\n\nAntes de seguir:\n\nQual mês\?\n\n- Maio\n- Junho\n\n## Você\n\nMaio\n$/);
});

test('export: a skill, a routine request and the summary of the previous chat say what they are', () => {
  const out = md([agent('Falamos do mês.', { resumo: true }), user('Ver os PRs', { rotina: { id: 'r1', nome: 'Bom dia', titulo: 'x' } }), user('de maio', { skill: 'resumo' })]);
  assert.equal(out, '# Fechar o mês\n\n## Resumo da conversa anterior\n\nFalamos do mês.\n\n## Rotina · Bom dia\n\nVer os PRs\n\n## Você\n\n/resumo de maio\n');
});

test('export: a code block left open does not take the next messages', () => {
  assert.match(md([agent('Assim:\n\n```js\nconst a = 1;'), user('ok')]), /const a = 1;\n```\n\n## Você\n\nok\n$/);
  assert.match(md([agent('```js\nconst a = 1;\n```'), user('ok')]), /const a = 1;\n```\n\n## Você/);
});

test('export: with as many messages as the dashboard loads, the file says older ones may be missing', () => {
  const messages = Array.from({ length: 100 }, (_, i) => user(`m${i}`));
  assert.match(md(messages), /^# Fechar o mês\n\n> Só as últimas 100 mensagens estão aqui\. .+\n\n## Você\n\nm0\n/);
  assert.doesNotMatch(md(messages.slice(1)), /últimas/);
});

test('export: the file name is the title without what a file name refuses', () => {
  assert.equal(chatFileName('Fechar o mês'), 'Fechar o mês.md');
  assert.equal(chatFileName('PR 12/12: "a\\b" <c>?\n*|'), 'PR 12 12 a b c.md');
  assert.equal(chatFileName('../..'), 'Conversa.md');
  assert.equal(chatFileName(undefined), 'Conversa.md');
});

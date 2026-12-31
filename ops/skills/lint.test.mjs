import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lintErrors, newErrors, lint } from './lint.mjs';
import { raizDoMotor } from '../common/roots.mjs';
import { scenario } from './engine-skills.test.mjs';

const memoryFindings = (r) => r.categorias.find((c) => c.id === 'memoria').achados;

const pathMessages = (r) => r.categorias.find((c) => c.id === 'caminhos').achados.map((a) => a.mensagem);

test('estado/ citation does not count as missing path (state lives outside git and worktree)', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lint-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(root, 'nota.md'), 'Veja `estado/emails-recrutamento.json` e `docs/nao-existe.md`.\n');
  const messages = pathMessages(lint(root));
  assert.ok(!messages.some((m) => m.includes('estado/')));
  assert.ok(messages.some((m) => m.includes('docs/nao-existe.md')), 'o resto continua conferido');
});

// Test workspace without ops/: code lives in engine, and citing it cannot become an error.
function tempWorkspaceWithoutOps(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'lint-ws-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(root, rel), text);
  return root;
}

test('backticked path existing only in engine is no error', (t) => {
  const r = lint(tempWorkspaceWithoutOps(t, { 'STACK.md': 'Ver `ops/agent/config.mjs`.' }), { motor: raizDoMotor() });
  assert.deepEqual(pathMessages(r).filter((e) => /ops\/agent\/config\.mjs/.test(e)), []);
});

test('memory: typed line counts as dated fact; undated or empty-text line still flagged', (t) => {
  const r = lint(tempWorkspaceWithoutOps(t, {
    'MEMORY.md': '- 2026-12-01 [prazo · até 2026-12-20 · Gmail "x"]: Entregar (via coleta)\n- sem data\n- 2026-10-11:\n',
  }), { motor: raizDoMotor() });
  const findings = memoryFindings(r);
  assert.deepEqual(findings.map((a) => [a.arquivo, a.linha]), [['MEMORY.md', 2], ['MEMORY.md', 3]]);
  assert.deepEqual(findings.map((a) => a.mensagem), [
    'fato sem data (formato: `- AAAA-MM-DD: fato` ou `- AAAA-MM-DD [tipo · ...]: fato`)',
    'fato sem data (formato: `- AAAA-MM-DD: fato` ou `- AAAA-MM-DD [tipo · ...]: fato`)',
  ]);
});

test('newErrors: moved-down line and grown entry are no new error; second equal in same file is', (t) => {
  const withNote = (n, text) => ({ 'AGENTS.md': '# A\n1. `MEMORY.md`\n', 'MEMORY.md': 'x'.repeat(n), 'nota.md': text });
  const before = lintErrors(lint(tempWorkspaceWithoutOps(t, withNote(9000, 'Ver `docs/a.md`.\n')))), after = lintErrors(lint(tempWorkspaceWithoutOps(t, withNote(9900, 'um\ndois\nVer `docs/a.md`.\n'))));
  assert.ok(before.some((e) => e.regra === 'entrada' && /limite/.test(e.mensagem)));
  assert.deepEqual(newErrors(after, before), []);
  const doubled = lintErrors(lint(tempWorkspaceWithoutOps(t, withNote(9000, 'Ver `docs/a.md`.\nE `docs/a.md`, `docs/b.md`.\n'))));
  assert.deepEqual(newErrors(doubled, before).map((e) => [e.linha, e.mensagem]), [[2, '`docs/a.md` não existe'], [2, '`docs/b.md` não existe']]);
});

const skillFindings = (r) => r.categorias.find((c) => c.id === 'skills').achados.map((a) => a.mensagem);
const SKILLS_TABLE = (name) => `# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n| \`${name}\` | x |\n`;

test('part 8: SKILLS.md line for visible engine skill is no error', (t) => {
  const { raiz } = scenario(t, { motor: ['lint'] });
  writeFileSync(join(raiz, 'SKILLS.md'), SKILLS_TABLE('lint'));
  assert.deepEqual(skillFindings(lint(raiz, { motor: raizDoMotor() })), []);
});

test('part 8: line for disabled engine skill says which module', (t) => {
  const { raiz } = scenario(t, { motor: ['entrevista'] });
  writeFileSync(join(raiz, 'SKILLS.md'), SKILLS_TABLE('entrevista'));
  assert.deepEqual(skillFindings(lint(raiz, { motor: raizDoMotor() })),
    ['`entrevista` listada no SKILLS.md, mas a skill do motor está desligada (modulos.entrevista)']);
});

test('part 8: disabled engine skill line with folder holding only LOGS.md in workspace says which module', (t) => {
  const { raiz } = scenario(t, { motor: ['entrevista'], workspace: { 'Skills/entrevista/LOGS.md': '# Log\n' } });
  writeFileSync(join(raiz, 'SKILLS.md'), SKILLS_TABLE('entrevista'));
  assert.deepEqual(skillFindings(lint(raiz, { motor: raizDoMotor() })),
    ['`entrevista` listada no SKILLS.md, mas a skill do motor está desligada (modulos.entrevista)']);
});

test('part 8: folder with only LOGS.md of engine skill passes, on or off; other name still error (pins second case)', (t) => {
  for (const modulos of [{}, { entrevista: true }]) {
    const { raiz } = scenario(t, { modulos, motor: ['entrevista'], workspace: { 'Skills/entrevista/LOGS.md': '# Log\n', 'Skills/qualquer/LOGS.md': '# Log\n' } });
    writeFileSync(join(raiz, 'SKILLS.md'), '# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n');
    const messages = skillFindings(lint(raiz, { motor: raizDoMotor() }));
    assert.ok(!messages.some((m) => m.includes('Skills/entrevista/')), JSON.stringify(messages));
    assert.ok(messages.includes('`Skills/qualquer/` sem SKILL.md'), JSON.stringify(messages));
  }
});

test('tools: nonexistent Composio tool name is error; .env.example variable and right name no', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lint-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(root, 'config'));
  mkdirSync(join(root, 'Skills', 'rotina'), { recursive: true });
  writeFileSync(join(root, 'config', 'integracoes.json'), JSON.stringify({ composio: { url: 'https://x', modo: 'leitura', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'], github: ['GITHUB_FIND_PULL_REQUESTS'] }, tools: ['GMAIL_FETCH_EMAILS', 'GITHUB_FIND_PULL_REQUESTS'] } }));
  writeFileSync(join(root, '.env.example'), 'GITHUB_APP_ID=\n');
  writeFileSync(join(root, 'Skills', 'rotina', 'SKILL.md'), 'Use `GMAIL_FETCH_EMAILS`, `composio_ana__GMAIL_FETCH_EMAILS`, `GMAIL_LER_TUDO`, `GITHUB_TOKEN`, `GITHUB_APP_ID` e `brain__ler`.\n');
  const findings = lint(root, { motor: raizDoMotor() }).categorias.find((c) => c.id === 'tools').achados;
  assert.equal(findings.length, 1);
  assert.match(findings[0].mensagem, /GMAIL_LER_TUDO/);
  assert.equal(findings[0].linha, 1);
});

test('tools: without integracoes.json category flags nothing', (t) => {
  const r = lint(tempWorkspaceWithoutOps(t, { 'TOOLS.md': 'Use `GMAIL_LER_TUDO`.' }), { motor: raizDoMotor() });
  assert.deepEqual(r.categorias.find((c) => c.id === 'tools').achados, []);
});

test('diary is day record: path no longer existing is no error; in other folder document it still is', (t) => {
  const root = tempWorkspaceWithoutOps(t, {});
  mkdirSync(join(root, 'docs', 'superpowers'), { recursive: true });
  writeFileSync(join(root, 'docs', 'superpowers', 'diario.md'), 'Usei `ops/saiu-daqui.mjs`.\n');
  writeFileSync(join(root, 'docs', 'superpowers', 'outro.md'), 'Veja `ops/nao-ha.mjs`.\n');
  const messages = pathMessages(lint(root));
  assert.ok(!messages.some((m) => m.includes('saiu-daqui')));
  assert.ok(messages.some((m) => m.includes('nao-ha')));
});

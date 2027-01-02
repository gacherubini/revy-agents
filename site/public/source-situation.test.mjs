import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceSituation } from './source-situation.mjs';

const system = (more) => ({ id: 'almoxa', nome: 'Almoxa', estado: 'conectado', sistema: { endereco: 'almoxa-api.example/mcp', podeEquipe: true, ...more } });

test('each kind of source says how it is connected, in the sentence of the card and in the short one of the list', () => {
  const cases = [
    [system(), 'Ligado com a sua conta.', 'Com a sua conta', null, 'almoxa-api.example/mcp'],
    [system({ podeEquipe: false }), 'Ligado sem login. Só você usa.', 'Sem login, só você usa', null, 'almoxa-api.example/mcp'],
    [{ ...system({ podeEquipe: false }), estado: 'sem login' }, 'Falta entrar de novo.', 'Falta entrar de novo', 'warn', 'almoxa-api.example/mcp'],
    [{ nome: 'Email', estado: 'configurado', via: 'composio', nota: 'a@x.com' }, 'Ligado pela Composio, com a conta acima.', 'a@x.com', null, 'a@x.com'],
    [{ nome: 'Email', estado: 'configurado', via: 'composio', nota: 'a@x.com, b@y.com' }, 'Ligado pela Composio, com as contas acima.', 'a@x.com, b@y.com', null, 'a@x.com, b@y.com'],
    [{ nome: 'Email', estado: 'configurado', via: 'composio', contas: [{}, {}, {}] }, 'Ligado pela Composio, com as contas abaixo.', '3 contas', null, ''],
    [{ nome: 'OneDrive', estado: 'configurado', via: 'composio' }, 'Ligado pela Composio.', 'Pela Composio', null, ''],
    [{ nome: 'Email', estado: 'sem conta', via: 'composio' }, 'Falta ligar uma conta. Escolha o app em Conexões.', 'Falta ligar uma conta', null, ''],
    [{ nome: 'Pluggy', estado: 'configurado', via: 'workspace' }, 'Ligado na instalação do Revy.', 'Na instalação do Revy', null, ''],
    [{ nome: 'WhatsApp', estado: 'configurado', nota: 'Seu número, final 1234' }, 'Ligado no Revy.', 'Seu número, final 1234', null, 'Seu número, final 1234'],
    [{ nome: 'Pasta da Revy', estado: 'configurado' }, 'Ligado no Revy.', 'Ligado no Revy', null, ''],
    [{ nome: 'Telegram', estado: 'não configurado' }, 'Ainda não está ligado, então os agentes não usam o Telegram.', 'Não está ligado', 'off', ''],
    [{ nome: 'Navegador', estado: 'sem token', nota: 'Seu Chrome' }, 'Ainda não está ligado, então os agentes não usam o Navegador.', 'Não está ligado', 'off', ''],
    [{ nome: 'Email', estado: 'falha recente', via: 'composio', nota: 'a@x.com' }, 'Falhou nas últimas 24 horas.', 'Falhou nas últimas 24 horas', 'error', 'a@x.com'],
  ];
  for (const [item, text, short, tone, under] of cases) {
    const s = sourceSituation(item);
    assert.deepEqual([s.text, s.short, s.tone, s.under], [text, short, tone, under]);
  }
  assert.equal(sourceSituation({ ...system(), estado: 'sem login' }).more, 'Enquanto isso, os agentes não usam o Almoxa. Em Conexões, ligue pelo mesmo endereço.');
  assert.equal(sourceSituation({ nome: 'Email', estado: 'falha recente' }).more, 'Se continuar, confira a conta ou fale com quem cuida do serviço.');
});

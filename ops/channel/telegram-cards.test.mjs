// What the Telegram conversation with a dashboard agent remembers: focused card, cards touched there and day conversation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isCardLinked, conversationOfDay, unlinkCard, storeConversationOfDay, readFocus, linkCard, setFocus } from "./telegram-cards.mjs";

function makeRoot(t) {
  const r = mkdtempSync(join(tmpdir(), "tg-cards-"));
  t.after(() => rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return r;
}

test("focus per agent: last marked counts; invalid number does not write", (t) => {
  const r = makeRoot(t);
  assert.equal(readFocus(r, "oficina"), null);
  setFocus(r, "oficina", 3, 1000);
  setFocus(r, "outra", 9, 1500);
  setFocus(r, "oficina", 5, 2000);
  setFocus(r, "oficina", -1, 3000);
  setFocus(r, "oficina", "7", 3000);
  assert.deepEqual(readFocus(r, "oficina"), { numero: 5, quando: 2000 });
  assert.deepEqual(readFocus(r, "outra"), { numero: 9, quando: 1500 });
});

test("card linked to Telegram: links, unlinks (dashboard) and survives another write; broken file counts empty", (t) => {
  const r = makeRoot(t);
  assert.equal(isCardLinked(r, 4), false);
  linkCard(r, 4);
  setFocus(r, "oficina", 4);
  assert.equal(isCardLinked(r, 4), true);
  assert.equal(isCardLinked(r, 5), false);
  unlinkCard(r, 4);
  unlinkCard(r, 4);
  assert.equal(isCardLinked(r, 4), false);
  assert.equal(readFocus(r, "oficina").numero, 4, "desligar não mexe no foco");
  mkdirSync(join(r, "estado"), { recursive: true });
  writeFileSync(join(r, "estado", "telegram-cards.json"), "{");
  assert.equal(isCardLinked(r, 4), false);
  assert.equal(readFocus(r, "oficina"), null);
  linkCard(r, 8);
  assert.equal(isCardLinked(r, 8), true);
});

test("day conversation: same day returns; other day, nothing", (t) => {
  const r = makeRoot(t);
  assert.equal(conversationOfDay(r, "vitrine", "20/12"), null);
  storeConversationOfDay(r, "vitrine", "20/12", "c1");
  assert.equal(conversationOfDay(r, "vitrine", "20/12"), "c1");
  assert.equal(conversationOfDay(r, "vitrine", "21/12"), null);
  assert.equal(conversationOfDay(r, "outra", "20/12"), null);
});

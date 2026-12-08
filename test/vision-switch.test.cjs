const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const code = fs.readFileSync(path.join(__dirname, "../scripts/main.js"), "utf8");

function token(id, { owner = false, pc = false, hidden = false, enabled = true } = {}) {
  return {
    id,
    actor: { id, isOwner: owner, hasPlayerOwner: pc },
    document: { hidden, sight: { enabled } },
    updates: [],
    initializeVisionSource(opts) { this.updates.push(opts?.deleted ? "remove" : "init"); }
  };
}
const original = function () { return this.actor.isOwner; };
const proto = { _isVisionSource: original };

function harness({ gm = false, active = true } = {}) {
  const handlers = new Map(), pending = [];
  const own = token("own", { owner: true, pc: true });
  const ally = token("ally", { pc: true });
  const npc = token("npc");
  const calls = { initialize: 0, refresh: 0, warn: 0 };
  for (const t of [own, ally, npc]) Object.setPrototypeOf(t, proto);
  const canvas = {
    ready: true,
    tokens: { placeables: [own, ally, npc], controlled: [] },
    visibility: { initializeSources() { calls.initialize++; } },
    perception: { update() { calls.refresh++; } }
  };
  const game = {
    combat: null,
    user: { isGM: gm, character: own.actor },
    modules: new Map([["vision-switch", { active }]])
  };
  function register(event, listener) {
    if (!handlers.has(event)) handlers.set(event, []);
    handlers.get(event).push(listener);
  }
  function emit(event) { for (const listener of handlers.get(event) || []) listener(); }
  function flush() { while (pending.length) pending.shift()(); }
  function turn(t, event = "updateCombat") {
    game.combat = { started: true, combatant: { token: { object: t } } };
    emit(event);
    flush();
  }
  vm.runInNewContext(code, {
    Hooks: { on: register, once: register }, game, canvas,
    queueMicrotask: callback => pending.push(callback),
    console: { warn() { calls.warn++; } }
  });
  emit("ready");
  flush();
  return { own, ally, npc, calls, canvas, game, emit, flush, turn };
}

test("shares active PC then restores personal view on the NPC turn", () => {
  const h = harness();
  h.turn(h.ally);
  assert.equal(h.own._isVisionSource(), false);
  assert.equal(h.ally._isVisionSource(), true);
  assert.equal(h.npc._isVisionSource(), false);
  assert.deepEqual(h.own.updates, ["remove"]);
  h.turn(h.npc);
  assert.equal(h.own._isVisionSource(), true);
  assert.equal(h.ally._isVisionSource(), false);
});

test("restores original descriptors and handles a second combat", () => {
  const h = harness();
  const localFunction = () => true;
  Object.defineProperty(h.own, "_isVisionSource", {
    configurable: true, enumerable: true, value: localFunction
  });
  const descriptor = Object.getOwnPropertyDescriptor(h.own, "_isVisionSource");
  h.turn(h.ally);
  h.game.combat = null;
  h.emit("deleteCombat"); h.flush();
  assert.deepEqual(Object.getOwnPropertyDescriptor(h.own, "_isVisionSource"), descriptor);
  assert.equal(Object.hasOwn(h.ally, "_isVisionSource"), false);
  assert.equal(h.calls.initialize, 1);
  h.turn(h.ally);
  assert.equal(h.ally._isVisionSource(), true);
});

test("restores normal vision when encounter stops without being deleted", () => {
  const h = harness();
  h.turn(h.ally);
  h.game.combat.started = false;
  h.emit("updateCombat"); h.flush();
  assert.equal(h.ally._isVisionSource, original);
  assert.equal(h.calls.initialize, 1);
});

test("does not alter GM vision or inactive modules", () => {
  for (const options of [{ gm: true }, { active: false }]) {
    const h = harness(options);
    h.turn(h.ally);
    assert.equal(h.ally._isVisionSource, original);
    assert.equal(h.calls.refresh, 0);
  }
});

test("does not leak a hidden or sight-disabled token", () => {
  for (const field of ["hidden", "sight"]) {
    const h = harness();
    h.turn(h.ally);
    if (field === "hidden") h.ally.document.hidden = true;
    else h.ally.document.sight.enabled = false;
    h.emit("updateToken"); h.flush();
    assert.equal(h.own._isVisionSource(), true);
    assert.equal(h.ally._isVisionSource(), false);
  }
});

test("falls back to normal rules when an NPC turn has no unambiguous personal token", () => {
  const h = harness();
  h.turn(h.ally);
  h.game.user.character = null;
  h.npc.actor.isOwner = true;
  h.turn(h.npc);
  assert.equal(h.own._isVisionSource, original);
  assert.equal(h.ally._isVisionSource, original);
});

test("does not use a combatant from another scene and cleans up on tear-down", () => {
  const h = harness();
  h.turn(h.ally);
  h.emit("updateCombat");
  h.emit("canvasTearDown");
  h.flush();
  assert.equal(h.ally._isVisionSource, original);
  assert.equal(h.calls.initialize, 0);
  h.canvas.tokens.placeables = [h.own, h.npc];
  h.emit("canvasReady"); h.flush();
  assert.equal(h.own._isVisionSource, original);
});

test("coalesces updates and suppresses a newly created token without reinitializing the target", () => {
  const h = harness();
  h.turn(h.ally);
  h.emit("updateCombat");
  h.emit("combatTurnChange");
  h.flush();
  assert.equal(h.calls.refresh, 1);
  const extra = Object.setPrototypeOf(token("extra", { owner: true }), proto);
  h.canvas.tokens.placeables.push(extra);
  h.emit("createToken"); h.flush();
  assert.equal(extra._isVisionSource(), false);
  assert.deepEqual(h.ally.updates, ["init"]);
  assert.equal(h.calls.refresh, 2);
});

test("restores the previous state when the expected Token API is unavailable", () => {
  const h = harness();
  h.npc.initializeVisionSource = undefined;
  h.turn(h.ally);
  assert.equal(h.own._isVisionSource, original);
  assert.equal(h.ally._isVisionSource, original);
  assert.equal(h.calls.warn, 1);
});

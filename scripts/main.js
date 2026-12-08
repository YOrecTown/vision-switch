const MODULE_ID = "vision-switch";
const VISION_SOURCE = "_isVisionSource";

Hooks.once("ready", () => {
  // The GM keeps normal Foundry vision. Changes are local to each player.
  if (game.user.isGM || !game.modules.get(MODULE_ID)?.active) return;

  const original = new Map();
  let activeTarget = null;
  let queued = false;
  let tearingDown = false;
  let warned = false;

  function setSource(token, enabled) {
    if (!original.has(token)) {
      if (typeof token[VISION_SOURCE] !== "function" ||
          typeof token.initializeVisionSource !== "function") {
        throw new Error("Unsupported Token vision API");
      }
      original.set(token, Object.getOwnPropertyDescriptor(token, VISION_SOURCE));
    }
    Object.defineProperty(token, VISION_SOURCE, {
      configurable: true,
      writable: true,
      value: () => enabled
    });
  }

  function restoreToken(token) {
    if (!original.has(token)) return;
    const descriptor = original.get(token);
    if (descriptor) Object.defineProperty(token, VISION_SOURCE, descriptor);
    else delete token[VISION_SOURCE];
    original.delete(token);
  }

  function refreshVision() {
    canvas.perception.update({ refreshVision: true, refreshLighting: true });
  }

  function restoreVision({ refresh = true } = {}) {
    const changed = original.size > 0;
    for (const token of original.keys()) restoreToken(token);
    activeTarget = null;
    if (changed && refresh && canvas.ready) {
      canvas.visibility.initializeSources();
      refreshVision();
    }
  }

  function canUse(token) {
    return token?.document?.sight?.enabled && !token.document.hidden;
  }

  function personalToken(tokens) {
    const isOwnedAndUsable = token => token.actor?.isOwner && canUse(token);
    const character = game.user.character;
    const controlled = canvas.tokens.controlled.filter(isOwnedAndUsable);
    if (character) {
      const isCharacter = token => token.actor?.id === character.id;
      const chosen = controlled.find(isCharacter);
      if (chosen) return chosen;
      const matching = tokens.filter(token => isOwnedAndUsable(token) && isCharacter(token));
      if (matching.length === 1) return matching[0];
    }
    if (controlled.length === 1) return controlled[0];
    const owned = tokens.filter(isOwnedAndUsable);
    return owned.length === 1 ? owned[0] : null;
  }

  function visionTarget(tokens) {
    const combat = game.combat;
    if (!combat?.started) return null;

    const combatant = combat.combatant;
    const token = combatant?.token?.object;
    if (!tokens.includes(token)) return null;
    if (token.actor?.hasPlayerOwner && canUse(token)) return token;
    return personalToken(tokens);
  }

  function syncVision() {
    if (tearingDown || !canvas?.ready || !canvas.tokens) return;
    try {
      const tokens = canvas.tokens.placeables;
      const target = visionTarget(tokens);
      if (!target) {
        restoreVision();
        return;
      }

      const currentTokens = new Set(tokens);
      for (const token of original.keys()) {
        if (!currentTokens.has(token)) restoreToken(token);
      }

      let changed = false;
      for (const token of tokens) {
        if (token === target) continue;
        if (original.has(token) && token !== activeTarget) continue;
        setSource(token, false);
        token.initializeVisionSource({ deleted: true });
        changed = true;
      }

      if (target !== activeTarget) {
        setSource(target, true);
        target.initializeVisionSource();
        activeTarget = target;
        changed = true;
      }
      if (changed) refreshVision();
    } catch (error) {
      try {
        restoreVision();
      } finally {
        if (!warned) console.warn("Vision Switch | Could not switch vision", error);
        warned = true;
      }
    }
  }

  function scheduleSync() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      syncVision();
    });
  }

  for (const event of [
    "createCombat", "updateCombat", "deleteCombat", "combatTurnChange",
    "createCombatant", "updateCombatant", "deleteCombatant",
    "createToken", "updateToken", "deleteToken", "controlToken", "updateUser"
  ]) Hooks.on(event, scheduleSync);

  Hooks.on("canvasTearDown", () => {
    tearingDown = true;
    restoreVision({ refresh: false });
  });

  Hooks.on("canvasReady", () => {
    tearingDown = false;
    scheduleSync();
  });

  scheduleSync();
});

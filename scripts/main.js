
const MODULE_ID = "vision-switch";

Hooks.once("ready", () => {
  if (game.modules.get(MODULE_ID)?.active === false) return;

  console.log("Vision Switch | Module loaded");

  let activeTargetId = null;
  let combatHooks = [];
  const savedDescriptors = new Map();

  function rememberToken(token) {
    if (!token || savedDescriptors.has(token)) return;

    savedDescriptors.set(
      token,
      Object.getOwnPropertyDescriptor(token, "_isVisionSource") ?? null
    );
  }

  function forceVision(token, enabled) {
    rememberToken(token);

    Object.defineProperty(token, "_isVisionSource", {
      configurable: true,
      writable: true,
      value: () => enabled
    });
  }

  function restoreToken(token) {
    if (!savedDescriptors.has(token)) return;

    const descriptor = savedDescriptors.get(token);

    if (descriptor) {
      Object.defineProperty(token, "_isVisionSource", descriptor);
    } else {
      delete token._isVisionSource;
    }

    savedDescriptors.delete(token);
  }

  function getOwnToken() {
    const character = game.user.character;

    if (character) {
      const token = canvas.tokens.placeables.find(
        t => t.actor?.id === character.id
      );

      if (token) return token;
    }

    const controlled = canvas.tokens.controlled.find(
      t => t.actor?.isOwner
    );

    if (controlled) return controlled;

    return canvas.tokens.placeables.find(
      t => t.actor?.isOwner
    ) ?? null;
  }

  function getActiveCombatant(combat) {
    if (!combat) return null;

    return combat.combatant ??
      combat.turns?.[combat.turn] ??
      null;
  }

  function getVisionTarget(combat) {
    const combatant = getActiveCombatant(combat);

    if (!combatant) return null;

    const activeToken =
      combatant.token?.object ??
      canvas.tokens.get(combatant.tokenId);

    if (!activeToken) return null;

    if (activeToken.actor?.hasPlayerOwner) {
      return activeToken;
    }

    return getOwnToken();
  }

  function refreshVision() {
    canvas.perception.update({
      refreshVision: true,
      refreshLighting: true
    });
  }

  function applySwitch(combat) {
    if (!combat || !canvas?.tokens) return;

    const target = getVisionTarget(combat);

    if (!target) {
      console.warn(
        "Vision Switch | Could not find a vision target or your own token."
      );
      return;
    }

    if (activeTargetId === target.id) return;

    for (const token of canvas.tokens.placeables) {
      rememberToken(token);

      if (token.id === target.id) continue;

      forceVision(token, false);
      token.initializeVisionSource({ deleted: true });
    }

    forceVision(target, true);
    target.initializeVisionSource();

    activeTargetId = target.id;

    refreshVision();

    console.log(
      `Vision Switch | Vision now follows: ${target.name}`
    );
  }

  function restoreVision() {
    for (const token of canvas.tokens.placeables) {
      restoreToken(token);
    }

    activeTargetId = null;

    canvas.visibility.initializeSources();
    refreshVision();

    console.log("Vision Switch | Original vision restored");
  }

  function stop() {
    for (const hookId of combatHooks) {
      Hooks.off("updateCombat", hookId);
      Hooks.off("deleteCombat", hookId);
    }

    combatHooks = [];
    restoreVision();
  }

  const updateHook = Hooks.on("updateCombat", combat => {
    applySwitch(combat);
  });

  const deleteHook = Hooks.on("deleteCombat", () => {
    stop();
  });

  combatHooks.push(updateHook, deleteHook);

  if (game.combat?.started) {
    applySwitch(game.combat);
  }
});

# How ModLoader starts

[中文](ModLoaderAndModLoadingProcess%20-%20CN.md)

1. A patched SugarCube story format starts ModLoader before the game engine.
2. ModLoader reads archives and their `boot.json` from the HTML, remote sources, localStorage, and IndexedDB. It injects `scriptFileList_inject_early`, then awaits `scriptFileList_earlyload`. Mods queued during early loading can be loaded before addon registration.
3. Mods register with their addons. ModLoader runs `beforePatchModToGame`, merges scripts, styles, and passages, then runs `afterPatchModToGame`.
4. It runs `scriptFileList_preload`, `afterPreload`, and `ModLoaderLoadEnd`. SugarCube then starts the game.

[Load order](src/BeforeSC2/ModLoader.ts) · [Script runner](src/BeforeSC2/JsPreloader.ts)

## 2.4 Story updates in Thalia

`afterPatchModToGame` awaits each hook in registration order. Matching versions of selected bundled addons can share a DOM write. Later hooks in that group read the staged story through `getSC2DataInfoAfterPatch()`. ModLoader writes it before other hooks, on `rootNode` access or an explicit refresh, and at the end of the phase.

[Bundled hooks](src/BeforeSC2/AddonPlugin.ts) · [Story writes](src/BeforeSC2/SC2DataManager.ts)

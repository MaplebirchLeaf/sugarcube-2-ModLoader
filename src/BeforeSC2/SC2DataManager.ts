import {PassageDataItem, SC2DataInfo, SC2DataInfoCache, ScriptTextFileItem, StoryFiles, writeStoryFiles} from './SC2DataInfoCache';
import {ModDataLoadType, ModInfo, ModLoader} from "./ModLoader";
import {cloneDeep, isSafeInteger} from "lodash";
import {
    concatMergeSC2DataInfoCache,
    normalMergeSC2DataInfoCache,
    replaceMergeSC2DataInfoCache
} from "./MergeSC2DataInfoCache";
import {SimulateMergeResult} from "./SimulateMerge";
import {ModLoadController} from "./ModLoadController";
import {ReplacePatcher} from "./ReplacePatcher";
import {AddonPluginManager} from "./AddonPlugin";
import {DependenceChecker} from "./DependenceChecker";
import {PassageTracer} from "./PassageTracer";
import {Sc2EventTracer} from "./Sc2EventTracer";
import {SC2JsEvalContext} from "./SC2JsEvalContext";
import {ModUtils} from "./Utils";
import {JsPreloader} from "./JsPreloader";
import {HtmlTagSrcHook} from "./HtmlTagSrcHook";
import {LanguageManager} from "./LanguageManager";
import {WikifyTracer} from "./WikifyTracer";

interface StoryUpdate extends StoryFiles {
    passages: PassageDataItem[];
}

interface StoryFileNodes {
    script: HTMLScriptElement;
    style: HTMLStyleElement;
}

export class SC2DataManager {

    constructor(
        public thisWin: Window,
    ) {
        // init on there for fix babel https://github.com/babel/babel/issues/13779
        this.modUtils = new ModUtils(this, this.thisWin);
        this.modLoadController = new ModLoadController(this);
        this.passageTracer = new PassageTracer(this.thisWin);
        this.languageManager = new LanguageManager(this.thisWin, this);
        this.sc2EventTracer = new Sc2EventTracer(this.thisWin, this);
        this.jsPreloader = new JsPreloader(this, this.modUtils, this.thisWin);
        this.addonPluginManager = new AddonPluginManager(this, this.getModLoadController());
        this.sC2JsEvalContext = new SC2JsEvalContext(this);
        this.dependenceChecker = new DependenceChecker(this, this.getModUtils());
        this.htmlTagSrcHook = new HtmlTagSrcHook(this);
        this.wikifyTracer = new WikifyTracer(this);
        // this.
    }

    private modUtils; // = new ModUtils(this, this.thisWin);

    getModUtils() {
        return this.modUtils;
    }

    // it needs access modUtils, so must only init after modUtils
    private modLoadController: ModLoadController; // = new ModLoadController(this);

    getModLoadController() {
        return this.modLoadController;
    }

    get rootNode() {
        this.commitStoryUpdates();
        return this.thisWin.document.getElementsByTagName('tw-storydata')[0];
    }

    get styleNode() {
        return this.rootNode.getElementsByTagName('style');
    }

    get scriptNode() {
        return this.rootNode.getElementsByTagName('script');
    }

    get passageDataNodeList() {
        return Array.from(this.rootNode.getElementsByTagName('tw-passagedata'));
    }

    checkSC2Data() {
        this.commitStoryUpdates();
        const rNodes = this.thisWin.document.getElementsByTagName('tw-storydata');
        if (!rNodes) {
            console.error('checkSC2Data() (!rNodes)');
            return false;
        }
        if (rNodes.length !== 1) {
            console.error('checkSC2Data() (rNodes.length !== 1)');
            return false;
        }
        const rNode = rNodes[0];
        const stNodes = rNode.getElementsByTagName('style');
        if (!stNodes) {
            console.error('checkSC2Data() (!stNodes)');
            return false;
        }
        if (stNodes.length !== 1) {
            console.error('checkSC2Data() (stNodes.length !== 1)');
            return false;
        }
        const stNode = stNodes[0];
        const scNodes = rNode.getElementsByTagName('script');
        if (!scNodes) {
            console.error('checkSC2Data() (!scNodes)');
            return false;
        }
        if (scNodes.length !== 1) {
            console.error('checkSC2Data() (scNodes.length !== 1)');
            return false;
        }
        const passageDataNodes = rNode.getElementsByTagName('tw-storydata');
        if (!passageDataNodes) {
            console.error('checkSC2Data() (!passageDataNodes)');
            return false;
        }
        if (passageDataNodes.length < 1) {
            console.error('checkSC2Data() (passageDataNodes.length < 1)');
            return false;
        }
        const nn = Array.from(rNode.childNodes).map((T) => T.nodeName).filter(T => T.toUpperCase() !== 'TW-PASSAGEDATA');
        if (nn.length !== 2) {
            console.warn('checkSC2Data() (nn.length !== 2) some addtion unkown node in tw-storydata');
        }
        return true;
    }

    createNewSC2DataInfoFromNow(): SC2DataInfo {
        return new SC2DataInfoCache(
            this.getModLoadController().getLog(),
            'orgin',
            Array.from(this.scriptNode),
            Array.from(this.styleNode),
            Array.from(this.passageDataNodeList) as HTMLElement[],
        );
    }

    /**
     * 用于缓存原始的没有经过任何修改的原始的原版SC2Data
     * never set it to undefined OR overwrite it
     * @private
     */
    private originSC2DataInfoCache?: SC2DataInfoCache;

    earlyResetSC2DataInfoCache() {
        // keep originSC2DataInfoCache valid
        this.initSC2DataInfoCache();
        // this.originSC2DataInfoCache = undefined;
        // this.getSC2DataInfoCache();
        this.flushAfterPatchCache();
    }

    cleanAllCacheAfterModLoadEnd() {
        this.commitStoryUpdates();
        this.originSC2DataInfoCache?.clean();
        this.originSC2DataInfoCache?.destroy();
        this.originSC2DataInfoCache = undefined;
        this.cSC2DataInfoAfterPatchCache?.clean();
        this.cSC2DataInfoAfterPatchCache?.destroy();
        this.cSC2DataInfoAfterPatchCache = undefined;
    }

    initSC2DataInfoCache() {
        if (!this.originSC2DataInfoCache) {
            this.originSC2DataInfoCache = new SC2DataInfoCache(
                this.getModLoadController().getLog(),
                'orgin',
                Array.from(this.scriptNode),
                Array.from(this.styleNode),
                Array.from(this.passageDataNodeList) as HTMLElement[],
            );
            // console.log('getSC2DataInfoCache() init', this.originSC2DataInfoCache);
        }
    }

    /**
     * 读取原始的没有被修改过的SC2Data，
     * 对于mod来说，如无必要不要使用这里的数据，
     * 特别是合并时不要使用此处的数据作为数据源，而是使用 getSC2DataInfoAfterPatch()，否则会覆盖之前的mod的修改，导致之前的修改无效
     */
    getSC2DataInfoCache(): SC2DataInfoCache {
        this.initSC2DataInfoCache();
        // console.log('getSC2DataInfoCache() get', this.originSC2DataInfoCache);
        if (!this.originSC2DataInfoCache) {
            console.error('getSC2DataInfoCache() (!this.originSC2DataInfoCache)');
            this.getModLoadController().getLog().error('getSC2DataInfoCache() (!this.originSC2DataInfoCache)');
        }
        // TODO a immutable clone
        return this.originSC2DataInfoCache!;
    }

    private modLoader?: ModLoader;

    getModLoader() {
        if (!this.modLoader) {
            console.log('this.modLoadControllerCallback', this.getModLoadController());
            this.modLoader = new ModLoader(this, this.getModLoadController(), this.thisWin);
        }
        return this.modLoader;
    }

    private passageTracer: PassageTracer; // = new PassageTracer(this.thisWin);

    getPassageTracer(): PassageTracer {
        return this.passageTracer;
    }

    private languageManager: LanguageManager; // = new LanguageManager(this.thisWin, this);

    getLanguageManager(): LanguageManager {
        return this.languageManager;
    }

    private sc2EventTracer: Sc2EventTracer; // = new Sc2EventTracer(this.thisWin, this);

    getSc2EventTracer(): Sc2EventTracer {
        return this.sc2EventTracer;
    }

    private jsPreloader: JsPreloader; // = new JsPreloader(this, this.modUtils, this.thisWin);

    getJsPreloader(): JsPreloader {
        return this.jsPreloader;
    }

    private addonPluginManager: AddonPluginManager; // = new AddonPluginManager(this, this.getModLoadController());

    getAddonPluginManager(): AddonPluginManager {
        return this.addonPluginManager;
    }

    private sC2JsEvalContext: SC2JsEvalContext; // = new SC2JsEvalContext(this);

    getSC2JsEvalContext(): SC2JsEvalContext {
        return this.sC2JsEvalContext;
    }

    private dependenceChecker: DependenceChecker; // = new DependenceChecker(this, this.getModUtils());

    getDependenceChecker(): DependenceChecker {
        return this.dependenceChecker;
    }

    private htmlTagSrcHook: HtmlTagSrcHook; // = new HtmlTagSrcHook(this);

    getHtmlTagSrcHook(): HtmlTagSrcHook {
        return this.htmlTagSrcHook;
    }

    private wikifyTracer: WikifyTracer; // = new WikifyTracer(this);

    getWikifyTracer(): WikifyTracer {
        return this.wikifyTracer;
    }

    private conflictResult?: { mod: SC2DataInfo, result: SimulateMergeResult }[];

    startInitOk = false;

    async startInit() {
        if (this.startInitOk) {
            console.log('ModLoader ====== SC2DataManager startInit() already start');
            this.getModLoadController().logInfo('ModLoader ====== SC2DataManager startInit() already start');
            return;
        }
        this.startInitOk = true;

        console.log('ModLoader ====== SC2DataManager startInit() start');
        this.getModLoadController().logInfo('ModLoader ====== SC2DataManager startInit() start');

        // keep originSC2DataInfoCache valid, keep it have the unmodified vanilla data
        this.initSC2DataInfoCache();

        await this.getModLoader().loadMod([
            ModDataLoadType.Local,
            ModDataLoadType.Remote,
            ModDataLoadType.LocalStorage,
            ModDataLoadType.IndexDB,
        ]);

        this.getDependenceChecker().check();

        this.conflictResult = this.getModLoader().checkModConflictList();
        console.log('ModLoader ====== mod conflictResult', this.conflictResult.map(T => {
            return {
                name: T.mod.dataSource,
                style: Array.from(T.result.styleFileItems.conflict),
                script: Array.from(T.result.scriptFileItems.conflict),
                passage: Array.from(T.result.passageDataItems.conflict),
            };
        }));

        if (!this.getModLoader().checkModCacheData()) {
            // never go there
            console.error('ModLoader ====== SC2DataManager startInit() checkData() fail. never go there.');
            this.getModLoadController().logError('ModLoader ====== SC2DataManager startInit() checkData() fail. Data consistency check failed.. never go there.');
        }
        if (!this.getModLoader().checkModCacheUniq()) {
            console.error('ModLoader ====== SC2DataManager startInit() checkNameUniq() fail. never go there.');
            this.getModLoadController().logError('ModLoader ====== SC2DataManager startInit() checkNameUniq() fail. Data consistency check failed.. never go there.');
        }

        await this.getAddonPluginManager().triggerHook('beforePatchModToGame');
        await this.patchModToGame();
        await this.getAddonPluginManager().triggerHook('afterPatchModToGame');
        this.getModLoadController().logInfo('ModLoader ====== SC2DataManager startInit() end. To Start JsPreloader.....');
    }

    getConflictResult() {
        return this.conflictResult;
    }

    private cSC2DataInfoAfterPatchCache?: SC2DataInfoCache;
    private deferStoryWrites = false;
    private pendingStory?: { update: StoryUpdate; cache: SC2DataInfoCache };

    setDeferStoryWrites(defer: boolean) {
        this.deferStoryWrites = defer;
        if (!defer) this.commitStoryUpdates();
    }

    commitStoryUpdates() {
        const pending = this.pendingStory;
        if (!pending) return;
        this.pendingStory = undefined;
        this.writeStory(pending.update, this.cSC2DataInfoAfterPatchCache!, pending.cache);
    }

    /**
     * 获取最新的SC2Data，此处获得的是之前的mod修改后的最新的SC2Data数据，
     * 此处使用了缓存，如果修改了SC2Data，请调用 flushAfterPatchCache() 来清除缓存，重新从html中读取最新的SC2Data
     */
    getSC2DataInfoAfterPatch() {
        // keep originSC2DataInfoCache valid
        this.initSC2DataInfoCache();
        if (this.pendingStory) return this.pendingStory.cache;
        if (!this.cSC2DataInfoAfterPatchCache) {
            this.cSC2DataInfoAfterPatchCache = new SC2DataInfoCache(
                this.getModLoadController().getLog(),
                'orgin',
                Array.from(this.scriptNode),
                Array.from(this.styleNode),
                Array.from(this.passageDataNodeList) as HTMLElement[],
            );
        }
        // console.log('getSC2DataInfoAfterPatch() get', this.cSC2DataInfoAfterPatchCache);
        return this.cSC2DataInfoAfterPatchCache;
    }

    flushAfterPatchCache() {
        this.commitStoryUpdates();
        this.cSC2DataInfoAfterPatchCache?.destroy();
        this.cSC2DataInfoAfterPatchCache = undefined;
        this.getSC2DataInfoAfterPatch();
    }

    replaceStory(next: SC2DataInfo, previous: SC2DataInfoCache) {
        this.initSC2DataInfoCache();
        const rawRoot = this.thisWin.document.getElementsByTagName('tw-storydata')[0];
        // Custom writers still receive the caller's data and are read back from the DOM.
        const originalWriters = this.makeScriptNode === SC2DataManager.prototype.makeScriptNode
            && this.makeStyleNode === SC2DataManager.prototype.makeStyleNode;
        const nodes = originalWriters ? undefined : {script: this.makeScriptNode(next), style: this.makeStyleNode(next)};
        const scripts = originalWriters ? this.sortScriptFiles(next) : next.scriptFileItems.items;
        const styles = next.styleFileItems.items;
        const passages = next.passageDataItems.items;
        if (originalWriters && this.deferStoryWrites
            && previous === (this.pendingStory?.cache ?? this.cSC2DataInfoAfterPatchCache)
            && !this.thisWin.customElements?.get('tw-storydata')
            && rawRoot.hasAttribute('hidden') && !this.thisWin.customElements?.get('tw-passagedata')) {
            // Keep the eventual write independent of edits to either caller's data view.
            const update = {
                scripts: scripts.map(({id, name, content}) => ({id, name, content})),
                styles: styles.map(({id, name, content}) => ({id, name, content})),
                passages: passages.map(item => ({...item, tags: item.tags?.slice()})),
            };
            const cache = new SC2DataInfoCache(this.modLoadController.getLog(), 'orgin', [], [], [], update.passages, update);
            this.pendingStory?.cache.destroy();
            this.pendingStory = {update, cache};
            cache.deferNodeReads(() => this.commitStoryUpdates());
            return;
        }
        const pendingCache = this.pendingStory?.cache;
        this.commitStoryUpdates();
        this.writeStory({scripts, styles, passages}, previous === pendingCache ? this.cSC2DataInfoAfterPatchCache! : previous, undefined, nodes);
    }

    private writeStory(update: StoryUpdate, previous: SC2DataInfoCache, staged?: SC2DataInfoCache, rendered?: StoryFileNodes) {
        const root = this.rootNode;
        const {scripts, styles, passages} = update;
        const script = rendered?.script ?? this.makeStoryFileNode('script', scripts);
        const style = rendered?.style ?? this.makeStoryFileNode('style', styles);
        const oldNodes = previous.passageDataNodes;
        const customPassage = this.thisWin.customElements?.get('tw-passagedata');
        const inplace = !customPassage && this.canPatchPassages(previous, passages);
        const nodes = passages.map((passage, index) => {
            const node = oldNodes[index];
            return inplace && node && this.matchesPassage(node, passage) ? node : this.makePassageNode(passage);
        });
        const append = this.thisWin.document.createDocumentFragment();
        if (inplace) {
            root.replaceChild(script, previous.scriptNode[0]);
            root.replaceChild(style, previous.styleNode[0]);
            nodes.forEach((node, index) => {
                const old = oldNodes[index];
                if (!old) append.appendChild(node);
                else if (old !== node) root.replaceChild(node, old);
            });
        } else {
            for (const node of [...previous.styleNode, ...previous.scriptNode, ...oldNodes]) root.removeChild(node);
            append.appendChild(script);
            append.appendChild(style);
            for (const node of nodes) append.appendChild(node);
        }
        if (append.hasChildNodes()) root.appendChild(append);

        // External DOM edits and custom elements can change the data that was written.
        if (
            customPassage ||
            this.thisWin.customElements?.get('tw-storydata') ||
            this.scriptNode.length !== 1 ||
            this.styleNode.length !== 1 ||
            root.getElementsByTagName('tw-passagedata').length !== nodes.length
        ) {
            this.flushAfterPatchCache();
            if (staged && this.cSC2DataInfoAfterPatchCache) {
                const {scriptNode, styleNode, passageDataNodes} = this.cSC2DataInfoAfterPatchCache;
                staged.attachNodes(scriptNode, styleNode, passageDataNodes);
                staged.destroy();
            }
            return;
        }
        const cache = staged ?? new SC2DataInfoCache(this.modLoadController.getLog(), 'orgin', [script], [style], nodes,
            passages, !rendered && root.hasAttribute('hidden') ? update : undefined);
        if (staged) staged.attachNodes([script], [style], nodes);
        this.cSC2DataInfoAfterPatchCache?.destroy();
        this.cSC2DataInfoAfterPatchCache = cache;
    }

    private canPatchPassages(previous: SC2DataInfoCache, passages: PassageDataItem[]): boolean {
        const {scriptNode: scripts, styleNode: styles, passageDataNodes: nodes} = previous;
        return scripts.length === 1 && styles.length === 1 && nodes.length > 0 && nodes.length <= passages.length
            && scripts[0].parentNode === this.rootNode && scripts[0].nextElementSibling === styles[0]
            && styles[0].nextElementSibling === nodes[0]
            && nodes[nodes.length - 1] === this.rootNode.lastElementChild
            && nodes.every((node, index) =>
                node.getAttribute('name') === passages[index].name
                && node.nextElementSibling === (nodes[index + 1] ?? null)
            );
    }

    private matchesPassage(node: HTMLElement, passage: PassageDataItem): boolean {
        const id = passage.id > 0 ? String(passage.id) : null;
        const position = passage.position || null;
        const size = passage.size || null;
        return node.attributes.length === 2 + Number(id !== null) + Number(position !== null) + Number(size !== null)
            && node.getAttribute('pid') === id
            && node.getAttribute('position') === position
            && node.getAttribute('size') === size
            && node.getAttribute('tags') === (passage.tags?.join(' ') ?? '')
            && node.childNodes.length <= 1
            && (node.firstChild === null || node.firstChild.nodeType === 3)
            && node.textContent === (passage.content ?? '');
    }

    async applyReplacePatcher(modSC2DataInfoCache: SC2DataInfo) {

        const modOrder = this.getModLoader().getModCacheOneArray();

        for (const mod of modOrder) {
            for (const rp of mod.mod.replacePatcher as ReplacePatcher[]) {
                const modName = mod.name;
                console.log('ModLoader ====== applyReplacePatcher() Replace Patch', [modName, rp.patchFileName]);
                await this.getModLoadController().ReplacePatcher_start(modName, rp.patchFileName);
                const log = this.getModLoadController().getLog();
                try {
                    rp.applyReplacePatcher(modSC2DataInfoCache);
                } catch (e: any | Error) {
                    console.error('ModLoader ====== applyReplacePatcher() Replace Patch Error: ', e);
                    log.error(`ModLoader ====== applyReplacePatcher() Replace Patch Error: [${e?.message ? e.message : e}]`);
                }
                await this.getModLoadController().ReplacePatcher_end(modName, rp.patchFileName);
                console.log('ModLoader ====== applyReplacePatcher() Replace Patch', [modName, rp.patchFileName]);
            }
        }

    }

    async patchModToGame() {
        await this.getModLoadController().PatchModToGame_start();

        const modOrder = this.getModLoader().getModCacheArray();
        this.flushAfterPatchCache();
        const originSC2DataInfoCache = this.getSC2DataInfoAfterPatch();

        // concat mod
        console.log('ModLoader ====== patchModToGame() Concat Mod');
        const em = normalMergeSC2DataInfoCache(
            new SC2DataInfo(this.getModLoadController().getLog(), 'EmptyMod'),
            ...modOrder.map(T => T.mod)
                .filter((T): T is ModInfo => !!T)
                .map(T => T.cache)
        );
        // console.log('em scriptFileItems length', em.scriptFileItems.items.length);
        // console.log('originSC2DataInfoCache scriptFileItems length', originSC2DataInfoCache.scriptFileItems.items.length);

        // replace orgin img
        // for (const imgRPath of this.getModLoader().getModImgFileReplaceList()) {
        //     em.passageDataItems.items.forEach(T => {
        //         T.content = T.content.replace(imgRPath[0], imgRPath[1]);
        //     });
        //     em.styleFileItems.items.forEach(T => {
        //         T.content = T.content.replace(imgRPath[0], imgRPath[1]);
        //     });
        //     em.scriptFileItems.items.forEach(T => {
        //         T.content = T.content.replace(imgRPath[0], imgRPath[1]);
        //     });
        // }

        // console.log('originSC2DataInfoCache', originSC2DataInfoCache.scriptNode[0].innerHTML);
        // console.log('patchModToGame() originSC2DataInfoCache', structuredClone(originSC2DataInfoCache.scriptFileItems));
        // console.log('em', em);
        console.log('ModLoader ====== patchModToGame() Replace Game');
        // then replace origin
        const modSC2DataInfoCache = replaceMergeSC2DataInfoCache(
            originSC2DataInfoCache.cloneSC2DataInfo(),
            em,
        );
        // console.log('patchModToGame() originSC2DataInfoCache', structuredClone(originSC2DataInfoCache.scriptFileItems));
        // console.log('patchModToGame() originSC2DataInfoCache', originSC2DataInfoCache);
        // console.log('patchModToGame() modSC2DataInfoCache', modSC2DataInfoCache);
        // console.log('patchModToGame() modSC2DataInfoCache scriptFileItems length', modSC2DataInfoCache.scriptFileItems.items.length);

        await this.applyReplacePatcher(modSC2DataInfoCache);

        const newScriptNode = this.makeScriptNode(modSC2DataInfoCache);

        const newStyleNode = this.makeStyleNode(modSC2DataInfoCache);

        const passageDataItems = modSC2DataInfoCache.passageDataItems.items;

        // console.log('patchModToGame() newScriptNode', newScriptNode);
        // console.log('patchModToGame() newStyleNode', newStyleNode);
        // console.log('patchModToGame() passageDataItems', passageDataItems);

        const rootNode = this.rootNode;
        const styleNode = this.styleNode;
        const scriptNode = this.scriptNode;
        const passageDataNodeList = this.passageDataNodeList;

        // remove old
        for (const node of Array.from(styleNode)) {
            rootNode.removeChild(node);
        }
        for (const node of Array.from(scriptNode)) {
            rootNode.removeChild(node);
        }
        for (const node of Array.from(passageDataNodeList)) {
            rootNode.removeChild(node);
        }

        // add new
        rootNode.appendChild(newScriptNode);
        rootNode.appendChild(newStyleNode);
        await this.appendPassageNodeSmart(rootNode, passageDataItems);

        // update cache
        this.flushAfterPatchCache();

        await this.getModLoadController().PatchModToGame_end();
    }

    getPatchModToGamePassageBatchSize(total: number) {
        const nav = this.thisWin.navigator as Navigator & {
            deviceMemory?: number,
            hardwareConcurrency?: number,
        };
        const deviceMemory = nav.deviceMemory || 4;
        const hardwareConcurrency = nav.hardwareConcurrency || 4;
        if (total <= 200) {
            return total;
        }
        if (deviceMemory <= 2 || hardwareConcurrency <= 4) {
            return 50;
        }
        if (total >= 2000 || deviceMemory <= 4 || hardwareConcurrency <= 6) {
            return 150;
        }
        return total;
    }

    async waitPatchModToGameIdle() {
        await new Promise<void>((resolve) => {
            const requestIdleCallback = (this.thisWin as any).requestIdleCallback;
            if (requestIdleCallback) {
                requestIdleCallback(() => resolve(), {timeout: 80});
            } else {
                this.thisWin.setTimeout(() => resolve(), 0);
            }
        });
    }

    async appendPassageNodeSmart(rootNode: Element, passageDataItems: PassageDataItem[]) {
        const batchSize = this.getPatchModToGamePassageBatchSize(passageDataItems.length);
        for (let i = 0; i < passageDataItems.length; i += batchSize) {
            const fragment = this.thisWin.document.createDocumentFragment();
            const end = Math.min(i + batchSize, passageDataItems.length);
            for (let n = i; n < end; n++) {
                fragment.appendChild(this.makePassageNode(passageDataItems[n]));
            }
            rootNode.appendChild(fragment);
            if (end < passageDataItems.length) {
                await this.waitPatchModToGameIdle();
            }
        }
    }

    makePassageNode(T: PassageDataItem) {
        const s = this.thisWin.document.createElement('tw-passagedata');
        if (T.id && T.id > 0) {
            s.setAttribute('pid', '' + T.id);
        }
        s.setAttribute('name', T.name);
        // console.log('tags', T.tags);
        s.setAttribute('tags', T.tags?.join(' ') || '');
        if (T.position) {
            s.setAttribute('position', T.position);
        }
        if (T.size) {
            s.setAttribute('size', T.size);
        }
        // s.innerText = `:: Widgets ${T.name}${T.tags?.length > 0 ? ` [${T.tags.join(' ')}]` : ''}\n${T.content}\n`;
        s.textContent = T.content;
        // s.innerHTML = T.content;
        return s;
    }

    makeStyleNode(sc: SC2DataInfo) {
        return this.makeStoryFileNode('style', sc.styleFileItems.items);
    }

    makeScriptNode(sc: SC2DataInfo) {
        return this.makeStoryFileNode('script', this.sortScriptFiles(sc));
    }

    private makeStoryFileNode<K extends 'script' | 'style'>(tag: K, files: readonly ScriptTextFileItem[]): HTMLElementTagNameMap[K] {
        const type = tag === 'script' ? 'script' : 'stylesheet';
        const node = this.thisWin.document.createElement(tag);
        node.setAttribute('type', tag === 'script' ? 'text/twine-javascript' : 'text/twine-css');
        node.setAttribute('role', type);
        node.setAttribute('id', `twine-user-${type}`);
        node.textContent = writeStoryFiles(type, files);
        return node;
    }

    private sortScriptFiles(sc: SC2DataInfo) {
        return sc.scriptFileItems.items.sort((a, b) => {
            if (isSafeInteger(a.id) && isSafeInteger(b.id)) {
                if (a.id === 0 || b.id === 0) {
                    // o always in last
                    if (a.id === 0 && b.id !== 0) {
                        return 1;
                    }
                    if (a.id !== 0 && b.id === 0) {
                        return -1;
                    }
                    if (a.id === 0 && b.id === 0) {
                        return 0;
                    }
                }
                if (a.id < b.id) {
                    return -1;
                }
                if (a.id === b.id) {
                    return 0;
                }
                if (a.id > b.id) {
                    return 1;
                }
            }
            if (isSafeInteger(a.id)) {
                return -1;
            }
            if (isSafeInteger(b.id)) {
                return 1;
            }
            return 0;
        });
    }

    rePlacePassage(toRemovePassageDataNodeList: Element[], toAddPassageDataNodeList: Element[],) {
        console.log('rePlacePassage()', toRemovePassageDataNodeList, toAddPassageDataNodeList);
        const rootNode = this.rootNode;
        console.log('rePlacePassage() rootNode', rootNode);
        const log = this.getModLoadController().getLog();
        for (const node of toRemovePassageDataNodeList) {
            const rn = rootNode.removeChild(node);
            if (!rn) {
                console.log('rePlacePassage() (!rn)', [node]);
                log.warn(`rePlacePassage() (!rn) [${node.getAttribute('name')}]`);
            }
        }
        for (const node of toAddPassageDataNodeList) {
            const an = rootNode.appendChild(node);
            if (!an) {
                console.log('rePlacePassage() (!an)', [node]);
                log.warn(`rePlacePassage() (!an) [${node.getAttribute('name')}]`);
            }
        }
    }

}

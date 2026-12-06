import {LogWrapper} from "./ModLoadController";
import {cloneDeep, parseInt} from "lodash";

export interface StyleTextFileItem {
    // 0 means no id
    id: number;
    name: string;
    content: string;
}

export interface ScriptTextFileItem {
    // 0 means no id
    id: number;
    name: string;
    content: string;
}

type StoryFileType = 'script' | 'stylesheet';

export interface StoryFiles {
    scripts: readonly ScriptTextFileItem[];
    styles: readonly StyleTextFileItem[];
}

const storyFileMarker = {
    script: /(\/\* twine-user-script #)(\d+): "([^'"]+)" \*\//,
    stylesheet: /(\/\* twine-user-stylesheet #)(\d+): "([^'"]+)" \*\//,
};

function readStoryFiles(type: StoryFileType, text: string): ScriptTextFileItem[] {
    const prefix = `/* twine-user-${type} #`;
    const parts = text.split(storyFileMarker[type]);
    const items: ScriptTextFileItem[] = [];
    for (let i = 0; i < parts.length; i++) {
        if (parts[i] === prefix) {
            items.push({id: parseInt(parts[++i]), name: parts[++i], content: parts[++i]});
        }
    }
    return items;
}

export function writeStoryFiles(type: StoryFileType, items: readonly ScriptTextFileItem[]): string {
    return items.reduce((text, item) => text + `/* twine-user-${type} #${item.id}: "${item.name}" */${item.content}\n`, '');
}

function copyWrittenFiles(type: StoryFileType, items: readonly ScriptTextFileItem[]): ScriptTextFileItem[] {
    const prefix = `/* twine-user-${type} #`;
    const copy: ScriptTextFileItem[] = [];
    for (const item of items) {
        // A custom header or a marker inside the file can affect how Twine splits the text.
        if (!item || !Number.isSafeInteger(item.id) || item.id < 0
            || typeof item.name !== 'string' || !item.name || /['"]/.test(item.name)
            || typeof item.content !== 'string' || item.content.includes(prefix)) {
            return readStoryFiles(type, writeStoryFiles(type, items));
        }
        // Preserve the separator that subsequent patches used to receive from the DOM reader.
        copy.push({id: item.id === 0 ? 0 : item.id, name: item.name, content: item.content + '\n'});
    }
    return copy;
}

export interface PassageDataItem {
    // 0 means no id
    id: number;
    name: string;
    tags: string[];
    content: string;
    // dont care
    position?: string;
    // dont care
    size?: string;
}

export class CacheRecord<T extends { name: string, content: string }> {
    constructor(
        public log: LogWrapper,
        public dataSource: string,
        public cacheRecordName: string,
        public needBuildNoPathCache: boolean = false,
    ) {
    }

    getNoPathNameFromString(s: string) {
        // get file name `error.js` from `game\\00-framework-tools\\01-error\\error.js` like string
        const path = s.split(/(\\|\/)/g);
        if (path.length < 2) {
            return s;
        }
        return path[path.length - 1];
    }

    noPathCache?: Map<string, string[]> = new Map<string, string[]>();

    buildNoPathCache() {
        if (!this.needBuildNoPathCache) {
            this.noPathCache = undefined;
            return;
        }
        this.noPathCache = new Map<string, string[]>();
        for (const k of this.map.keys()) {
            const kk = this.getNoPathNameFromString(k);
            if (!this.noPathCache.has(kk)) {
                this.noPathCache.set(kk, [k]);
            } else {
                this.noPathCache.get(kk)!.push(k);
            }
        }
        // check noPathCache no duplicate
        for (const [k, v] of this.noPathCache) {
            if (v.length > 1) {
                console.warn('CacheRecord.buildNoPathCache() has duplicate name:', k, v);
                this.log.warn(`CacheRecord.buildNoPathCache() has duplicate name: [${k}] [${v.join('], [')}]`);
            }
        }
    }

    destroy() {
        this.items = [];
        this.map.clear();
        this.noPathCache?.clear();
        this.noPathCache = undefined;
        this.noName = [];
        this.dataSource = '';
        this.cacheRecordName = '';
    }

    clean() {
        this.items = [];
        this.map.clear();
        this.noName = [];
        this.dataSource = '';
        this.cacheRecordName = '';
        this.buildNoPathCache();
    }

    items: T[] = [];

    fillMap() {
        this.map.clear();
        this.noName = [];
        for (const item of this.items) {
            if (item.name) {
                if (this.map.has(item.name)) {
                    console.warn('CacheRecord.fillMap() has duplicate name:',
                        [item.name],
                        [this.cacheRecordName, this.dataSource],
                    );
                    this.log.warn(`CacheRecord.fillMap() has duplicate name: [${item.name}] [${this.cacheRecordName} ${this.dataSource}]`);
                }
                this.map.set(item.name, item);
            } else {
                this.noName.push(item);
            }
        }
        this.buildNoPathCache();
    }

    back2Array() {
        this.items = Array.from(this.map.values()).concat(this.noName);
    }

    map: Map<string, T> = new Map<string, T>();
    noName: T[] = [];

    replaceMerge(c: CacheRecord<T>, noWarnning: boolean = false) {
        // console.log('CacheRecord.replaceMerge() start this.items', this.items.length);
        // console.log('CacheRecord.replaceMerge() start this.map.size', this.map.size);
        for (const item of c.items) {
            if (this.map.has(item.name)) {
                if (!noWarnning) {
                    console.warn('CacheRecord.replaceMerge() has duplicate name:',
                        [this.cacheRecordName, this.dataSource],
                        [c.cacheRecordName, c.dataSource],
                        this.map,
                        c.items,
                        [item.name, item.content],
                    );
                    this.log.warn(`CacheRecord.replaceMerge() has duplicate name: ` +
                        `[${this.cacheRecordName} ${this.dataSource}] [${c.cacheRecordName} ${c.dataSource}] ${item.name}`);
                }
            }
            this.map.set(item.name, item);
        }
        this.noName = this.noName.concat(c.noName);
        this.items = Array.from(this.map.values()).concat(this.noName);
        // console.log('CacheRecord.replaceMerge() end this.items', this.items.length);
        // console.log('CacheRecord.replaceMerge() end this.map.size', this.map.size);
        this.buildNoPathCache();
    }

    concatMerge(c: CacheRecord<T>) {
        for (const item of c.items) {
            if (this.map.has(item.name)) {
                const n = this.map.get(item.name)!;
                n.content = n.content + '\n' + item.content;
            } else {
                this.map.set(item.name, item);
            }
        }
        this.noName = this.noName.concat(c.noName);
        this.items = Array.from(this.map.values()).concat(this.noName);
        this.buildNoPathCache();
    }

    public getByNameWithNoPath(s: string): T | undefined {
        const orgS = this.noPathCache?.get(s) ?? [s];
        return this.map.get(orgS[0]);
    }

    public getByNameWithOrWithoutPath(s: string): T | undefined {
        const o = this.map.get(s);
        if (o) {
            return o;
        }
        const orgS = this.noPathCache?.get(s) ?? [s];
        return this.map.get(orgS[0]);
    }

}

export class SC2DataInfo {
    styleFileItems: CacheRecord<StyleTextFileItem>; // = new CacheRecord<StyleTextFileItem>(this.log, this.dataSource, 'styleFileItems');
    scriptFileItems: CacheRecord<ScriptTextFileItem>; // = new CacheRecord<ScriptTextFileItem>(this.log, this.dataSource, 'scriptFileItems');
    passageDataItems: CacheRecord<PassageDataItem>; // = new CacheRecord<PassageDataItem>(this.log, this.dataSource, 'passageDataItems');

    constructor(
        public log: LogWrapper,
        // 'orgin' OR modName
        public dataSource: string,
    ) {
        // init on there for fix babel https://github.com/babel/babel/issues/13779
        this.styleFileItems = new CacheRecord<StyleTextFileItem>(this.log, this.dataSource, 'styleFileItems');
        this.scriptFileItems = new CacheRecord<ScriptTextFileItem>(this.log, this.dataSource, 'scriptFileItems', true);
        this.passageDataItems = new CacheRecord<PassageDataItem>(this.log, this.dataSource, 'passageDataItems');
    }

    clean() {
        this.scriptFileItems.clean();
    }

    destroy() {
        this.styleFileItems.destroy();
        this.scriptFileItems.destroy();
        this.passageDataItems.destroy();
    }
}

export class SC2DataInfoCache extends SC2DataInfo {
    private commitBeforeNodeRead?: () => void;

    cloneSC2DataInfo() {
        const r = new SC2DataInfo(
            this.log,
            this.dataSource,
        );
        r.styleFileItems = cloneDeep(this.styleFileItems);
        r.scriptFileItems = cloneDeep(this.scriptFileItems);
        r.passageDataItems = cloneDeep(this.passageDataItems);
        return r;
    }

    destroy() {
        this.commitBeforeNodeRead = undefined;
        super.destroy();
    }

    deferNodeReads(commit: () => void) {
        this.commitBeforeNodeRead = commit;
        for (const key of ['scriptNode', 'styleNode', 'passageDataNodes'] as const) {
            let nodes = this[key];
            Object.defineProperty(this, key, {
                configurable: true,
                enumerable: true,
                get: () => {
                    this.commitBeforeNodeRead?.();
                    return nodes;
                },
                set: (written: typeof nodes) => { nodes = written; },
            });
        }
    }

    attachNodes(scripts: HTMLScriptElement[], styles: HTMLStyleElement[], passages: HTMLElement[]) {
        this.commitBeforeNodeRead = undefined;
        this.scriptNode = scripts;
        this.styleNode = styles;
        this.passageDataNodes = passages;
    }

    constructor(
        public log: LogWrapper,
        public dataSource: string,
        public scriptNode: HTMLScriptElement[],
        public styleNode: HTMLStyleElement[],
        public passageDataNodes: HTMLElement[],
        passages?: readonly PassageDataItem[],
        writtenFiles?: StoryFiles,
    ) {
        super(log, dataSource);

        this.styleFileItems.items = writtenFiles
            ? copyWrittenFiles('stylesheet', writtenFiles.styles)
            : styleNode.flatMap(node => readStoryFiles('stylesheet', node.innerText));
        this.styleFileItems.fillMap();

        this.scriptFileItems.items = writtenFiles
            ? copyWrittenFiles('script', writtenFiles.scripts)
            : scriptNode.flatMap(node => readStoryFiles('script', node.innerText));
        this.scriptFileItems.fillMap();

        if (passages) {
            // makePassageNode writes text directly; keep the same defaults as a DOM read.
            this.passageDataItems.items = passages.map(item => ({
                id: item.id > 0 ? parseInt(String(item.id)) : 0,
                name: item.name,
                tags: (item.tags?.join(' ') ?? '').split(' '),
                content: item.content ?? '',
                position: item.position || '',
                size: item.size || '',
            }));
        } else for (const passageDataNode of passageDataNodes) {
            // <tw-passagedata pid="1" name="Upgrade Waiting Room" tags="widget" position="100,100" size="100,100">xxxxx</tw-passagedata>
            this.passageDataItems.items.push({
                id: parseInt(passageDataNode.getAttribute('pid') || '0'),
                name: passageDataNode.getAttribute('name') || '',
                tags: passageDataNode.getAttribute('tags')?.split(' ') || [],
                content: passageDataNode.innerText || '',
                position: passageDataNode.getAttribute('position') || '',
                size: passageDataNode.getAttribute('size') || '',
            });
        }
        this.passageDataItems.fillMap();

    }


}

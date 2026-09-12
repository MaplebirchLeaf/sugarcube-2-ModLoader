import {beforeEach, describe, expect, test, spyOn} from 'bun:test';
import 'fake-indexeddb/auto';
import {createStore, get, set, del, keys, type UseStore} from 'idb-keyval';
import JSZip from 'jszip';
import {IndexDBLoader} from './core-runtime';
import {getRuntimeBudget} from '../src/BeforeSC2/RuntimeBudget';

let db: UseStore;
beforeEach(() => { db = createStore(`test-${crypto.randomUUID()}`, 'mods'); });

const manifest = {name: 'sample', version: '1.0.0', styleFileList: [], scriptFileList: [], tweeFileList: [], imgFileList: []};
const mib = 1024 * 1024;

describe('IndexedDB mod archives', () => {
    test('presence and cached metadata do not read archive payloads', async () => {
        await IndexDBLoader.setModData('sample', new Uint8Array(3 * mib), db, manifest as never);
        const reads: string[] = [];
        const observed: UseStore = (mode, callback) => db(mode, store => {
            const original = store.get.bind(store);
            store.get = key => { reads.push(String(key)); return original(key); };
            return callback(store);
        });
        expect(await IndexDBLoader.hasModData('sample', observed)).toBe(true);
        expect(await IndexDBLoader.getModMetadata('sample', observed)).toEqual(manifest);
        expect(reads.every(key => key.endsWith(':metadata'))).toBe(true);
    });

    test('loads chunks in bounded batches and rejects missing or truncated chunks', async () => {
        const data = new Uint8Array(7 * mib + 3).fill(17);
        await IndexDBLoader.setModData('sample', data, db);
        let largestBatch = 0;
        const observed: UseStore = (mode, callback) => db(mode, store => {
            let reads = 0;
            const original = store.get.bind(store);
            store.get = key => { if (String(key).includes(':part:')) largestBatch = Math.max(largestBatch, ++reads); return original(key); };
            return callback(store);
        });
        expect(await IndexDBLoader.getModData('sample', observed)).toEqual(data);
        expect(largestBatch).toBeLessThanOrEqual(getRuntimeBudget().chunkBytes / mib);
        const record = await get(IndexDBLoader.calcModNameKey('sample'), db);
        const key = IndexDBLoader.calcModPartKey('sample', record[3], 2);
        const storedPart = await get(key, db);
        expect(storedPart.buffer.byteLength).toBe(storedPart.byteLength);
        await set(key, new Uint8Array(2), db);
        expect(await IndexDBLoader.getModData('sample', db)).toBeUndefined();
        await del(key, db);
        expect(await IndexDBLoader.hasModData('sample', db)).toBe(false);
    });

    test('failed chunk imports preserve the previous archive and remove staged fragments', async () => {
        const old = new Uint8Array([1, 2, 3]);
        await IndexDBLoader.setModData('sample', old, db, manifest as never);
        const before = await keys(db);
        let writes = 0;
        const failing: UseStore = (mode, callback) => db(mode, store => {
            if (mode === 'readwrite' && ++writes === 2) return Promise.reject(new Error('simulated quota failure'));
            return callback(store);
        });
        await expect(IndexDBLoader.setModData('sample', new Uint8Array(7 * mib), failing)).rejects.toThrow('simulated quota failure');
        expect(await IndexDBLoader.getModData('sample', db)).toEqual(old);
        expect(await IndexDBLoader.getModMetadata('sample', db)).toEqual(manifest);
        expect(await keys(db)).toEqual(before);
    });

    test('legacy metadata is backfilled once and invalidated when the archive is replaced', async () => {
        const archive = await new JSZip().file('boot.json', JSON.stringify(manifest)).generateAsync({type: 'uint8array'});
        await set(IndexDBLoader.calcModNameKey('sample'), archive, db);
        expect(await IndexDBLoader.getModMetadata('sample', db)).toEqual(manifest);
        const next = {...manifest, version: '2.0.0'};
        const replacement = await new JSZip().file('boot.json', JSON.stringify(next)).generateAsync({type: 'uint8array'});
        await IndexDBLoader.setModData('sample', replacement, db);
        expect(await IndexDBLoader.getModMetadata('sample', db)).toEqual(next);
        await IndexDBLoader.delModData('sample', db);
        expect(await keys(db)).toEqual([]);
    });

    test('an oversized archive loads alone and a read failure does not discard later mods', async () => {
        const largeSize = getRuntimeBudget().prefetchBytes + 1;
        await IndexDBLoader.setModData('large', new Uint8Array(largeSize), db);
        await IndexDBLoader.setModData('next', new Uint8Array([2]), db);
        await set(IndexDBLoader.K.list, JSON.stringify(['large', 'broken', 'next']), db);
        const events: string[] = [];
        const read = spyOn(IndexDBLoader, 'getModData').mockImplementation(async name => {
            events.push(`read:${name}`);
            if (name === 'broken') throw new Error('database unavailable');
            return new Uint8Array([name === 'large' ? 1 : 2]);
        });
        class Loader extends IndexDBLoader {
            protected override async initZipReader(data: Uint8Array) {
                events.push(`init:${data[0]}`);
                return undefined;
            }
        }
        try {
            const loader = new Loader({logInfo() {}, logWarning() {}, logError() {}} as never, {} as never);
            loader.customStore = db;
            expect(await loader.load()).toBe(true);
            expect(events.indexOf('read:broken')).toBeGreaterThan(events.indexOf('init:1'));
            expect(events.at(-1)).toBe('init:2');
        } finally {
            read.mockRestore();
        }
    });

    test('metadata lookup tolerates deletion after its presence check', async () => {
        await IndexDBLoader.setModData('sample', new Uint8Array([1]), db, manifest as never);
        const presence = spyOn(IndexDBLoader, 'hasModData').mockImplementation(async () => {
            await IndexDBLoader.delModData('sample', db);
            return true;
        });
        try {
            expect(await IndexDBLoader.getModMetadata('sample', db)).toBeUndefined();
        } finally {
            presence.mockRestore();
        }
    });
});

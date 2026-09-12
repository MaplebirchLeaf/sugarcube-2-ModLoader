import {beforeEach, expect, test} from 'bun:test';
import {ModImgGetterDefault, StaticModImgLruCache, ModLoadController} from './core-runtime';

const logger = {log() {}, warn() {}, error() {}};
beforeEach(() => StaticModImgLruCache.clear());

test('concurrent image requests share decoding and distinct archive versions do not share stale pixels', async () => {
    let reads = 0;
    const zip = {zip: {file: () => ({async: async () => { reads++; await Bun.sleep(1); return 'old'; }})}};
    const first = new ModImgGetterDefault('sample', zip as never, 'img.png', logger);
    const second = new ModImgGetterDefault('sample', zip as never, 'img.png', logger);
    const results = await Promise.all(Array.from({length: 100}, (_, i) => (i % 2 ? first : second).getBase64Image()));
    expect(reads).toBe(1);
    expect(new Set(results).size).toBe(1);
    const replacement = new ModImgGetterDefault('sample', {zip: {file: () => ({async: async () => 'new'})}} as never, 'img.png', logger);
    expect(await replacement.getBase64Image()).toEndWith('new');
});

test('a failed image read can be retried and oversized images are not retained by the LRU', async () => {
    let attempts = 0;
    const zip = {zip: {file: () => ({async: async () => { if (++attempts === 1) throw new Error('temporary'); return 'valid'; }})}};
    const getter = new ModImgGetterDefault('sample', zip as never, 'img.png', logger);
    await expect(getter.getBase64Image()).rejects.toThrow('temporary');
    expect(await getter.getBase64Image()).toEndWith('valid');
    const data = 'a'.repeat(Math.floor(StaticModImgLruCache.maxSize / 2) + 1);
    StaticModImgLruCache.set('oversized', {imageBase64: data, invalid: false});
    expect(StaticModImgLruCache.has('oversized')).toBe(false);
    expect(StaticModImgLruCache.calculatedSize).toBeLessThanOrEqual(StaticModImgLruCache.maxSize);
});

test('early logs retain only the newest 500 entries and keep Moment timestamps', () => {
    const controller = new ModLoadController({getModUtils: () => ({version: 'test'})} as never);
    for (let i = 0; i < 1200; i++) controller.logInfo(String(i));
    const logs = controller.logRecordBeforeAnyLogHookRegister;
    expect(logs).toHaveLength(500);
    expect(logs[0].message).toBe('700');
    expect(logs[499].message).toBe('1199');
    expect(logs[0].time.isValid()).toBe(true);
    expect(logs[0].time.format('HH:mm:ss')).toMatch(/^\d\d:\d\d:\d\d$/);
});

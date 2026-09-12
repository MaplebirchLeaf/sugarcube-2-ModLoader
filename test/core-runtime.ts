import {mock} from 'bun:test';
import {createRequire} from 'node:module';

// Sodium adds its named CJS exports after ready. Bun's ESM loader inspects them earlier.
const sodium = createRequire(import.meta.url)('libsodium-wrappers-sumo');
await sodium.ready;
mock.module('libsodium-wrappers-sumo', () => sodium);

export const {IndexDBLoader, ModZipReader} = await import('../src/BeforeSC2/ModZipReader');
export const {ModImgGetterDefault, StaticModImgLruCache} = await import('../src/BeforeSC2/ModLoader');
export const {ModLoadController} = await import('../src/BeforeSC2/ModLoadController');

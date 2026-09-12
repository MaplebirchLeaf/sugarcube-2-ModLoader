export function getRuntimeBudget() {
    const device = typeof navigator === 'undefined' ? undefined : navigator as Navigator & {deviceMemory?: number};
    const cores = device?.hardwareConcurrency || 2;
    const memory = device?.deviceMemory || 0;
    const low = cores <= 4 || (memory > 0 && memory <= 4);
    const high = !low && cores >= 12 && memory >= 8;
    const mib = 1024 * 1024;
    return {
        modPrefetch: low ? 1 : 2,
        prefetchBytes: (low ? 16 : high ? 64 : 32) * mib,
        chunkBytes: (low ? 2 : high ? 8 : 4) * mib,
        imageCacheBytes: (low ? 8 : high ? 32 : 16) * mib,
        fileReads: low ? 2 : high ? 6 : 3,
    };
}

import {describe, expect, test} from 'bun:test';
import {WikifyTracer} from '../src/BeforeSC2/WikifyTracer';

function createTracer() {
    const logger = {log() {}, warn() {}, error() {}};
    return new WikifyTracer({getModUtils: () => ({getLogger: () => logger})} as never);
}

describe('Widget hooks', () => {
    test('dispatches widget-only hooks without invoking wikify-only hooks', () => {
        const tracer = createTracer();
        const calls: string[] = [];
        tracer.addCallback('wikify', {beforeWikify: text => { calls.push('wikify'); return text; }});
        tracer.addCallback('widget', {beforeWidget: (text, name) => { calls.push(name); return `${text}!`; }});
        expect(tracer.beforeWidget('text', 'inventory')).toBe('text!');
        expect(calls).toEqual(['inventory']);
    });

    test('replaces callbacks and preserves registration order within each event', () => {
        const tracer = createTracer();
        tracer.addCallback('first', {beforeWidget: text => `${text} old`});
        tracer.addCallback('second', {beforeWidget: text => `${text} second`});
        tracer.addCallback('first', {beforeWidget: text => `${text} first`});
        expect(tracer.beforeWidget('text', 'inventory')).toBe('text second first');
        tracer.addCallback('first', {beforeWikify: text => `${text} wikify`});
        expect(tracer.beforeWidget('text', 'inventory')).toBe('text second');
        expect(tracer.beforeWikify('text')).toBe('text wikify');
    });
});

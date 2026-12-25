import { closeJson } from './sarvam';

describe('closeJson', () => {
    it('closes an object cut off after complete fields', () => {
        expect(closeJson('{\n  "decision": "answer",\n  "question": "What?"\n\n   ')).toEqual({ decision: 'answer', question: 'What?' });
    });
    it('closes open strings, arrays and objects', () => {
        expect(closeJson('{"a":[{"b":"x')).toEqual({ a: [{ b: 'x' }] });
    });
    it('drops a trailing comma', () => {
        expect(closeJson('{"a":1,')).toEqual({ a: 1 });
    });
    it('keeps escaped quotes inside strings', () => {
        expect(closeJson('{"a":"say \\"hi\\""')).toEqual({ a: 'say "hi"' });
    });
    it('returns null for text that is not a JSON object', () => {
        expect(closeJson('no json here')).toBeNull();
        expect(closeJson('{"a": tru')).toBeNull();
    });
});

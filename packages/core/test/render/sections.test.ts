import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DamagedSectionError, parseSections, readSection, writeSection } from '../../src/index.js';

const order = ['precheck:api', 'precheck:web', 'precheck:worker'];
const begin = (id: string) => `<!-- mishka:begin ${id} -->`;
const end = (id: string) => `<!-- mishka:end ${id} -->`;
const section = (id: string, ...lines: string[]) => [begin(id), ...lines, end(id)].join('\n');

const api = section('precheck:api', '- [ ] api');
const web = section('precheck:web', '- [x] web');
const worker = section('precheck:worker', '- [ ] worker');
const body = `# Release\n\n${api}\n\nA note from Ada.  \n\n${web}\n\nTrailing text\n`;

function damage(act: () => unknown): DamagedSectionError {
  try {
    act();
  } catch (error) {
    if (error instanceof DamagedSectionError) return error;
    throw error;
  }
  throw new Error('Expected a damaged section');
}

describe('section markers', () => {
  it('Replace one section', () => {
    const result = writeSection(body, 'precheck:api', '- [x] api\n- [ ] env', { order });

    expect(result).toBe(body.replace('- [ ] api\n', '- [x] api\n- [ ] env\n'));
    expect(readSection(result, 'precheck:api')).toBe('- [x] api\n- [ ] env\n');
    expect(readSection(result, 'precheck:web')).toBe('- [x] web\n');
    // Writing the same content again changes nothing.
    expect(writeSection(result, 'precheck:api', '- [x] api\n- [ ] env\n', { order })).toBe(result);
  });

  it('Section missing', () => {
    const result = writeSection(body, 'precheck:worker', '- [ ] worker', { order });

    expect(result).toBe(body.replace(web, `${web}\n${worker}`));
  });

  it('Damaged markers', () => {
    const damaged = `${begin('precheck:api')}\n- [ ] api\n\nA note\n`;

    for (const id of ['precheck:api', 'precheck:web']) {
      const error = damage(() => writeSection(damaged, id, 'new', { order }));
      expect(error.id).toBe('precheck:api');
      expect(error.message).toMatch(/damaged section "precheck:api"/i);
    }
  });

  it('Windows line endings', () => {
    const crlf = body.replaceAll('\n', '\r\n');

    const result = writeSection(crlf, 'precheck:api', '- [x] api\n- [ ] env', { order });

    expect(result).toBe(crlf.replace('- [ ] api\r\n', '- [x] api\r\n- [ ] env\r\n'));
    expect(writeSection(crlf, 'precheck:worker', '- [ ] worker', { order })).toBe(
      crlf.replace(web.replaceAll('\n', '\r\n'), `${web}\n${worker}`.replaceAll('\n', '\r\n')),
    );
  });

  it('Property test', () => {
    const humanLine = fc.oneof(
      // One line that fast-check cannot turn into a marker line.
      fc.string({ unit: 'grapheme' }).map((text) => text.replace(/[\r\n]/g, ' ')),
      fc.constantFrom(
        '',
        '- [x] done',
        '```',
        `see ${begin('precheck:api')} above`,
        '<!-- mishka:item precheck:api:env -->',
      ),
    );
    const human = fc.array(humanLine, { maxLength: 4 });
    const content = fc.array(humanLine, { maxLength: 4 });
    const part = fc.string({
      unit: fc.constantFrom(...'abcXYZ019._-'),
      minLength: 1,
      maxLength: 6,
    });
    const id = fc.array(part, { minLength: 1, maxLength: 3 }).map((parts) => parts.join(':'));
    const sections = fc.uniqueArray(
      fc.record({
        id,
        before: human,
        content,
        replacement: fc.option(content),
        replacementEol: fc.constantFrom('\n', '\r\n'),
      }),
      { selector: (item) => item.id, minLength: 1, maxLength: 5 },
    );

    fc.assert(
      fc.property(
        sections,
        human,
        fc.constantFrom('\n', '\r\n'),
        fc.boolean(),
        (items, after, eol, finalNewline) => {
          const build = (contentOf: (item: (typeof items)[number]) => string[]) => {
            const lines = items.flatMap((item) => [
              ...item.before,
              begin(item.id),
              ...contentOf(item),
              end(item.id),
            ]);
            return [...lines, ...after].join(eol) + (finalNewline ? eol : '');
          };

          let result = build((item) => item.content);
          for (const item of items) {
            if (item.replacement === null) continue;
            const text = item.replacement.map((line) => line + item.replacementEol).join('');
            result = writeSection(result, item.id, text, { order: items.map((i) => i.id) });
          }

          expect(result).toBe(build((item) => item.replacement ?? item.content));
        },
      ),
      { numRuns: 1000 },
    );
  });

  it.each([
    ['no spaces', '<!--mishka:begin precheck:api-->', 'precheck:api'],
    ['extra spaces inside', '<!--  mishka:begin  precheck:api  -->', 'precheck:api'],
    ['a space after the colon', '<!-- mishka: end precheck:api -->', 'precheck:api'],
    ['capitals', '<!-- Mishka:Begin precheck:api -->', 'precheck:api'],
    ['a tab before it', '\t<!-- mishka:begin precheck:api -->', 'precheck:api'],
    ['text after it', `${begin('precheck:api')} done`, 'precheck:api'],
    ['a bad ID', '<!-- mishka:begin two words -->', 'two words'],
    ['no ID', '<!-- mishka:end -->', ''],
    ['no closing', '<!-- mishka:begin precheck:api', 'precheck:api'],
  ])('Malformed marker line: %s', (_name, line, id) => {
    const damaged = `Note\n${line}\n`;

    expect(damage(() => parseSections(damaged)).id).toBe(id);
    expect(damage(() => writeSection(damaged, 'precheck:api', 'x', { order })).id).toBe(id);
  });

  it('parses sections with their content and offsets', () => {
    const sections = parseSections(body);

    expect(sections.map((s) => s.id)).toEqual(['precheck:api', 'precheck:web']);
    for (const s of sections) {
      expect(body.slice(s.start, s.end)).toBe(s.id === 'precheck:api' ? api : web);
      expect(body.slice(s.contentStart, s.contentEnd)).toBe(s.content);
    }
    expect(readSection(body, 'precheck:worker')).toBeNull();
  });

  it('allows spaces around a marker line and ignores markers inside a line', () => {
    const spaced = `  ${begin('a')}  \nx\n ${end('a')} \nsee ${begin('b')}\n`;

    expect(parseSections(spaced).map((s) => s.id)).toEqual(['a']);
  });

  it.each([
    ['an end with no begin', [end('a')], 'a'],
    ['a duplicate ID', [section('a'), section('b'), section('a')], 'a'],
    ['nested sections', [begin('a'), section('b'), end('a')], 'a'],
    ['overlapping sections', [begin('a'), begin('b'), end('a'), end('b')], 'a'],
    ['mismatched markers', [begin('a'), end('b')], 'a'],
    ['damage after a good section', [section('a'), begin('b')], 'b'],
  ])('refuses %s', (_name, lines, id) => {
    const damaged = lines.join('\n');

    expect(damage(() => parseSections(damaged)).id).toBe(id);
    expect(damage(() => writeSection(damaged, 'c', 'new', { order })).id).toBe(id);
  });

  it('inserts before the closest later section when none comes earlier', () => {
    const text = `Intro\n\n${web}\n\n${worker}\n`;

    const result = writeSection(text, 'precheck:api', '- [ ] api', { order });

    expect(result).toBe(`Intro\n\n${api}\n${web}\n\n${worker}\n`);
  });

  it.each([
    ['an empty body', '', ''],
    ['no final newline', 'Note', 'Note\n\n'],
    ['a final newline', 'Note\n', 'Note\n\n'],
    ['a final blank line', 'Note\n\n', 'Note\n\n'],
    ['extra blank lines', 'Note\n\n\n', 'Note\n\n\n'],
    ['CRLF', 'Note\r\n', 'Note\r\n\r\n'],
  ])('appends after one blank line to %s', (_name, text, prefix) => {
    const eol = text.includes('\r') ? '\r\n' : '\n';

    const result = writeSection(text, 'precheck:api', '- [ ] api', { order });

    expect(result).toBe(prefix + api.replaceAll('\n', eol));
  });

  it('Section not in the order', () => {
    const result = writeSection(api, 'deploy:uat', '', { order });

    expect(result).toBe(`${api}\n\n${section('deploy:uat')}`);
  });

  it.each(['', 'two words', 'a::b', 'a:', 'a\n', 'a -->'])('rejects the section ID %j', (id) => {
    expect(() => writeSection(begin('a'), id, 'x', { order })).toThrow(`Invalid section ID`);
  });

  it('Content holds a marker line', () => {
    for (const content of [end('precheck:api'), `x\r${begin('b')}`, '<!--mishka:end b-->']) {
      expect(() => writeSection(body, 'precheck:api', content, { order })).toThrow(
        'must not contain a section marker line',
      );
    }
  });
});

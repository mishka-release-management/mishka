/** Running the CLI and reading what it printed. */
import { expect } from 'vitest';
import { json, output } from './helpers.js';
import { step } from './registry.js';

step('When', 'I run {string}', async (world, line: string) => {
  await world.act();
  await world.run(line);
});

step('When', 'I run {string} in that folder', async (world, line: string) => {
  await world.act();
  const folder = world.data.folder as string | undefined;
  if (!folder) throw new Error('No folder was set up for this scenario');
  await world.run(line, { cwd: folder });
});

step('Given', 'I have run {string}', async (world, line: string) => {
  const result = await world.run(line);
  expect(result.code, `${result.command} failed:\n${output(world)}`).toBe(0);
});

step('Then', 'it exits with code {int}', (world, code: number) => {
  expect(world.cli?.code, `${world.cli?.command}:\n${output(world)}`).toBe(code);
});

step('Then', 'it fails', (world) => {
  expect(world.cli?.code, `${world.cli?.command} should have failed:\n${output(world)}`).not.toBe(
    0,
  );
});

step('Then', 'it exits with a non-zero code', (world) => {
  expect(world.cli?.code, output(world)).not.toBe(0);
});

step('Then', 'the output mentions {string}', (world, text: string) => {
  expect(output(world)).toContain(text);
});

step('Then', 'its output names {word}', (world, text: string) => {
  expect(output(world)).toContain(text);
});

step('Then', 'it prints JSON', (world) => {
  json(world);
});

step('Then', 'it prints the planned operations as JSON', (world) => {
  const plan = json(world);
  expect(plan).toBeTruthy();
  expect(typeof plan).toBe('object');
});

step('Then', 'the output links the release issue', (world) => {
  const { scope } = world.suite;
  const number = world.suite.issue;
  expect(output(world)).toContain(`https://github.com/${scope.metaRepo}/issues/${number}`);
});

step('Then', 'the output warns about the {word} comment', (world, which: string) => {
  const url = world.suite.notes[`${which}Comment`] as string | undefined;
  if (!url) throw new Error(`No ${which} comment was recorded in this suite`);
  expect(output(world)).toContain(url);
});

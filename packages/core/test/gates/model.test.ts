import { describe, expect, it } from 'vitest';

import { gateId, gatesFor } from '../../src/index.js';

const signoff = { type: 'signoff' as const, approvers: ['@blaise'] };
const command = (label: string) => ({ type: 'command' as const, run: './check.sh', label });
const environment = (gates: Parameters<typeof gateId>[0][]) => ({
  environments: [{ name: 'uat', gates }],
});

describe('gate model', () => {
  it('defaults a gate ID from its type or label', () => {
    expect(gateId(signoff)).toBe('signoff');
    expect(gateId(command('Change request approved'))).toBe('change-request-approved');
    expect(gateId(command('  Révision (CHG) #2! '))).toBe('revision-chg-2');
    expect(gateId({ ...command('Anything'), id: 'cr-approved' })).toBe('cr-approved');
    expect(() => gateId(command('!!!'))).toThrow('Gate "!!!" needs an id');
  });

  it('gives each gate of an environment its ID', () => {
    const config = environment([signoff, command('CR approved')]);
    expect(gatesFor(config, 'uat').map(({ id }) => id)).toEqual(['signoff', 'cr-approved']);
    expect(gatesFor({ environments: [{ name: 'dev' }] }, 'dev')).toEqual([]);
    expect(() => gatesFor(config, 'prod')).toThrow('Unknown environment "prod"');
  });

  it('names both gates that share an ID', () => {
    const config = environment([signoff, { ...command('CR approved'), id: 'signoff' }]);
    expect(() => gatesFor(config, 'uat')).toThrow(
      'Two gates in uat have the ID "signoff": the sign-off by @blaise and the command "CR approved"',
    );
  });
});

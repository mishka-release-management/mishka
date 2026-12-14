import type { CommitBlueprint, SeedBlueprint } from '../types.js';
import { ciWorkflow, DEPLOY_WORKFLOW } from './workflows.js';

const MISHKA = `version: 1
hooks:
  migrations:
    - db/migrations/**
`;

const ORDERS = `export function orderTotal(items) {
  return items.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
}
`;

const ORDERS_ROUNDED = `export function orderTotal(items) {
  const cents = items.reduce((sum, { price, quantity }) => sum + Math.round(price * 100) * quantity, 0);
  return cents / 100;
}
`;

const ORDERS_TEST = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderTotal } from '../src/orders.js';

test('an order is worth the sum of its lines', () => {
  assert.equal(orderTotal([{ price: 2, quantity: 3 }, { price: 1, quantity: 1 }]), 7);
});
`;

const ORDERS_ROUNDED_TEST = `${ORDERS_TEST}
test('totals are rounded to cents', () => {
  assert.equal(orderTotal([{ price: 0.1, quantity: 3 }]), 0.3);
});
`;

export const API_COMMITS: CommitBlueprint[] = [
  {
    message: 'Start the orders service\n',
    date: '2026-01-05T09:00:00Z',
    files: {
      'package.json': `{
  "name": "demo-api",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test"
  }
}
`,
      'README.md':
        '# demo-api\n\nThe orders service of the Mishka sandbox. Node, tested with `node --test`.\n',
      '.gitignore': 'node_modules\n',
      '.mishka.yml': MISHKA,
      'src/orders.js': ORDERS,
      'test/orders.test.js': ORDERS_TEST,
      'db/migrations/0001_create_orders.sql':
        'CREATE TABLE orders (\n  id SERIAL PRIMARY KEY,\n  customer_id INTEGER NOT NULL,\n  total NUMERIC(10, 2) NOT NULL\n);\n',
      '.github/workflows/ci.yml': ciWorkflow('      - run: node --test\n'),
      '.github/workflows/deploy.yml': DEPLOY_WORKFLOW,
    },
  },
  {
    message: 'Keep the email of the customer on an order\n',
    date: '2026-01-12T10:30:00Z',
    files: {
      'db/migrations/0002_add_customer_email.sql':
        'ALTER TABLE orders ADD COLUMN customer_email TEXT;\n',
    },
  },
  {
    message: 'Round order totals to cents\n',
    date: '2026-01-19T14:15:00Z',
    files: { 'src/orders.js': ORDERS_ROUNDED, 'test/orders.test.js': ORDERS_ROUNDED_TEST },
  },
  {
    message: 'Add a health check\n',
    date: '2026-01-26T11:00:00Z',
    files: {
      'src/health.js': "export const health = () => ({ status: 'ok' });\n",
      'test/health.test.js': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { health } from '../src/health.js';

test('the service reports it is healthy', () => {
  assert.deepEqual(health(), { status: 'ok' });
});
`,
    },
  },
  {
    message: 'Document the orders module\n',
    date: '2026-02-02T16:45:00Z',
    files: {
      'README.md':
        '# demo-api\n\nThe orders service of the Mishka sandbox. Node, tested with `node --test`.\n\n`orderTotal(items)` adds up the lines of an order, in cents, and returns dollars.\n',
    },
  },
];

export const API_BRANCHES = { main: 2, develop: 5 };

export const API_SEEDS: SeedBlueprint[] = [
  {
    branch: 'sandbox/orders-index',
    base: 'develop',
    title: 'Index orders by customer',
    body: 'Adds the migration that indexes orders by customer. Mishka lists it as a migration in the release.',
    message: 'Index orders by customer\n',
    date: '2026-02-09T09:30:00Z',
    files: {
      'db/migrations/0003_orders_index.sql':
        'CREATE INDEX orders_customer_id_idx ON orders (customer_id);\n',
    },
    needs: { path: 'db/migrations/0003_orders_index.sql' },
  },
];

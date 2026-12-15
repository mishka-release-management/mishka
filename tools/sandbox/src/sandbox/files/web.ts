import type { CommitBlueprint, SeedBlueprint } from '../types.js';
import { ciWorkflow, DEPLOY_WORKFLOW } from './workflows.js';

const MISHKA = `version: 1
hooks:
  env_schema: .env.example
`;

const ENV_EXAMPLE = `API_URL=http://localhost:8080
FEATURE_BANNER=on
`;

export const ENV_EXAMPLE_WITH_FLAG = `${ENV_EXAMPLE}FEATURE_CHECKOUT_V2=
`;

export const WEB_COMMITS: CommitBlueprint[] = [
  {
    message: 'Start the storefront\n',
    date: '2026-01-07T08:00:00Z',
    files: {
      'README.md':
        '# demo-web\n\nThe storefront of the Mishka sandbox: a static site with a shell check. Run `sh check.sh`.\n',
      '.mishka.yml': MISHKA,
      '.env.example': ENV_EXAMPLE,
      'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Mishka sandbox shop</title>
    <link rel="stylesheet" href="styles.css">
  </head>
  <body>
    <h1>Mishka sandbox shop</h1>
    <script src="app.js"></script>
  </body>
</html>
`,
      'styles.css': 'body {\n  font-family: sans-serif;\n  margin: 2rem;\n}\n',
      'app.js': "document.title = 'Mishka sandbox shop';\n",
      'check.sh': `#!/bin/sh
set -eu
test -f index.html
grep -q '<title>' index.html
grep -q 'API_URL' .env.example
echo "Site check passed"
`,
      '.github/workflows/ci.yml': ciWorkflow('      - run: sh check.sh\n'),
      '.github/workflows/deploy.yml': DEPLOY_WORKFLOW,
    },
  },
  {
    message: 'List the products\n',
    date: '2026-01-08T13:20:00Z',
    files: {
      'app.js': `const products = ['Honey', 'Salmon', 'Blueberries'];
const list = document.createElement('ul');
for (const name of products) {
  const item = document.createElement('li');
  item.textContent = name;
  list.append(item);
}
document.body.append(list);
`,
    },
  },
  {
    message: 'Space out the product list\n',
    date: '2026-01-09T15:05:00Z',
    files: {
      'styles.css':
        'body {\n  font-family: sans-serif;\n  margin: 2rem;\n}\n\nli {\n  margin: 0.5rem 0;\n}\n',
    },
  },
];

export const WEB_BRANCHES = { main: 1, develop: 3 };

export const WEB_SEEDS: SeedBlueprint[] = [
  {
    branch: 'sandbox/feature-flag-key',
    base: 'develop',
    title: 'Add the checkout v2 flag',
    body: 'Adds FEATURE_CHECKOUT_V2 to .env.example. Mishka lists it as a new environment key in the release.',
    message: 'Add the checkout v2 flag\n',
    date: '2026-01-12T09:10:00Z',
    files: { '.env.example': ENV_EXAMPLE_WITH_FLAG },
    needs: { path: '.env.example', contains: 'FEATURE_CHECKOUT_V2=' },
  },
];

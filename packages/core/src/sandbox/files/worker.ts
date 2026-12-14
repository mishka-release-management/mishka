import type { CommitBlueprint, SeedBlueprint } from '../types.js';
import { ciWorkflow, DEPLOY_WORKFLOW } from './workflows.js';

const MISHKA = 'version: 1\n';

const retry = (seconds: number) => `RETRY_TIMEOUT_SECONDS = ${seconds}


def should_retry(attempt: int) -> bool:
    return attempt < 3
`;

export const WORKER_COMMITS: CommitBlueprint[] = [
  {
    message: 'Start the worker\n',
    date: '2025-11-03T07:30:00Z',
    files: {
      'README.md':
        '# demo-worker\n\nThe background worker of the Mishka sandbox. Python, tested with `python -m unittest`.\n',
      '.gitignore': '__pycache__\n',
      '.mishka.yml': MISHKA,
      'worker/__init__.py': '"""The background worker."""\n',
      'worker/retry.py': retry(5),
      'tests/__init__.py': '"""Tests of the worker."""\n',
      'tests/test_retry.py': `import unittest

from worker.retry import RETRY_TIMEOUT_SECONDS, should_retry


class RetryTest(unittest.TestCase):
    def test_gives_up_after_three_attempts(self):
        self.assertTrue(should_retry(2))
        self.assertFalse(should_retry(3))

    def test_waits_a_while_before_retrying(self):
        self.assertGreater(RETRY_TIMEOUT_SECONDS, 0)


if __name__ == "__main__":
    unittest.main()
`,
      '.github/workflows/ci.yml': ciWorkflow(
        '      - run: python3 -m unittest discover -s tests -t .\n',
      ),
      '.github/workflows/deploy.yml': DEPLOY_WORKFLOW,
    },
  },
  {
    message: 'Add a job queue\n',
    date: '2025-11-24T12:00:00Z',
    files: {
      'worker/jobs.py': `from collections import deque


class JobQueue:
    def __init__(self):
        self._jobs = deque()

    def push(self, job):
        self._jobs.append(job)

    def pop(self):
        return self._jobs.popleft() if self._jobs else None
`,
    },
  },
  {
    message: 'Test the job queue\n',
    date: '2025-12-15T09:45:00Z',
    files: {
      'tests/test_jobs.py': `import unittest

from worker.jobs import JobQueue


class JobQueueTest(unittest.TestCase):
    def test_jobs_come_out_in_order(self):
        queue = JobQueue()
        queue.push("first")
        queue.push("second")
        self.assertEqual(queue.pop(), "first")
        self.assertEqual(queue.pop(), "second")
        self.assertIsNone(queue.pop())


if __name__ == "__main__":
    unittest.main()
`,
    },
  },
  {
    message: 'Count the jobs in the queue\n',
    date: '2026-01-05T10:10:00Z',
    files: {
      'worker/jobs.py': `from collections import deque


class JobQueue:
    def __init__(self):
        self._jobs = deque()

    def __len__(self):
        return len(self._jobs)

    def push(self, job):
        self._jobs.append(job)

    def pop(self):
        return self._jobs.popleft() if self._jobs else None
`,
    },
  },
  {
    message: 'Describe the job queue in the README\n',
    date: '2026-01-19T17:30:00Z',
    files: {
      'README.md':
        '# demo-worker\n\nThe background worker of the Mishka sandbox. Python, tested with `python -m unittest`.\n\n`JobQueue` hands out jobs in the order they arrived.\n',
    },
  },
  {
    message: 'Ignore editor files\n',
    date: '2026-02-03T08:20:00Z',
    files: { '.gitignore': '__pycache__\n.vscode\n' },
  },
];

export const WORKER_BRANCHES = { main: 2, develop: 6 };

export const WORKER_SEEDS: SeedBlueprint[] = [
  {
    branch: 'sandbox/hotfix-retry-timeout',
    base: 'main',
    title: 'Hotfix: wait longer before a retry',
    body: 'A fix that went straight to main and is not on develop. Mishka flags it as a backmerge.',
    message: 'Wait 30 seconds before a retry\n',
    date: '2026-02-10T18:00:00Z',
    files: { 'worker/retry.py': retry(30) },
    needs: { path: 'worker/retry.py', contains: 'RETRY_TIMEOUT_SECONDS = 30' },
  },
];

#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('resolver', Path(__file__).with_name('resolve-release-ci.py'))
resolver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resolver)
REPO = 'HallelujahHomeChurch/account-fe'
COMMIT, HEAD, PARENT, TESTED, TREE = (letter * 40 for letter in 'abcde')


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self.pr = {'number': 235, 'merged_at': 'now', 'merge_commit_sha': COMMIT,
                   'head': {'sha': HEAD, 'repo': {'full_name': REPO}},
                   'base': {'ref': 'main', 'repo': {'full_name': REPO}}}
        self.run = {'id': 101, 'run_attempt': 2, 'path': '.github/workflows/ci.yml', 'status': 'completed',
                    'conclusion': 'success', 'head_sha': HEAD, 'head_repository': {'full_name': REPO}, 'event': 'pull_request'}
        self.jobs = [{'name': name, 'conclusion': 'success'} for name in ('agent_docs', 'verify')]
        self.artifacts = [{'name': f'account-site-{TESTED}-{attempt}', 'expired': False, 'id': 200 + attempt} for attempt in (1, 2)]
        self.snapshot = {'tree': {'sha': TREE}, 'parents': [{'sha': PARENT}, {'sha': HEAD}]}

    def api(self, repo, path):
        self.assertEqual(repo, REPO)
        if path.startswith('commits/'):
            return [self.pr]
        if path.startswith('actions/workflows/'):
            return {'total_count': 1, 'workflow_runs': [self.run]}
        if path.endswith('/attempts/2/jobs?per_page=100'):
            return {'total_count': len(self.jobs), 'jobs': self.jobs}
        if path.endswith('/artifacts?per_page=100'):
            return {'total_count': len(self.artifacts), 'artifacts': self.artifacts}
        if path == f'git/commits/{TESTED}':
            return self.snapshot
        self.fail(f'unexpected API path: {path}')

    def resolve(self):
        with patch.object(resolver, 'api', side_effect=self.api):
            return resolver.resolve(REPO, COMMIT, TREE, PARENT)

    def test_exact_merged_pr_attempt(self):
        self.assertEqual(self.resolve(), {'run_id': 101, 'run_attempt': 2, 'tested_commit': TESTED,
                                         'tested_ref': 'refs/pull/235/merge', 'artifact_id': 202})

    def test_stale_tree_or_parent(self):
        self.snapshot['tree']['sha'] = HEAD
        self.assertIsNone(self.resolve())
        self.snapshot['tree']['sha'] = TREE
        self.snapshot['parents'][0]['sha'] = HEAD
        self.assertIsNone(self.resolve())

    def test_required_jobs_and_artifact_lifetime(self):
        self.jobs[1]['conclusion'] = 'skipped'
        self.assertIsNone(self.resolve())
        self.jobs[1]['conclusion'] = 'success'
        self.artifacts[1]['expired'] = True
        self.assertIsNone(self.resolve())
        self.artifacts[1]['expired'] = False
        self.artifacts.append(dict(self.artifacts[1]))
        self.assertIsNone(self.resolve())

    def test_unmerged_fork_or_failed_run(self):
        self.pr['merged_at'] = None
        self.assertIsNone(self.resolve())
        self.pr['merged_at'] = 'now'
        self.run['head_repository']['full_name'] = 'fork/account-fe'
        self.assertIsNone(self.resolve())
        self.run['head_repository']['full_name'] = REPO
        self.run['conclusion'] = 'failure'
        self.assertIsNone(self.resolve())


if __name__ == '__main__':
    unittest.main()

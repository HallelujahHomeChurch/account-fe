#!/usr/bin/env python3
"""Admit same-repository CI for the exact merged Account tree and base."""
import json
import os
import re
import subprocess
import sys

def api(repo, path):
    return json.loads(subprocess.check_output(['gh', 'api', f'repos/{repo}/{path}']))


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def resolve(repo, commit, tree, parent):
    pulls = api(repo, f'commits/{commit}/pulls?per_page=100')
    merged = {pr['head']['sha']: pr['number'] for pr in pulls
              if pr.get('merged_at') and pr.get('merge_commit_sha') == commit
              and pr['base']['ref'] == 'main' and pr['base']['repo']['full_name'] == repo
              and (pr['head'].get('repo') or {}).get('full_name') == repo}
    for head, pr_number in merged.items():
        response = api(repo, f'actions/workflows/ci.yml/runs?head_sha={head}&status=success&per_page=100')
        if response['total_count'] > len(response['workflow_runs']):
            raise ValueError('CI run history incomplete')
        for run in response['workflow_runs']:
            if (run.get('path'), run.get('event'), run.get('status'), run.get('conclusion'), run.get('head_sha'),
                (run.get('head_repository') or {}).get('full_name')) != ('.github/workflows/ci.yml', 'pull_request', 'completed', 'success', head, repo):
                continue
            run_id, attempt = int(run['id']), int(run['run_attempt'])
            jobs = api(repo, f'actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100')
            if jobs['total_count'] > len(jobs['jobs']):
                continue
            if any([job['conclusion'] for job in jobs['jobs'] if job['name'] == name] != ['success'] for name in ('agent_docs', 'verify')):
                continue
            response = api(repo, f'actions/runs/{run_id}/artifacts?per_page=100')
            if response['total_count'] > len(response['artifacts']):
                continue
            candidates = [artifact for artifact in response['artifacts'] if not artifact['expired']
                          and re.fullmatch(r'account-site-[0-9a-f]{40}-' + str(attempt), artifact['name'])]
            if len(candidates) != 1:
                continue
            artifact = candidates[0]
            tested = artifact['name'].split('-')[2]
            snapshot = api(repo, f'git/commits/{tested}')
            if snapshot['tree']['sha'] != tree or [p['sha'] for p in snapshot['parents']] != [parent, head]:
                continue
            return {'run_id': run_id, 'run_attempt': attempt, 'tested_commit': tested,
                    'tested_ref': f'refs/pull/{int(pr_number)}/merge', 'artifact_id': int(artifact['id'])}
    return None


def main():
    repo, commit = os.environ['GITHUB_REPOSITORY'], os.environ['GITHUB_SHA']
    if os.environ['GITHUB_REF'] != 'refs/heads/main' or git('rev-parse', 'HEAD') != commit:
        raise ValueError('Release must use the checked-out main commit')
    if api(repo, 'commits/main')['sha'] != commit:
        raise ValueError('Stale release commit')
    candidate = resolve(repo, commit, git('rev-parse', 'HEAD^{tree}'), git('rev-parse', 'HEAD^'))
    if not candidate:
        print('No eligible PR artifact; full main verification required')
        return
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        for key, value in candidate.items():
            print(f'{key}={value}', file=output)
    print(f"CI run {candidate['run_id']} verified merged commit {commit} via {candidate['tested_commit']}")


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        sys.exit(f'Release admission failed: {error}')

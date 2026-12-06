import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function gh(...args) {
  return execFileSync('gh', ['api', '--hostname', 'github.com', ...args], {
    encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

const api = (path) => JSON.parse(gh(path));
function pages(path) {
  const output = gh('--paginate', '--jq', '.[] | @json', path);
  return output ? output.split('\n').map((line) => JSON.parse(line)) : [];
}

export function ticket(ref) {
  if (ref.startsWith('file:')) {
    const fixture = JSON.parse(readFileSync(ref.slice(5), 'utf8'));
    if (!Number.isSafeInteger(fixture.number) || fixture.number < 1 ||
        typeof fixture.title !== 'string' || typeof fixture.body !== 'string') {
      throw new Error('Invalid local ticket fixture');
    }
    return { ...fixture, ref, blockers: fixture.blockers ?? [], state: fixture.state ?? 'open' };
  }

  const match = /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:#|\/issues\/)([1-9]\d*)$/.exec(ref);
  if (!match) throw new Error('Use owner/repo#number or a GitHub issue URL');
  const [, repo, number] = match;
  const path = `repos/${repo}/issues/${number}`;
  const issue = api(path);
  if (issue.pull_request) throw new Error('The reference identifies a pull request');
  const comments = pages(`${path}/comments`).map(({ user, body }) => ({ author: user?.login, body }));
  const blockers = pages(`${path}/dependencies/blocked_by`);
  const declared = (issue.body ?? '').split(/^#{1,6}\s+Blocked by\s*$/im)[1]?.split(/^#{1,6}\s/m)[0];
  if (declared && !/^\s*none\b/i.test(declared)) {
    const links = [...declared.matchAll(/(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)([1-9]\d*)/g)];
    for (const [, urlRepo, shortRepo, blocker] of links) {
      blockers.push(api(`repos/${urlRepo ?? shortRepo ?? repo}/issues/${blocker}`));
    }
    if (!links.length) blockers.push({ state: 'unknown', html_url: declared.trim() });
  }
  return { ref: issue.html_url, number: issue.number, title: issue.title,
    body: issue.body, state: issue.state, labels: issue.labels.map(({ name }) => name), comments,
    blockers: blockers.map(({ number, state, state_reason, html_url }) => ({ number, state, reason: state_reason, url: html_url })) };
}

export function approvedIssues(repo, label) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Use owner/repo for the queue source');
  return pages(`repos/${repo}/issues?state=open&per_page=100&labels=${encodeURIComponent(label)}`)
    .filter((issue) => !issue.pull_request)
    .map(({ number, labels }) => ({ number, labels: labels.map(({ name }) => name), ref: `${repo}#${number}` }));
}

export function unresolved(issue) {
  return issue.blockers.filter(({ state, reason }) => state !== 'closed' ||
    (reason && reason !== 'completed'));
}

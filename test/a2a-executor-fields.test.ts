import * as path from 'node:path';
import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { defaultConfig, serializeConfig } from '../dist/core/config.js';
import { humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

function list(entry: Record<string, unknown>) {
  const root = tempDir('sdlc-a2a-fields-');
  initGitRepo(root);
  write(path.join(root, 'openspec/config.yaml'), 'schema: spec-driven\n');
  write(path.join(root, 'openspec/sdlc.yaml'), stringify(serializeConfig(defaultConfig())));
  write(path.join(root, 'openspec/executors.yaml'), stringify({ executors: { reckon: entry } }));
  return runCli(['task', 'executors', '--json'], root, humanEnv(tempDir('sdlc-a2a-fields-home-')));
}

const base = {
  type: 'a2a', card: 'http://127.0.0.1:7710/.well-known/agent-card.json',
  token_env: 'RECKON_A2A_TOKEN', workspace: '../shop-a2a', max_risk: 'medium',
};

describe('A2A executor skill fields', () => {
  it('lists skill and review_skill under their public names', () => {
    const result = list({ ...base, skill: 'rescue', review_skill: 'review' });
    expect(result.code, result.stderr).toBe(0);
    expect(result.json().executors[0]).toMatchObject({ skill: 'rescue', reviewSkill: 'review' });
  });

  it.each([
    ['skill', ''],
    ['skill', 'bad skill'],
    ['review_skill', 5],
  ])('refuses invalid %s value %s by field name', (field, value) => {
    const result = list({ ...base, [field]: value });
    expect(result.code).not.toBe(0);
    expect(result.json().status[0].code).toBe('executors_invalid');
    expect(result.json().status[0].message).toContain(`reckon.${field}`);
  });

  it('keeps skill unknown on a board executor', () => {
    const result = list({ type: 'board', max_risk: 'medium', skill: 'x' });
    expect(result.code).not.toBe(0);
    expect(result.json().status[0].code).toBe('executors_invalid');
    expect(result.json().status[0].message).toContain('unknown field skill');
  });
});

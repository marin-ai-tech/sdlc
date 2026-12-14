import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { assertDecisionRole } from '../core/decision-role.js';
import { SdlcError } from '../core/errors.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { t } from '../core/i18n.js';
import { DRAFTS_DIR } from '../team/record.js';
import { checkTeamSkills, type DraftCheck, type SkillCheck, type TeamCheck } from '../team/skill-check.js';
import { acceptSkill, installRoleSkills, type SkillsOutcome } from '../team/skills.js';
import type { PackReport } from '../team/packs.js';
import { acceptPack, type PackAcceptResult } from '../team/pack-accept.js';
import type { PackContentsReport } from '../team/pack-effect.js';
import { listPacks, type PackListItem } from '../team/pack-list.js';
import { acceptRole, listTeam, syncTeam, type SyncResult, type TeamListRole } from '../team/team.js';
import { STAGE_IDS, type StageConfigId } from '../core/stage-config.js';
import { assertRegistryTools } from '../team/registry-client.js';
import { stageSkillTexts } from '../team/stage-skill-text.js';
import { checkRules, syncRules, type RulesCheck, type RulesSync } from '../team/rules.js';
import { assertHuman } from './gates.js';

/** `sdlc team sync | accept | list | check` (B69, B71, B72, B74): the agent team of the project. */
interface Options { json?: boolean }

function printPack(pack: PackReport): void {
  const source = pack.source;
  const at = source?.commit ? `${source.ref ?? ''} ${source.commit.slice(0, 12)}` : source?.version ?? '';
  const counts = { roles: pack.roles.length, skills: pack.skills.length };
  if (pack.error) line(t('team.sync.packError', { name: pack.name, error: pack.error }));
  else line(t('team.sync.pack', { name: pack.name, at: at.trim(), ...counts }));
  const spec = source?.npm ?? pack.name;
  if (pack.warning) line(`${t('label.warning')}: ${t('team.sync.packFloating', { name: pack.name, spec })}`);
  if (pack.contents) printPackContents(pack.name, pack.contents);
}

/** B18: what the pack brings besides roles and skills, why it is refused, or whether a person accepted it. */
function printPackContents(name: string, contents: PackContentsReport): void {
  const { lenses, workflows, checks } = contents;
  const counts = { lenses: lenses.length, workflows: workflows.length, checks: checks.length };
  for (const problem of contents.problems) {
    line(t('team.sync.packProblem', { name, code: problem.code, item: problem.item, detail: problem.detail }));
  }
  if (contents.problems.length > 0) return;
  line(t(contents.accepted ? 'team.sync.packAccepted' : 'team.sync.packWaiting', { name, ...counts }));
}

function printSync(result: SyncResult): void {
  const registry = result.registry;
  if (registry?.reachable) line(t('team.sync.registry', { server: registry.server, count: registry.roles.length }));
  if (registry?.reachable && registry.a2aAgents.length > 0) {
    const agents = registry.a2aAgents.map((a) => `${a.id}@${a.version}${a.allowed ? '' : ' (not allowed)'}`);
    line(t('team.sync.a2aAgents', { agents: agents.join(', ') }));
  }
  if (registry && !registry.reachable) {
    line(t('team.sync.unreachable', { server: registry.server, error: registry.error ?? '' }));
  }
  for (const pack of result.packs ?? []) printPack(pack);
  for (const item of result.refused) line(t('team.sync.refused', { id: item.id, reason: item.reason }));
  for (const item of result.warnings ?? []) {
    line(`${t('label.warning')}: ${t('team.sync.invalidMarker', { id: item.id, reason: item.reason })}`);
  }
  for (const file of result.created) line(t('team.sync.created', { path: file }));
  for (const id of result.markerOnly ?? []) line(t('team.sync.markerOnly', { id }));
  for (const kept of result.kept) line(t(`team.sync.kept.${kept.reason}`, { id: kept.id }));
  if (result.created.length > 0) line(t('team.sync.next', { dir: DRAFTS_DIR }));
}

const pathsText = (paths: string[] | undefined) => (paths ? ` (${paths.join(', ')})` : '');

/** B317: every rule of the registry, whether it fits, and the SkillForge lines a person runs to install them. */
function printRules(rules: RulesSync | undefined): void {
  if (!rules) return;
  if (rules.error) line(t('team.sync.rulesError', { server: rules.server ?? '', error: rules.error }));
  const fits = new Map(rules.proposed.map((item) => [item.id, item.reason]));
  for (const rule of rules.rules) {
    const reason = fits.get(rule.id);
    const fit = reason ? t('team.sync.ruleFits', { reason }) : t('team.sync.ruleOther');
    line(t('team.sync.rule', { id: rule.id, version: rule.version, paths: pathsText(rule.paths), fit }));
  }
  printInstallLines(rules);
}

/**
 * B338: one line per fitting rule, then the blanket line that installs every active rule as the alternative. Review
 * F7: the commands are printed bare, since cmd.exe passes an inline `#` comment on as arguments.
 */
function printInstallLines(rules: RulesSync): void {
  if (rules.installAll.length === 0) return;
  line(t('team.sync.rulesInstall'));
  for (const command of rules.install) line(`  ${command}`);
  if (rules.install.length === 0) line(`  ${t('team.sync.rulesNoneFit')}`);
  line(t('team.sync.rulesInstallAll'));
  for (const command of rules.installAll) line(`  ${command}`);
  if (rules.codexServesOpenCode) line(t('team.sync.rulesCodexServesOpenCode'));
}

export async function teamSyncCommand(opts: Options): Promise<void> {
  try {
    const ctx = loadProject();
    const result = await syncTeam(ctx.root, ctx.config);
    const rules = await syncRules(ctx.root, ctx.config);
    if (opts.json) return printJson({ ...result, ...(rules ? { rules } : {}) });
    printSync(result);
    printRules(rules);
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

function identity(root: string): string {
  const who = formatIdentity(gitIdentity(root));
  if (who) return who;
  throw new SdlcError(
    'no_identity',
    { key: 'error.cannot_tell_who_is_deciding_git_user_name_user_e' },
    { key: 'fix.set_them_with_git_config_user_email_you_example_' }
  );
}

function printSkills(skills: SkillsOutcome): void {
  for (const item of skills.installed) {
    line(t('team.accept.skillInstalled', { id: item.id, version: item.version, path: item.dirs.join(', ') }));
  }
  for (const id of skills.unchanged) line(t('team.accept.skillUnchanged', { id }));
  for (const item of skills.needsAcceptance) {
    line(t('team.accept.skillNeedsAcceptance', {
      id: item.id, scripts: [...item.scripts, ...item.data].join(', '),
    }));
  }
  for (const item of skills.refused) line(t('team.accept.skillRefused', { id: item.id, reason: item.reason }));
  for (const item of skills.unavailable) line(t('team.accept.skillUnavailable', { id: item.id, reason: item.reason }));
}

async function acceptRoleWithSkills(role: string, opts: Options): Promise<void> {
  const ctx = loadProject();
  assertHuman(ctx.config, 'team accept');
  assertDecisionRole(ctx.root, 'team accept');
  const by = identity(ctx.root);
  await assertRegistryTools(ctx.config);
  const result = acceptRole(ctx.root, ctx.config, role, by);
  const skills = await installRoleSkills(ctx.root, ctx.config, result.skills, by);
  if (opts.json) return printJson({ ...result, skillStatus: skills });
  line(t('team.accept.done', { id: result.role, path: result.file, team: result.team, subagent: result.subagent }));
  if (result.changedFromSource) {
    line(t('team.accept.changed', { id: result.role }));
    line(result.diff.trimEnd());
  }
  printSkills(skills);
}

async function acceptSkillCommand(id: string, opts: Options): Promise<void> {
  const ctx = loadProject();
  assertHuman(ctx.config, 'team accept');
  assertDecisionRole(ctx.root, 'team accept');
  await assertRegistryTools(ctx.config);
  const result = await acceptSkill(ctx.root, ctx.config, id, identity(ctx.root));
  if (opts.json) return printJson(result);
  const where = result.dirs.join(', ');
  line(t('team.acceptSkill.done', { id: result.skill, version: result.version, path: where, team: result.team }));
  if (result.scripts.length > 0) line(t('team.acceptSkill.scripts', { list: result.scripts.join(', ') }));
}

function printPackAccept(result: PackAcceptResult): void {
  const source = result.source;
  const at = source.commit ? `${source.ref ?? ''} ${source.commit.slice(0, 12)}` : source.version ?? '';
  const none = '-';
  line(t('team.acceptPack.done', { name: result.pack, at: at.trim(), team: result.team }));
  line(t('team.acceptPack.lenses', { list: result.lenses.join(', ') || none }));
  line(t('team.acceptPack.workflows', { list: result.workflows.join(', ') || none }));
  for (const check of result.checks) line(t('team.acceptPack.check', { name: check.name, run: check.run }));
}

/** B18: a person accepts the lenses, workflows and checks of a pack; refused like `team accept` for an agent. */
function acceptPackCommand(name: string, opts: Options): void {
  const ctx = loadProject();
  assertHuman(ctx.config, 'team accept');
  assertDecisionRole(ctx.root, 'team accept');
  const result = acceptPack(ctx.root, ctx.config, name, identity(ctx.root));
  if (opts.json) return printJson(result);
  printPackAccept(result);
}

type AcceptOptions = Options & { skill?: string; pack?: string; rule?: string };

/**
 * B317: registry rules are installed by SkillForge. The option stays so a 0.32.0 script gets this answer instead of
 * "unknown option"; it is refused for everyone, before any decision check, and writes nothing.
 */
function refuseRuleAccept(): never {
  throw new SdlcError('rule_by_skillforge', { key: 'error.team_rule_by_skillforge' },
    { key: 'fix.team_rule_by_skillforge' });
}

/** A person's command: refused in an agent session (`agent_cannot_approve`), like a gate decision. */
export async function teamAcceptCommand(role: string | undefined, opts: AcceptOptions): Promise<void> {
  try {
    if (opts.rule !== undefined) refuseRuleAccept();
    if (opts.pack !== undefined) return acceptPackCommand(opts.pack, opts);
    if (opts.skill !== undefined) return await acceptSkillCommand(opts.skill, opts);
    if (role === undefined) throw new SdlcError('usage', { key: 'error.team_accept_what' });
    await acceptRoleWithSkills(role, opts);
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

function row(role: TeamListRole): string[] {
  return [role.id, role.title, role.stages.join(', '), t(`team.status.${role.status}`), role.subagent ?? '-'];
}

function printTable(roles: TeamListRole[]): void {
  if (roles.length === 0) return line(t('team.list.empty'));
  const header = ['id', 'team.list.colTitle', 'team.list.colStages', 'team.list.colStatus', 'team.list.colSubagent'];
  const rows = [header.map((key, index) => (index === 0 ? key : t(key)))];
  rows.push(...roles.map(row));
  const widths = rows[0].map((_cell, index) => Math.max(...rows.map((r) => r[index].length)));
  for (const cells of rows) line(cells.map((cell, index) => cell.padEnd(widths[index])).join('  ').trimEnd());
  for (const role of roles.filter((r) => r.status === 'changed')) line(t('team.list.changed', { id: role.id }));
  for (const role of roles.filter((r) => r.newerDraft)) line(t('team.list.newerDraft', { id: role.id }));
  for (const role of roles) {
    if (role.refused !== undefined) line(t('team.list.refused', { id: role.id, reason: role.refused }));
  }
}

function packLine(pack: PackListItem): string {
  const none = '-';
  const params = { name: pack.name, source: pack.source };
  if (!pack.synced) return t('team.list.packNotSynced', params);
  if (pack.problems.length > 0) return t('team.list.packRefused', { ...params, code: pack.problems[0].code });
  const contents = {
    lenses: pack.lenses.join(', ') || none,
    workflows: pack.workflows.join(', ') || none,
    checks: pack.checks.join(', ') || none,
  };
  return t(pack.inEffect ? 'team.list.packInEffect' : 'team.list.packWaits', { ...params, ...contents });
}

/** 0.20.1: the packs of sdlc.yaml, so a person sees which one waits for acceptance and which one is in effect. */
function printPacks(packs: PackListItem[]): void {
  if (packs.length === 0) return;
  line(t('team.list.packs'));
  for (const pack of packs) line(`  ${packLine(pack)}`);
}

export function teamListCommand(opts: Options): void {
  try {
    const ctx = loadProject();
    const roles = listTeam(ctx.root);
    const packs = listPacks(ctx.root, ctx.config);
    if (opts.json) return printJson({ roles, packs });
    printTable(roles);
    printPacks(packs);
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

function skillState(skill: SkillCheck): string {
  if (!skill.checksumOk) return t('team.check.notOk', { reason: skill.reason ?? '' });
  if (skill.installed) return t('team.check.installed');
  return skill.needsAcceptance ? t('team.check.needsAcceptance', { id: skill.id }) : t('team.check.notInstalled');
}

/** At most five URLs of a skill, with the total when there are more; `team check --json` keeps them all. */
function urlLine(skill: SkillCheck): string {
  const list = skill.urls.slice(0, 5).join(', ');
  if (skill.urlCount <= 5) return t('team.check.urls', { list });
  return t('team.check.urlsTotal', { list, total: skill.urlCount });
}

function printCheck(check: TeamCheck): void {
  const { skills, drafts, warnings } = check;
  if (skills.length === 0) line(t('team.check.empty'));
  for (const refused of check.refusedRoles) {
    line(t('team.check.acceptedRoleRefused', { role: refused.role, reason: refused.reason }));
  }
  for (const skill of skills) {
    line(`${skill.id} ${skill.version ?? '?'} (${skill.source}): ${skillState(skill)}`);
    if (skill.scripts.length > 0) line(`  ${t('team.check.scripts', { list: skill.scripts.join(', ') })}`);
    if (skill.data.length > 0) line(`  ${t('team.check.data', { list: skill.data.join(', ') })}`);
    if (skill.allowedTools.length > 0) line(`  allowed-tools: ${skill.allowedTools.join(' ')}`);
    if (skill.urls.length > 0) line(`  ${urlLine(skill)}`);
  }
  for (const draft of drafts) printDraftCheck(draft);
  for (const warning of warnings) line(`${t('label.warning')}: ${warning}`);
}

function printDraftCheck(draft: DraftCheck): void {
  if (draft.refused !== undefined) {
    line(`  ${t('team.check.draftRoleRefused', { role: draft.role, reason: draft.refused })}`);
  }
  for (const skill of draft.skills) {
    if (skill.status === 'waits-for-person') {
      const scripts = [...skill.scripts, ...skill.data].join(', ');
      line(`  ${t('team.check.draftWaits', { role: draft.role, id: skill.id, scripts })}`);
    }
    if (skill.status === 'unavailable') {
      line(`  ${t('team.check.draftUnavailable', { role: draft.role, id: skill.id, reason: skill.reason })}`);
    }
    if (skill.status === 'refused') {
      line(`  ${t('team.check.draftRefused', { role: draft.role, id: skill.id, reason: skill.reason })}`);
    }
  }
}

/** `sdlc team skills --stage <stage> [--json]` (B319): the stage's skill texts that its commands inject. Read-only. */
export function teamSkillsCommand(opts: Options & { stage: string }): void {
  try {
    const ctx = loadProject();
    if (!(STAGE_IDS as readonly string[]).includes(opts.stage)) {
      const params = { stage: opts.stage, list: STAGE_IDS.join(', ') };
      throw new SdlcError('usage', { key: 'error.team_skills_stage', params });
    }
    const result = stageSkillTexts(ctx.root, ctx.config, opts.stage as StageConfigId);
    const refused = result.refusedRoles;
    const refusedJson = refused.length > 0 ? { refusedRoles: refused } : {};
    if (opts.json) return printJson({ stage: result.stage, skills: result.skills, ...refusedJson });
    // A refused accepted role is skipped with a line on stderr; the injected text on stdout stays the skills only.
    for (const { role, reason } of refused) {
      process.stderr.write(`${t('team.skills.roleSkipped', { role, reason })}\n`);
    }
    if (result.skills.length === 0) return line(t('team.skills.none', { stage: result.stage }));
    process.stdout.write(result.text);
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

/** B317: each registry rule with its checksum state; SkillForge installs them. B338: installed ones that do not fit. */
function printRuleChecks(rules: RulesCheck): void {
  if (rules.error) line(t('team.check.rulesError', { error: rules.error }));
  for (const rule of rules.rules) {
    const state = rule.checksumOk ? t('team.check.ruleOk') : t('team.check.ruleRefused', { reason: rule.reason ?? '' });
    line(t('team.check.rule', { id: rule.id, version: rule.version, paths: pathsText(rule.paths), state }));
  }
  for (const item of rules.installedNotFitting) {
    line(t('team.check.ruleNotFitting', { id: item.id, runtime: item.runtime }));
    line(`  ${item.uninstall}`);
  }
}

/** `sdlc team check [--json]`: the skills of the team, what they may do, and whether they are still as checked. */
export async function teamCheckCommand(opts: Options): Promise<void> {
  try {
    const ctx = loadProject();
    await assertRegistryTools(ctx.config);
    const result = await checkTeamSkills(ctx.root, ctx.config);
    const rules = await checkRules(ctx.root, ctx.config);
    const rulesError = rules.error ? { rulesError: rules.error } : {};
    const installed = { rulesInstalledNotFitting: rules.installedNotFitting };
    if (opts.json) return printJson({ ...result, rules: rules.rules, ...installed, ...rulesError });
    printCheck(result);
    if (result.error) line(t('team.check.registryError', { error: result.error }));
    printRuleChecks(rules);
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

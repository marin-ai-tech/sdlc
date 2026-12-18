/**
 * E30 B360: an A2A agent's review answer, parsed strictly into its own pass section of review.md. Only blocks in
 * the format the brief named become findings, always with `Status: open`; every other non-empty line is kept quoted
 * (`> `) under `### Raw report (not parsed)`, so the agent's text can never set a status, write a heading or a field
 * outside its section, or reach the review gate.
 */
const SEVERITIES = ['important', 'pre-existing', 'nit'];
const HEADING = /^###\s+F\d+\s+\[(important|nit|pre-existing)\]\[([A-Za-z][\w-]{0,40})\]\s+(\S.{0,300})$/;
const FIELD = /^-\s+(?:\*\*(Where|Detail|Fix)\*\*:|(Where|Detail|Fix):)\s*(\S.*)$/;
/** One block: a heading and the lines up to the next heading. It is a finding only with Where, Detail and Fix. */
function block(lines) {
    const heading = HEADING.exec(lines[0].trim());
    if (!heading)
        return { raw: lines };
    const fields = {};
    const rest = [];
    for (const line of lines.slice(1)) {
        const field = FIELD.exec(line.trim());
        const name = (field?.[1] ?? field?.[2]);
        if (field && name && fields[name] === undefined)
            fields[name] = field[3].slice(0, 2000);
        else
            rest.push(line);
    }
    if (!fields.Where || !fields.Detail || !fields.Fix)
        return { raw: lines };
    const finding = { severity: heading[1], pass: heading[2].toLowerCase(),
        title: heading[3].trim(), where: fields.Where, detail: fields.Detail, fix: fields.Fix };
    return { finding, raw: rest };
}
export function parseReviewReport(report) {
    // A lone CR is a line break for some readers of review.md, so it is one here too.
    const lines = report.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/\s+$/, ''));
    const meaningful = lines.filter((line) => line.trim() !== '');
    if (meaningful.length === 1 && meaningful[0].trim() === 'NO FINDINGS') {
        return { findings: [], raw: [], noFindings: true };
    }
    const blocks = [[]];
    for (const line of lines) {
        if (/^\s*###\s/.test(line))
            blocks.push([line]);
        else
            blocks[blocks.length - 1].push(line);
    }
    const findings = [];
    const raw = [];
    for (const lines of blocks.filter((entry) => entry.length > 0)) {
        const parsed = HEADING.test(lines[0].trim()) ? block(lines) : { raw: lines };
        if (parsed.finding)
            findings.push(parsed.finding);
        raw.push(...parsed.raw.filter((line) => line.trim() !== ''));
    }
    const rank = (finding) => SEVERITIES.indexOf(finding.severity);
    findings.sort((a, b) => rank(a) - rank(b));
    return { findings, raw, noFindings: false };
}
/** A single-line field value: no line breaks can reach review.md from it. */
function flat(text) {
    return text.replace(/[\r\n]+/g, ' ');
}
export function passSection(heading, report, firstNumber) {
    const out = [heading, ''];
    if (report.findings.length === 0)
        out.push(report.noFindings ? 'No findings.' : 'No findings parsed.', '');
    report.findings.forEach((finding, index) => {
        out.push(`### F${firstNumber + index} [${finding.severity}][${finding.pass}] ${flat(finding.title)}`, `- **Where**: ${flat(finding.where)}`, `- **Detail**: ${flat(finding.detail)}`, `- **Fix**: ${flat(finding.fix)}`, '- **Status**: open', '');
    });
    if (report.raw.length > 0) {
        out.push('### Raw report (not parsed)', '', ...report.raw.map((line) => `> ${line}`), '');
    }
    return out;
}
/** The highest `F<n>` number in review.md, so a pass continues the numbering. */
export function highestFinding(text) {
    let high = 0;
    for (const match of text.matchAll(/^###\s+F(\d+)\b/gm))
        high = Math.max(high, Number(match[1]));
    return high;
}
/** Add the pass section at the end, or replace the section of the same A2A task only. */
export function withPass(text, heading, section) {
    const lines = text.replace(/\s+$/, '').split(/\r?\n/);
    const start = lines.indexOf(heading);
    const body = section.join('\n').replace(/\s+$/, '');
    if (start < 0)
        return `${lines.join('\n')}\n\n${body}\n`;
    let end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
    if (end < 0)
        end = lines.length;
    return [...lines.slice(0, start), ...body.split('\n'), '', ...lines.slice(end)].join('\n').replace(/\s+$/, '') + '\n';
}

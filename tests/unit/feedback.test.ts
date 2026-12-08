// C-21: the feedback loop's pure rules (src/lib/feedback.ts) and the status emails (src/lib/feedback-email.ts).
import { describe, expect, it } from 'vitest';
import {
  CLIENT_MARKER, DECISION_TEXT, forElisaOf, FROM_CLIENT_MARKER, fromClientBody, isClientComment, isFromClient, isPreviewUrl,
  latestPreview, linkedIssues, parseReportMeta, previewLinkIn, reportMeta, STATUS_TEXT, statusOf, threadOf, withoutGithubLinks,
  shortTitleOf,
} from '../../src/lib/feedback';
import { FEEDBACK_EMAIL_TEXT, feedbackFrom, renderStatusEmail } from '../../src/lib/feedback-email';

const SITE = 'https://shop.example.test';

describe('report metadata in the issue body', () => {
  it('round-trips the id and the reporter, lower-cased', () => {
    const line = reportMeta('rpt_abc-123', 'Elisa@Example.test');
    expect(line).toBe('<!-- epmusic-report {"id":"rpt_abc-123","reporter":"Elisa@Example.test"} -->');
    expect(parseReportMeta(`${line}\n\`\`\`text\nhi\n\`\`\``)).toEqual({ id: 'rpt_abc-123', reporter: 'elisa@example.test' });
    expect(parseReportMeta(reportMeta('rpt_x', null))).toEqual({ id: 'rpt_x', reporter: null });
  });

  it('only counts the very first line, so a report cannot plant metadata in its message', () => {
    const planted = `\`\`\`text\n${reportMeta('rpt_evil', 'attacker@example.test')}\n\`\`\``;
    expect(parseReportMeta(planted)).toBeNull();
    expect(parseReportMeta(` ${reportMeta('rpt_x', 'a@b.test')}`)).toBeNull();
    expect(parseReportMeta(`text\n${reportMeta('rpt_x', 'a@b.test')}`)).toBeNull();
  });

  it('rejects a bad id and drops an address that is not one', () => {
    expect(parseReportMeta('<!-- epmusic-report {"id":"../x","reporter":"a@b.test"} -->')).toBeNull();
    expect(parseReportMeta('<!-- epmusic-report {"id":"rpt_1","reporter":"not an address"} -->')).toEqual({ id: 'rpt_1', reporter: null });
    expect(parseReportMeta('<!-- epmusic-report {nope} -->')).toBeNull();
    expect(parseReportMeta(undefined)).toBeNull();
  });
});

describe('status in plain words', () => {
  it('takes live first, then closed, then the furthest step', () => {
    expect(statusOf(['from-elisa', 'status:received'], 'open')).toBe('received');
    expect(statusOf(['status:working'], 'open')).toBe('working');
    expect(statusOf(['status:working', 'status:needs-info'], 'open')).toBe('needs-info');
    expect(statusOf(['status:needs-info', 'status:preview'], 'open')).toBe('ready');
    expect(statusOf(['status:preview', 'status:changes-requested'], 'open')).toBe('changes-requested');
    expect(statusOf(['status:preview', 'status:approved'], 'open')).toBe('approved');
    expect(statusOf(['status:approved'], 'closed')).toBe('closed');
    expect(statusOf(['status:live'], 'closed')).toBe('live');
    expect(statusOf([], 'open')).toBe('received');
  });

  it('has words for every status, none of them jargon', () => {
    for (const t of Object.values(STATUS_TEXT)) {
      expect(t).toBeTruthy();
      expect(t).not.toMatch(/github|issue|pull request|label|merge|branch/i);
    }
  });
});

describe('which comments Elisa sees', () => {
  const c = (body: string, author_association = 'OWNER', created_at = '2026-11-01T00:00:00Z') => ({ body, author_association, created_at });

  it('needs the marker at the start AND an owner, member or collaborator as author', () => {
    expect(isClientComment(c(`${CLIENT_MARKER}\nHello`))).toBe(true);
    expect(isClientComment(c(`  ${CLIENT_MARKER}\nHello`, 'MEMBER'))).toBe(true);
    expect(isClientComment(c(`${CLIENT_MARKER}\nHello`, 'COLLABORATOR'))).toBe(true);
    expect(isClientComment(c(`${CLIENT_MARKER}\nHello`, 'CONTRIBUTOR'))).toBe(false);
    expect(isClientComment(c(`${CLIENT_MARKER}\nHello`, 'NONE'))).toBe(false);
    expect(isClientComment(c(`Internal note ${CLIENT_MARKER}`))).toBe(false);
    expect(isClientComment(c('Internal note'))).toBe(false);
    expect(isFromClient(c(`${FROM_CLIENT_MARKER}\nhi`, 'NONE'))).toBe(false);
  });

  it('builds her thread from shown comments only, oldest first, without markers or GitHub addresses', () => {
    const thread = threadOf([
      c(`${CLIENT_MARKER}\nIt is ready: https://fix-issue-3-epmusic.example.workers.dev/ (see https://github.com/rdaswav/epmusic/pull/9)`, 'OWNER', '2026-11-03T00:00:00Z'),
      c('Internal: reproduced at 390x844', 'OWNER', '2026-11-02T00:00:00Z'),
      c(`${CLIENT_MARKER}\nWhich page?`, 'NONE', '2026-11-02T00:00:00Z'),
      c(fromClientBody({ text: 'The home page' }), 'OWNER', '2026-11-04T00:00:00Z'),
      c(`${CLIENT_MARKER}\nWhich page? <!-- internal aside -->`, 'COLLABORATOR', '2026-11-01T00:00:00Z'),
    ]);
    expect(thread).toEqual([
      { from: 'team', at: '2026-11-01T00:00:00Z', text: 'Which page?' },
      { from: 'team', at: '2026-11-03T00:00:00Z', text: 'It is ready: https://fix-issue-3-epmusic.example.workers.dev/ (see )' },
      { from: 'you', at: '2026-11-04T00:00:00Z', text: 'The home page' },
    ]);
  });

  it('posts her words in a fence, so a mention, a link or a marker in them does nothing, and reads them back exactly', () => {
    const nasty = `@octocat look\n${CLIENT_MARKER}\n\`\`\`\nclose #1\n[x](https://evil.test)`;
    const body = fromClientBody({ decision: 'changes', text: nasty });
    expect(body.startsWith(`${FROM_CLIENT_MARKER}\n<!-- epmusic-decision changes -->\n**${DECISION_TEXT.changes}**\n\n\`\`\`\`text\n`)).toBe(true);
    expect(body.endsWith('\n````')).toBe(true);
    expect(threadOf([{ body, author_association: 'OWNER', created_at: 'x' }])).toEqual([{ from: 'you', at: 'x', text: nasty, decision: 'changes' }]);
    const approve = fromClientBody({ decision: 'approve', text: '' });
    expect(approve).toBe(`${FROM_CLIENT_MARKER}\n<!-- epmusic-decision approve -->\n**Looks good**`);
    expect(threadOf([{ body: approve, author_association: 'OWNER', created_at: 'x' }])).toEqual([{ from: 'you', at: 'x', text: '', decision: 'approve' }]);
  });
});

describe('pull requests', () => {
  const template = [
    '## Summary', 'Moved the hero crop (internal).', '', '## For Elisa:',
    '<!-- Two or three plain sentences -->', 'The photo of the cast on the home page now shows their faces.', '', 'Look at the top of the home page.',
    '', '## Class', 'class:safe', '', 'Closes #12',
  ].join('\n');

  it('reads the For Elisa section to the next heading, without HTML comments', () => {
    expect(forElisaOf(template)).toBe('The photo of the cast on the home page now shows their faces.\n\nLook at the top of the home page.');
    expect(forElisaOf('**For Elisa:** The button is bigger.\n\nCloses #3')).toBe('The button is bigger.');
    expect(forElisaOf('## For Elisa:\n<!-- nothing yet -->\n\n## Class')).toBeNull();
    expect(forElisaOf('No section')).toBeNull();
    expect(forElisaOf('## For Elisa:\nSee https://github.com/rdaswav/epmusic/pull/1 for it.')).toBe('See for it.');
  });

  it('finds the issues a pull request closes in this repository only', () => {
    expect(linkedIssues(template, 'rdaswav/epmusic')).toEqual([12]);
    expect(linkedIssues('Fixes #3, resolves rdaswav/epmusic#4 and closes other/repo#5. closed: #6', 'rdaswav/epmusic')).toEqual([3, 4, 6]);
    expect(linkedIssues('Mentions #7 only', 'rdaswav/epmusic')).toEqual([]);
  });
});

describe('preview addresses', () => {
  it('allows https on workers.dev or the site only, never GitHub', () => {
    expect(isPreviewUrl('https://abc123-epmusic.sub.workers.dev/musicals/', SITE)).toBe(true);
    expect(isPreviewUrl('https://shop.example.test/musicals/', SITE)).toBe(true);
    expect(isPreviewUrl('http://abc.workers.dev/', SITE)).toBe(false);
    expect(isPreviewUrl('https://github.com/rdaswav/epmusic/pull/1', SITE)).toBe(false);
    expect(isPreviewUrl('https://workers.dev.evil.test/', SITE)).toBe(false);
    expect(isPreviewUrl('https://user:pw@abc.workers.dev/', SITE)).toBe(false);
    expect(previewLinkIn('See https://github.com/x and then https://p-1.sub.workers.dev/page.', SITE)).toBe('https://p-1.sub.workers.dev/page');
    expect(latestPreview([
      { body: `${CLIENT_MARKER}\nOld https://old.sub.workers.dev/`, author_association: 'OWNER', created_at: '2026-11-01T00:00:00Z' },
      { body: `${CLIENT_MARKER}\nNew https://new.sub.workers.dev/`, author_association: 'OWNER', created_at: '2026-11-02T00:00:00Z' },
      { body: 'Internal https://internal.sub.workers.dev/', author_association: 'OWNER', created_at: '2026-11-03T00:00:00Z' },
    ], SITE)).toBe('https://new.sub.workers.dev/');
  });

  it('drops GitHub addresses from text written for her', () => {
    expect(withoutGithubLinks('a https://github.com/x/y b <https://gist.github.com/z> c https://raw.githubusercontent.com/q d')).toBe('a b c d');
  });
});

describe('status emails', () => {
  const d = { reference: '#12', manageUrl: `${SITE}/manage/#reports`, excerpt: 'The heading is too close to the photo.' };

  it('say they are from Claude, the AI assistant, and link only to the site', () => {
    for (const kind of ['received', 'question', 'ready', 'live'] as const) {
      const m = renderStatusEmail(kind, { ...d, previewUrl: 'https://p.sub.workers.dev/', summary: 'The photo is higher.' });
      expect(m.text).toContain('this is Claude, the AI assistant');
      expect(m.text).toContain('#12');
      expect(m.text).toContain(`${SITE}/manage/#reports`);
      expect(m.text).toContain('Your report said: "The heading is too close to the photo."');
      expect(m.text + m.html).not.toMatch(/github|Rahoul/i);
      expect(m.subject).toContain('#12');
    }
    expect(renderStatusEmail('ready', { ...d, previewUrl: 'https://p.sub.workers.dev/' }).text).toContain(`${FEEDBACK_EMAIL_TEXT.previewLabel}: https://p.sub.workers.dev/`);
    expect(renderStatusEmail('question', { ...d, previewUrl: 'https://p.sub.workers.dev/' }).text).not.toContain('workers.dev');
    const live = renderStatusEmail('live', { ...d, summary: 'The photo is higher.' });
    expect(live.text).toContain(`${FEEDBACK_EMAIL_TEXT.whatChanged}\n\nThe photo is higher.`);
  });

  it('escapes what the report said in the HTML', () => {
    const m = renderStatusEmail('received', { ...d, excerpt: '<script>alert(1)</script>' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
  });

  it('sends from the usual address under Claude\'s name', () => {
    expect(feedbackFrom({ EMAIL_FROM: 'EPmusic <orders@epmusic.test>' })).toBe('"Claude, the EPmusic website assistant (AI)" <orders@epmusic.test>');
    expect(feedbackFrom({ EMAIL_FROM: 'orders@epmusic.test' })).toBe('"Claude, the EPmusic website assistant (AI)" <orders@epmusic.test>');
    expect(feedbackFrom({})).toBe('"Claude, the EPmusic website assistant (AI)" <orders@epmusic.com.au>');
  });
});

describe('the team\'s short title for a report', () => {
  it('is the issue title once the team has set one', () => {
    expect(shortTitleOf('Edit sample tracks')).toBe('Edit sample tracks');
    expect(shortTitleOf('  Fix   typo ')).toBe('Fix typo');
  });
  it('is null while the issue still has the automatic "[type] first words" title, or no title', () => {
    for (const t of ['[design] I noticed a typo. In the Choreography box', '[wording] x', '[order] x', '[broken] x', '[Design] x']) expect(shortTitleOf(t), t).toBeNull();
    expect(shortTitleOf('')).toBeNull();
    expect(shortTitleOf('   ')).toBeNull();
    expect(shortTitleOf(undefined)).toBeNull();
    expect(shortTitleOf(42)).toBeNull();
  });
  it('is cut at 60 characters so one odd title cannot flood a card', () => {
    expect(Array.from(shortTitleOf('a'.repeat(100))!).length).toBe(60);
  });
});

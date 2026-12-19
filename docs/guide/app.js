'use strict';

const scenarios = {
  b2c: {
    title: 'Follow an outbound payment across both sets of records.',
    description: 'For a bank sending money to an M-PESA customer: compare the authorized provider result with the bank debit and posting records.',
    steps: [
      ['Observe', 'Import the bank payment reference, amount, currency and posting status alongside the available M-PESA transaction evidence.'],
      ['Match', 'Apply the approved reference mapping and matching rules. A successful request alone does not establish that the recipient was paid.'],
      ['Explain', 'Show whether the records agree and link to their evidence. Escalate missing or conflicting stages without retrying the payment.'],
    ],
    notification: {
      label: 'FICTIONAL EXAMPLE / B2C CASE',
      title: 'KSh 2,500 matched for reference BANK-104.',
      message: 'The configured mapping links a completed provider result to the corresponding posted bank debit, with the same amount and currency.',
      detail: 'This example does not prove a separate settlement stage or initiate any transfer.',
    },
  },
  c2b: {
    title: 'Account for incoming payments without guessing a bank credit.',
    description: 'For money received through an authorized M-PESA collection account: compare the receipt with the expected record and the bank credit or posting evidence.',
    steps: [
      ['Receive', 'Ingest the authorized collection evidence and its references. Record which account and reporting period the source covers.'],
      ['Compare', 'Use the agreed account/reference mapping to find the corresponding bank entry. Similar names and amounts alone are not a safe match.'],
      ['Wait or escalate', 'Keep a late source pending inside the agreed window. Investigate an exception only with the relevant timing and completeness checks.'],
    ],
    notification: {
      label: 'FICTIONAL EXAMPLE / C2B CASE',
      title: 'KSh 1,800 received; bank evidence is still pending.',
      message: 'The provider receipt is available, but the bank feed has not passed the relevant posting window. The case is not yet a confirmed missing-credit exception.',
      detail: 'The report must show the source cutoff. No automatic account credit is performed.',
    },
  },
  analyst: {
    title: 'Give an operations analyst evidence, not another queue of codes.',
    description: 'The assistant uses approved MCP tools to retrieve the case, compare its source records and prepare an explanation for the authorized bank team.',
    steps: [
      ['Ask', 'Ask: Why is this payment unresolved? Access is limited to the analyst account, role and permitted payment accounts.'],
      ['Investigate', 'Use authorized MCP tools to request M-PESA status and inspect bank evidence and source freshness. Asynchronous results feed the deterministic checks; AI explains facts and labels hypotheses.'],
      ['Review', 'Prepare an evidence-backed report. A later approved extension could draft a justified posting for human maker-checker review and bank-controlled submission; the pilot cannot change banking records.'],
    ],
    notification: {
      label: 'FICTIONAL EXAMPLE / AMOUNT EXCEPTION',
      title: 'The references align, but the amounts do not.',
      message: 'The bank record shows KSh 8,000 and the provider record shows KSh 8,500. The case remains unresolved; fees or another explanation have not been established.',
      detail: 'An AI explanation cannot turn conflicting evidence into a confirmed match.',
    },
  },
  management: {
    title: 'A reconciliation report with a clear scope and cutoff.',
    description: 'An authorized manager gets a summary generated from recorded reconciliation results, with the reporting period, source coverage and unresolved cases visible.',
    steps: [
      ['Define', 'Select permitted B2C or C2B accounts, the reporting interval and the as-of time. Show the latest available point for each feed.'],
      ['Summarize', 'Calculate counts, amounts and aging through backend rules. Separate matched, pending and exception categories without double-counting events.'],
      ['Trace', 'Drill into the evidence, rule version and case history. Export only the records the user is authorized to access.'],
    ],
    notification: {
      label: 'FICTIONAL EXAMPLE / REPORT SUMMARY',
      title: '1,000 in scope: 980 matched, 12 pending, 8 exceptions.',
      message: 'The report includes source cutoffs and case details. Later evidence may change the next report without altering the previously issued snapshot.',
      detail: 'Illustrative counts, not a measured match rate or a service guarantee. No live report is generated here.',
    },
  },
  contact: {
    title: 'Investigate a customer payment through natural-language chat.',
    description: 'A contact-centre employee works inside the bank-authorized workspace after verifying the caller through existing bank procedures. This is a fixed fictional conversation, not a live chatbot.',
    steps: [
      ['Identify', 'Use the verified customer context, a receipt reference or permitted searchable phone records. If several payments fit, ask the agent to select one; never guess.'],
      ['Check', 'Retrieve scoped payment and posting evidence, show source freshness and request a supported M-PESA status check when authorized.'],
      ['Explain and escalate', 'Return evidence-backed findings in chat, distinguish pending checks from confirmed results and prepare a reviewable case. Do not promise or execute a credit.'],
    ],
    conversation: [
      { speaker: 'Contact-centre agent', role: 'agent', text: 'For the verified caller, find the KSh 2,500 M-PESA payment from this morning. It has not reflected in their bank account.' },
      { speaker: 'AI assistant / stored evidence', role: 'assistant', text: 'One candidate appears in this customer context: receipt DEMO-204, KSh 2,500 into the bank collection account at 10:02. Select this payment before checking further. Other customers and unrelated M-PESA transactions are outside this search.' },
      { speaker: 'Contact-centre agent', role: 'agent', text: 'That is the receipt the caller provided. Check its latest status and prepare an escalation if the bank posting is still absent.' },
      { speaker: 'AI assistant / verification pending', role: 'assistant', text: 'The authorized status request has been accepted. The asynchronous result has not arrived yet; this acknowledgement does not confirm payment completion.' },
      { speaker: 'AI assistant / result received', role: 'assistant', text: 'The provider result confirms completion. No corresponding credit was found in the permitted bank records, current through 11:40. Evidence: receipt DEMO-204, provider result and posting-search cutoff. The cause remains unverified. An escalation draft is ready for human review; no credit or corrective posting has been made.' },
    ],
    notification: {
      label: 'FICTIONAL CHAT / NO LIVE LOOKUP',
      title: 'One conversation, traceable evidence and a clear next step.',
      message: 'A customer phone number can search only authorized bank-held records where that field is available. It cannot unlock the entire M-PESA history of a customer. Receipts and other identifiers must also pass account and user scope checks.',
      detail: 'Existing records may return quickly; fresh provider checks can remain pending. No phone number, PIN, OTP or credential should be entered into this explanatory demo.',
    },
  },
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderScenario(key) {
  const scenario = scenarios[key];
  if (!scenario) throw new Error('Unknown example perspective.');
  const panel = document.getElementById('scenario-panel');
  panel.replaceChildren();
  panel.setAttribute('aria-labelledby', `tab-${key}`);
  const intro = element('div', 'scenario-intro');
  intro.append(element('h3', '', scenario.title), element('p', '', scenario.description));
  const steps = element('div', 'scenario-grid');
  scenario.steps.forEach(([title, body], index) => {
    const step = element('div', 'scenario-step');
    step.append(element('span', 'step-number', String(index + 1).padStart(2, '0')), element('h4', '', title), element('p', '', body));
    steps.append(step);
  });
  const preview = element('div', 'notification-preview');
  preview.append(
    element('span', 'notification-label', scenario.notification.label),
    element('strong', '', scenario.notification.title),
    element('p', '', scenario.notification.message),
    element('small', '', scenario.notification.detail),
  );
  panel.append(intro, steps);
  if (scenario.conversation) {
    const transcript = element('ol', 'chat-transcript');
    transcript.setAttribute('aria-label', 'Illustrative contact-centre conversation');
    scenario.conversation.forEach(message => {
      const item = element('li', `chat-message chat-message-${message.role}`);
      item.append(element('strong', '', message.speaker), element('p', '', message.text));
      transcript.append(item);
    });
    panel.append(element('h4', 'chat-heading', 'Illustrative chat - all records and results below are fictional'), transcript);
  }
  panel.append(preview);
  document.querySelectorAll('.scenario-tab').forEach(tab => {
    const active = tab.dataset.scenario === key;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
}

function renderBlock(block) {
  switch (block.type) {
    case 'paragraph':
      return element('p', 'prose', block.text);
    case 'cards': {
      const grid = element('div', 'card-grid');
      block.items.forEach(item => {
        const card = element('article', 'info-card');
        card.append(element('h3', '', item.title), element('p', '', item.body));
        grid.append(card);
      });
      return grid;
    }
    case 'table': {
      const wrapper = element('div', 'table-wrap');
      wrapper.tabIndex = 0;
      wrapper.setAttribute('role', 'region');
      wrapper.setAttribute('aria-label', block.headers.join(' / '));
      const table = element('table');
      const head = element('thead');
      const row = element('tr');
      block.headers.forEach(header => {
        const cell = element('th', '', header);
        cell.scope = 'col';
        row.append(cell);
      });
      head.append(row);
      const body = element('tbody');
      block.rows.forEach(values => {
        const cells = element('tr');
        values.forEach((value, index) => {
          const cell = element(index === 0 ? 'th' : 'td', '', value);
          if (index === 0) cell.scope = 'row';
          cells.append(cell);
        });
        body.append(cells);
      });
      table.append(head, body);
      wrapper.append(table);
      return wrapper;
    }
    case 'steps': {
      const list = element('ol', 'steps-list');
      block.items.forEach((item, index) => {
        const row = element('li');
        const number = element('span', 'step-number', String(index + 1).padStart(2, '0'));
        number.setAttribute('aria-hidden', 'true');
        const body = element('div');
        body.append(element('h3', '', item.title), element('p', '', item.body));
        row.append(number, body);
        list.append(row);
      });
      return list;
    }
    case 'callout': {
      const tone = ['info', 'warning', 'success'].includes(block.tone) ? block.tone : 'info';
      const callout = element('aside', `callout callout-${tone}`);
      callout.append(element('strong', '', block.title), element('p', '', block.text));
      return callout;
    }
    case 'flow': {
      const flow = element('div', 'flow-diagram');
      block.items.forEach((item, index) => {
        if (index) {
          const arrow = element('span', 'flow-arrow', '\u2192');
          arrow.setAttribute('aria-hidden', 'true');
          flow.append(arrow);
        }
        flow.append(element('span', 'flow-node', item));
      });
      return flow;
    }
    default:
      throw new Error(`Unsupported guide content block: ${block.type}`);
  }
}

function buildGuide() {
  const sections = window.projectContent?.sections;
  if (!Array.isArray(sections) || sections.length === 0) throw new Error('The guide chapters could not be loaded. Reload the page or check that content.js is available.');
  const host = document.getElementById('guide-sections');
  const ids = new Set(['overview', 'experience', 'questions']);
  sections.forEach((section, index) => {
    if (!/^[a-z][a-z0-9-]*$/.test(section.id) || ids.has(section.id)) throw new Error('Guide chapters must have unique, valid identifiers.');
    ids.add(section.id);
    const article = element('section', 'content-section');
    article.id = section.id;
    article.setAttribute('aria-labelledby', `${section.id}-title`);
    const heading = element('h2', '', section.title);
    heading.id = `${section.id}-title`;
    article.append(
      element('span', 'section-index', String(index + 1).padStart(2, '0')),
      element('p', 'eyebrow', section.kicker),
      heading,
      element('p', 'section-summary', section.summary),
    );
    const body = element('div', 'section-body');
    section.blocks.forEach(block => body.append(renderBlock(block)));
    article.append(body);
    host.append(article);
  });
  const chapters = [
    { id: 'overview', title: 'The idea at a glance' },
    { id: 'experience', title: 'Explore a bank workflow' },
    ...sections,
    { id: 'questions', title: 'Questions to explore' },
  ];
  const navigation = document.getElementById('chapter-nav');
  const select = document.getElementById('chapter-select');
  chapters.forEach(chapter => {
    const item = element('li');
    const link = element('a', 'nav-link', chapter.title);
    link.href = `#${chapter.id}`;
    item.append(link);
    navigation.append(item);
    const option = element('option', '', chapter.title);
    option.value = chapter.id;
    select.append(option);
  });
  function markChapter(id) {
    navigation.querySelectorAll('a').forEach(link => {
      const current = link.hash === `#${id}`;
      link.classList.toggle('is-active', current);
      if (current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    select.value = id;
  }
  select.addEventListener('change', () => { window.location.hash = select.value; });
  let scrollFramePending = false;
  function updateChapterFromScroll() {
    scrollFramePending = false;
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4) {
      markChapter(chapters[chapters.length - 1].id);
      return;
    }
    const marker = document.querySelector('.site-header').getBoundingClientRect().bottom + Math.min(160, window.innerHeight * 0.2);
    let active = chapters[0].id;
    chapters.forEach(chapter => {
      if (document.getElementById(chapter.id).getBoundingClientRect().top <= marker) active = chapter.id;
    });
    markChapter(active);
  }
  function scheduleChapterUpdate() {
    if (scrollFramePending) return;
    scrollFramePending = true;
    requestAnimationFrame(updateChapterFromScroll);
  }
  window.addEventListener('scroll', scheduleChapterUpdate, { passive: true });
  window.addEventListener('resize', scheduleChapterUpdate);
  markChapter(ids.has(window.location.hash.slice(1)) ? window.location.hash.slice(1) : 'overview');
  if (window.location.hash && ids.has(window.location.hash.slice(1))) {
    requestAnimationFrame(() => {
      document.getElementById(window.location.hash.slice(1)).scrollIntoView();
      scheduleChapterUpdate();
    });
  }
}

document.querySelectorAll('.scenario-tab').forEach(tab => {
  tab.addEventListener('click', () => renderScenario(tab.dataset.scenario));
  tab.addEventListener('keydown', event => {
    const tabs = Array.from(document.querySelectorAll('.scenario-tab'));
    const index = tabs.indexOf(tab);
    let target;
    if (event.key === 'ArrowRight') target = tabs[(index + 1) % tabs.length];
    if (event.key === 'ArrowLeft') target = tabs[(index - 1 + tabs.length) % tabs.length];
    if (event.key === 'Home') target = tabs[0];
    if (event.key === 'End') target = tabs[tabs.length - 1];
    if (!target) return;
    event.preventDefault();
    renderScenario(target.dataset.scenario);
    target.focus();
  });
});
document.getElementById('print-button').addEventListener('click', () => window.print());

try {
  renderScenario('b2c');
  buildGuide();
} catch (error) {
  console.error('The concept guide could not be displayed.', error);
  const message = element('div', 'callout callout-warning');
  message.setAttribute('role', 'alert');
  message.append(element('strong', '', 'The guide could not load completely.'), element('p', '', error instanceof Error ? error.message : 'Reload the page and check the local server output.'));
  document.getElementById('guide-sections').prepend(message);
}

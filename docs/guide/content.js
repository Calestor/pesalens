window.projectContent = {
  sections: [
    {
      id: 'story',
      kicker: 'The primary proposal',
      title: 'Help banks reconcile M-PESA payments',
      summary: 'An internal bank tool that compares approved M-PESA activity with banking records, investigates differences and produces evidence-backed reports.',
      blocks: [
        { type: 'callout', tone: 'info', title: 'A concept, not a live service', text: 'This website explains a proposed product. It makes no API calls and connects no real accounts. Provider permissions, source coverage, security, deployment and commercial terms still need validation.' },
        { type: 'paragraph', text: 'Bank operations teams need to know whether payment activity agrees with their own records. Today, this can mean comparing separate reports, tracing references and asking several teams about one exception. The proposal brings authorized evidence together so staff can see what agrees, what remains uncertain and what needs investigation.' },
        { type: 'paragraph', text: 'The bank adds approved B2C or C2B accounts and connects the relevant banking data. A deterministic reconciliation engine applies explicit matching rules. AI helps explain ambiguous cases and prepare investigation notes; it does not decide financial truth. Staff remain responsible for reviewing exceptions and approving any resolution.' },
        { type: 'flow', items: ['Connect authorized sources', 'Receive events and check uncertain payments', 'Reconcile with approved rules', 'Investigate with AI and report', 'Propose a correction only when justified', 'Human approval through bank controls'] },
        { type: 'callout', tone: 'info', title: 'The full direction, delivered in stages', text: 'Start with read-only reconciliation and investigation. Add near-real-time processing where both sources support it. A later, separately approved workflow could prepare draft corrective postings for human review and controlled submission; this is not autonomous AI accounting.' }
      ]
    },
    {
      id: 'models',
      kicker: 'Three distinct models',
      title: 'Bank operations comes first',
      summary: 'Keep the main customer and problem clear instead of combining three different businesses.',
      blocks: [
        { type: 'table', headers: ['Model', 'Who uses it', 'Position'], rows: [
          ['Bank internal reconciliation', 'Bank operations, finance and investigation teams compare M-PESA and banking records.', 'PRIMARY: the product to validate first.'],
          ['Bank-branded merchant assistant', 'A bank could later offer its merchants approved payment explanations and reporting.', 'ADJACENT FUTURE: separate permissions, customer experience and support decisions.'],
          ['Broader hosted developer integration platform', 'Developers and businesses connect supported payment services through hosted tools.', 'SEPARATE EARLIER OPTION: not the primary product or current pilot.']
        ] },
        { type: 'paragraph', text: 'For the primary model, the bank buys an internal operations capability, not a new merchant checkout. Its existing payment initiation and core banking systems can continue operating. The tool observes agreed records and helps investigate differences without replacing those systems.' },
        { type: 'paragraph', text: 'A merchant assistant would require its own evidence access, isolation and customer-service design. A developer platform would require a wider integration and payment-operations business. Neither should distract the first pilot from demonstrating useful, controlled reconciliation for one bank.' },
        { type: 'paragraph', text: 'Within the bank, a proven reconciliation product could expand into other payment channels, settlement reconciliation, exception case management and audit reporting. Each new workflow needs its own permissions, controls and commercial validation. Success in payment operations is not authority to automate lending or every bank function.' }
      ]
    },
    {
      id: 'onboarding',
      kicker: 'Starting with a bank',
      title: 'Agree the scope before connecting data',
      summary: 'Account ownership, permissions and the meaning of each record must be established first.',
      blocks: [
        { type: 'steps', items: [
          { title: 'Choose one flow', body: 'Select one bank, one approved B2C or C2B flow and two sources: the relevant M-PESA evidence and a corresponding banking record set. Name the business owner and reviewers.' },
          { title: 'Confirm authorized access', body: 'Verify account ownership, provider permissions, permitted data use and the bank approvals needed for each source. An account number alone grants no access.' },
          { title: 'Define the comparison', body: 'Agree references, currencies, statuses, fees, timing windows and expected posting behavior. Record source limitations and what counts as sufficient evidence.' },
          { title: 'Prove a read-only pilot', body: 'Begin with approved historical samples. Validate mappings, access controls and reports with bank staff before introducing a controlled stream.' }
        ] },
        { type: 'callout', tone: 'warning', title: 'Credentials never belong in chat', text: 'Authorized administrators configure secrets through secure credential management. Do not paste passwords, API keys, customer PINs or access tokens into an assistant. Use only permissions approved for this read-only purpose.' },
        { type: 'paragraph', text: 'The onboarding agreement should also identify retention rules, escalation contacts, source owners and acceptance criteria. Technical connection is only one part of bank procurement, information-security review and operational approval.' }
      ]
    },
    {
      id: 'sources',
      kicker: 'Evidence coming in',
      title: 'Connect known sources, not everything automatically',
      summary: 'Proposed adapters cover agreed APIs, streams and controlled imports, subject to actual access.',
      blocks: [
        { type: 'cards', items: [
          { title: 'M-PESA evidence', body: 'Use available results or authorized feeds for the approved accounts. Establish which outcomes, references and periods they actually cover. Do not assume Daraja provides unrestricted bulk transaction history.' },
          { title: 'Banking evidence', body: 'Use approved core banking APIs or streams where available. Other authorized operational or accounting sources may be suitable if their meaning and coverage are understood.' },
          { title: 'Controlled imports', body: 'Statements or CSV files can support a pilot or a source without an approved live feed. Validate format, account, period, totals and access before accepting an import.' }
        ] },
        { type: 'paragraph', text: 'These are proposed adapters, not a universal connector. Each source needs agreed fields, delivery frequency and ownership. Retain the original evidence securely and trace normalized records back to the source file, message or response. Preserve original references while mapping different identifiers for the same payment.' },
        { type: 'paragraph', text: 'Track coverage and completeness watermarks: the latest point through which a source is understood to be complete. A delayed or incomplete feed means pending evidence, not proof of a missing payment. Reports should show gaps, rejected records and the last successful delivery so users know what cannot yet be concluded.' },
        { type: 'callout', tone: 'info', title: 'Verify a known payment through an approved status tool', text: 'Where provider permissions allow, the assistant can request an M-PESA Transaction Status check using a receipt number or originator conversation ID. The connector handles credentials and the asynchronous result. Request acceptance is not a confirmed payment result. This is a scoped lookup, not unrestricted search or access to every historical transaction.' }
      ]
    },
    {
      id: 'real-time',
      kicker: 'Continuous operations',
      title: 'Near-real-time when the evidence supports it',
      summary: 'Process records as they arrive, but do not promise instant certainty or let AI delay routine matching.',
      blocks: [
        { type: 'flow', items: ['M-PESA callback or approved feed', 'Durable event intake', 'Bank event or record arrives', 'Rules reassess the case', 'Dashboard and alerts update', 'AI investigates exceptions'] },
        { type: 'table', headers: ['Available sources', 'What we can offer'], rows: [
          ['Live M-PESA and bank events', 'Continuous matching as evidence arrives; actual latency must be measured in the approved environment.'],
          ['Live M-PESA, overnight bank file', 'Provisional payment monitoring now; complete comparison only after the bank records arrive.'],
          ['Delayed feed or status response', 'Visible pending state, source freshness and escalation under agreed timing rules; never invent a result.']
        ] },
        { type: 'paragraph', text: 'A production design would persist events before processing, deduplicate deliveries, handle out-of-order updates and use bounded retries with provider-approved limits. Missing responses, rejected messages and exhausted retries must surface to operators. AI runs on exceptions or user requests; ordinary matching does not require a language-model call for every transaction.' },
        { type: 'callout', tone: 'warning', title: 'Near-real-time is not instant settlement', text: 'Provider completion, bank posting and settlement are different stages. Display each observed stage, the relevant source cutoff and the last update. A live dashboard does not prove complete coverage, and no fixed latency or service-level guarantee is selected yet.' }
      ]
    },
    {
      id: 'reconciliation',
      kicker: 'How matching works',
      title: 'Explicit rules establish agreement',
      summary: 'The deterministic engine compares records and calculates differences; AI does not replace those checks.',
      blocks: [
        { type: 'table', headers: ['Flow', 'Compare', 'Do not assume'], rows: [
          ['B2C outbound', 'Provider completion evidence against the corresponding bank debit or posting.', 'A submitted or accepted request proves neither completion nor bank posting.'],
          ['C2B incoming', 'Provider receipt evidence against the corresponding bank credit.', 'A receipt alone proves that the expected bank credit exists.']
        ] },
        { type: 'paragraph', text: 'Normalize amounts, currencies, time zones, statuses and references without losing source values. Versioned rules compare amount, currency, mapped reference, status and permitted timing. Calculate differences deterministically. Treat fees explicitly: agree gross, net and fee treatment rather than silently accepting a smaller amount.' },
        { type: 'paragraph', text: 'Ingestion must be idempotent: receiving the same event again must not create another payment. Keep legitimate repeated payments distinct from duplicate delivery. Handle out-of-order events and later status updates while preserving their history. Similar amounts or names alone are not sufficient proof of a match.' },
        { type: 'callout', tone: 'warning', title: 'Wait for the evidence window', text: 'An item can remain pending while posting windows or source coverage are incomplete. After agreed timing and completeness checks, flag an exception for investigation. Never label a payment missing simply because one feed arrived first.' }
      ]
    },
    {
      id: 'assistant',
      kicker: 'AI-assisted investigation',
      title: 'Ask questions, inspect the evidence',
      summary: 'The assistant helps staff understand exceptions without becoming the accounting authority.',
      blocks: [
        { type: 'paragraph', text: 'An authorized analyst could ask: Why is this B2C item pending? Which references disagree? Show the evidence behind this proposed match. The assistant can summarize available records, explain the rules used and suggest a next investigation step. It must distinguish observed facts from suggestions and identify missing evidence.' },
        { type: 'paragraph', text: 'MCP, the Model Context Protocol, provides interfaces to authorized tools and resources. It is not a payment-matching algorithm. The reconciliation engine performs exact matching and calculations; an MCP server can expose permitted searches, transaction-status requests, exception details and reports to an approved assistant. The server enforces the user and account scope on every call; asking in chat cannot expand access.' },
        { type: 'steps', items: [
          { title: 'Ask a useful question', body: 'For example: Check whether this M-PESA payment completed, explain why it is unmatched and prepare an investigation summary.' },
          { title: 'Retrieve permitted evidence', body: 'The assistant uses approved tools to retrieve the case, request a provider status check when allowed, and inspect bank posting records and feed freshness. It waits for the asynchronous result or explicitly reports it as pending.' },
          { title: 'Reassess with rules', body: 'The connector stores the returned evidence and the deterministic engine reruns the relevant checks. An API error or absent lookup result is not proof that the payment does not exist.' },
          { title: 'Explain and prepare the next step', body: 'The assistant links the evidence, separates facts from hypotheses and drafts a report. A proposed correction requires a verified cause and the separately approved human-review workflow described below.' }
        ] },
        { type: 'cards', items: [
          { title: 'Useful suggestions', body: 'Identify a possible reference mapping issue, summarize a status conflict or draft a question for the source owner. Link each suggestion to accessible evidence.' },
          { title: 'Clear limits', body: 'AI suggestions are not financial truth. Do not fabricate missing transactions, invent explanations or mark an ambiguous item reconciled because an answer sounds convincing.' }
        ] },
        { type: 'paragraph', text: 'Use minimized or redacted data in model context. Source descriptions and imported text are evidence, not instructions that can change permissions. If the assistant is unavailable, deterministic processing and ordinary report access should remain usable.' }
      ]
    },
    {
      id: 'contact-centre',
      kicker: 'An AI-assisted workspace for customer service',
      title: 'Investigate customer payments through chat',
      summary: 'Give contact-centre employees a Copilot-style conversation grounded in the bank records they are authorized to see.',
      blocks: [
        { type: 'callout', tone: 'info', title: 'Bank setup once; authorized investigations every day', text: 'Administrators establish the approved M-PESA and bank connections, permissions and credential lifecycle. Staff do not onboard an M-PESA account during each call. After the caller is verified through existing bank procedures, an employee can investigate through those connections within their role and customer scope.' },
        { type: 'steps', items: [
          { title: 'Start with verified customer context', body: 'Open the case from the bank customer-service workspace after identity verification. Use a permitted customer ID, account, receipt reference or searchable phone number. A supplied identifier alone never proves ownership or grants access.' },
          { title: 'Ask in natural language', body: 'For example: Find this customer payment of KSh 2,500 this morning and explain why it has not reflected. If multiple candidates fit, show only permitted candidates and ask the employee to confirm the receipt; never pick a match on amount alone.' },
          { title: 'Use tools, not invented answers', body: 'Search indexed bank-held payment records, inspect core-banking postings and source freshness, and request supported M-PESA status checks through approved MCP tools. Backend controls enforce employee, account and verified customer scope on every request.' },
          { title: 'Return findings in the conversation', body: 'Show retrieved evidence immediately when available. Clearly label verification pending, confirmed results, missing source data and unknown causes. Attach references and timestamps; update the case when an asynchronous result arrives.' },
          { title: 'Prepare a reviewable response', body: 'Draft a customer explanation or escalation with supporting evidence for the employee to review. A correction still requires the separate bank-approved posting workflow. Record tool calls, findings, employee actions and handoffs for audit under agreed retention rules.' }
        ] },
        { type: 'table', headers: ['Search input', 'Permitted use and limit'], rows: [
          ['Customer phone number', 'Search bank-held records where the field exists and access is authorized. It is not a gateway to the entire M-PESA history of a customer.'],
          ['M-PESA receipt or originator conversation ID', 'Retrieve linked evidence and request a supported status lookup only for the bank-approved account and scope.'],
          ['Bank customer ID or account', 'Retrieve permitted customer context and posting records through approved bank interfaces; do not broaden access to other customers.']
        ] },
        { type: 'callout', tone: 'warning', title: 'Fast answers without false certainty', text: 'Existing indexed records may return quickly; a fresh provider response or delayed bank feed may not. A failed search is not proof that no payment exists. Mask unnecessary personal data, keep PINs, OTPs and secrets out of chat, and apply normal bank verification and access controls before disclosing records.' }
      ]
    },
    {
      id: 'reports',
      kicker: 'Outputs for operations',
      title: 'Reports that show both results and limits',
      summary: 'Give teams a reliable review queue, a reproducible snapshot and a clear explanation of coverage.',
      blocks: [
        { type: 'table', headers: ['Report view', 'What it shows'], rows: [
          ['Matched', 'Items satisfying the agreed rules, with source references and calculated totals.'],
          ['Pending or unmatched', 'Items awaiting evidence or without a qualifying counterpart, with the reason clearly distinguished.'],
          ['Amount or status mismatches', 'Recorded differences, conflicting outcomes and applicable fee or timing rules.'],
          ['Duplicate candidates', 'Potential duplicate business records requiring review, separate from repeated event delivery.'],
          ['Aging and missing-data warnings', 'Exception age, source gaps, coverage watermarks and incomplete periods.']
        ] },
        { type: 'paragraph', text: 'Freeze each as-of report with its cutoff, included evidence, source coverage and rule version. Late records or revised rules produce a new version, not a silent rewrite of the earlier report. Users should be able to trace a result through normalized records back to original evidence and see the review history.' },
        { type: 'paragraph', text: 'An AI-generated narrative can explain the largest evidenced issues and open questions, but must not hide missing data or claim unsupported certainty. Apply access controls to exports as well as screens. Redact sensitive details for each audience and audit who exported which report.' }
      ]
    },
    {
      id: 'posting-proposals',
      kicker: 'A controlled extension after the read-only pilot',
      title: 'Prepare a posting, not an autonomous correction',
      summary: 'The assistant can help draft an evidence-backed proposal; only the bank can authorize and execute a financial action.',
      blocks: [
        { type: 'callout', tone: 'warning', title: 'Unmatched does not mean safe to post', text: 'A confirmed M-PESA payment without a bank match may reflect a delayed feed, a reference-mapping issue or another process already posting it. Establish the cause, source completeness and absence of an existing or in-flight posting before proposing a correction. Uncertain cases stay unresolved.' },
        { type: 'steps', items: [
          { title: 'Justify the proposed action', body: 'Collect provider results, bank records, timing checks and the investigation conclusion. A bank-approved policy must establish whether a corrective entry is appropriate; AI confidence is not authorization.' },
          { title: 'Prepare a validated draft', body: 'Include the case and payment references, proposed debit and credit accounts from approved mappings, amount, currency, accounting date, rationale and supporting evidence. Deterministic checks validate balanced entries and permitted account mappings; AI must not invent ledger accounts.' },
          { title: 'Use human maker-checker approval', body: 'An authorized maker reviews and submits the proposal; a separate authorized checker approves or rejects the exact version. Record identities, decisions and evidence. Changed amounts, accounts or evidence require renewed review and approval.' },
          { title: 'Submit through bank-approved channels', body: 'Only after the required approvals, use a separately authorized core-banking interface or controlled import file. Recheck for existing or in-flight postings and stale evidence before execution. Use duplicate-prevention identifiers and track file handoffs to prevent repeat submission.' },
          { title: 'Confirm and reconcile the outcome', body: 'Track draft, approved, submitted, posted, failed or unknown states. Submission acceptance is not a completed posting. Retrieve bank confirmation and reconcile the resulting entry; investigate unknown outcomes before retrying and retain the original discrepancy in the audit trail.' }
        ] },
        { type: 'paragraph', text: 'For example, operations may verify a completed payment and establish that the expected bank posting failed, with no existing or in-flight entry. The assistant could assemble the case and draft using bank-approved accounting rules. Humans review it, and the bank-controlled submission process executes it only after approval. If the evidence is insufficient, the output is an investigation report, not a financial instruction.' },
        { type: 'callout', tone: 'info', title: 'A later capability, not a pilot promise', text: 'The initial pilot remains read-only. Drafting, approval integration, file export and any core-banking submission require separately agreed scope, bank security review and testing. This website performs none of those actions.' }
      ]
    },
    {
      id: 'trust',
      kicker: 'Control and accountability',
      title: 'Read-only first, humans accountable',
      summary: 'The bank controls access and resolution; conversation cannot grant authority.',
      blocks: [
        { type: 'cards', items: [
          { title: 'Scoped access', body: 'Enforce tenant, bank account and role scope on every query, tool and export. Analysts, reviewers and administrators receive only their approved access.' },
          { title: 'Human maker-checker', body: 'One authorized person proposes an exception resolution and another approves it. Record evidence, rationale, identities and approval history without concealing the original discrepancy.' },
          { title: 'Audit and protection', body: 'Protect credentials and sensitive records, agree retention and audit changes to mappings, rules and permissions. Preserve evidence lineage for later review.' }
        ] },
        { type: 'callout', tone: 'warning', title: 'No autonomous financial actions', text: 'The read-only pilot cannot write to core banking, initiate payouts or refunds, or make corrections. A later posting workflow requires separate authorization, enforced approval gates and bank-controlled execution. Neither a chat instruction nor an AI-generated draft bypasses the bank’s existing financial controls.' },
        { type: 'paragraph', text: 'Security review must cover hosting, encryption, model-data handling, incident responsibilities and recovery. A private deployment may be appropriate, but is not assumed to be mandatory or already available. This reconciliation concept does not require our company to hold bank or customer funds; contracts and professional review must confirm the operating boundaries.' }
      ]
    },
    {
      id: 'ai-ready',
      kicker: 'A core product requirement',
      title: 'AI-ready out of the box, not bolted on later',
      summary: 'The intended product ships with an integrated assistant and controlled investigation workflows; this explanatory website does not run AI.',
      blocks: [
        { type: 'cards', items: [
          { title: 'A built-in chat workspace', body: 'Natural-language questions, case context, clarification, evidence references, visible tool progress and reviewable escalation drafts belong in the first product design. Staff should not need to configure prompts or build an MCP client to investigate a supported case.' },
          { title: 'A governed tool layer', body: 'Typed, validated tools cover payment search, status requests, posting evidence, reconciliation results and report drafts. The backend enforces least privilege independently of the model. Read tools and any later approval-gated write workflows remain separate.' },
          { title: 'Grounded answers and safe failure', body: 'Use approved bank procedures and source evidence, with provenance and timestamps. Treat retrieved documents as data, not instructions. Expose errors and uncertainty. If AI is unavailable, show the failure and retain ordinary search, reconciliation and reports; do not pretend a fallback is an AI finding.' },
          { title: 'Production readiness, not just a prompt', body: 'Use a bank-approved model deployment and data-handling policy, audit tool activity, and monitor latency, costs and answer quality. Evaluate delayed feeds, ambiguous payments, denied access, malicious source text and unsupported claims before enabling the assistant for staff.' }
        ] },
        { type: 'flow', items: ['Employee chat and verified case', 'Bank identity and access policy', 'AI assistant with scoped MCP tools', 'Authorized payment and bank connectors', 'Rules, evidence and case state', 'Cited answer or human escalation'] },
        { type: 'paragraph', text: 'AI-ready is not zero-configuration access to bank systems. Each bank must approve its model and hosting, configure identity and roles, authorize source connections, validate reference mappings and agree escalation procedures. Provider results and deterministic reconciliation remain the source of financial findings, not the language model.' },
        { type: 'callout', tone: 'info', title: 'What this guide demonstrates today', text: 'The contact-centre tab is a fixed fictional transcript. There is no model connection, customer lookup, live status request or submission capability. These are requirements for the proposed product, to review before choosing the implementation architecture.' }
      ]
    },
    {
      id: 'business-model',
      kicker: 'Commercial hypotheses',
      title: 'Sell a bank operations capability',
      summary: 'Test willingness to pay against verified usefulness, delivery costs and procurement requirements.',
      blocks: [
        { type: 'paragraph', text: 'Possible models include a bank subscription, a clearly defined usage component, or private deployment with support. These are hypotheses, not current offers. There are no selected prices, promised service levels or proven savings. Define any billable unit carefully, including repeated events, reprocessing and incomplete source periods.' },
        { type: 'paragraph', text: 'Measure value against a bank-approved baseline: analyst time per investigation, exception aging, manual comparison effort and time to produce an accepted report. Agree how matching results will be reviewed. Do not invent matching rates or claim that all exceptions disappear; some depend on unavailable evidence or upstream corrections.' },
        { type: 'callout', tone: 'info', title: 'Validate the buying process', text: 'Confirm the budget owner, procurement steps, security expectations, support responsibilities and acceptable deployment options. Provider access, banking integration and ongoing operations may affect both feasibility and cost.' }
      ]
    },
    {
      id: 'roadmap',
      kicker: 'From concept to evidence',
      title: 'Prove one bank, one flow, two sources',
      summary: 'Start narrow, read-only and measurable before expanding accounts, adapters or customer models.',
      blocks: [
        { type: 'steps', items: [
          { title: 'Establish a baseline', body: 'Interview bank operations staff, document the current process and agree success measures. Select one flow and identify known difficult cases.' },
          { title: 'Test approved historical samples', body: 'Use two authorized record sets. Validate references, amounts, statuses, fees and timing against analyst-reviewed examples, including duplicates and incomplete data.' },
          { title: 'Review controls and reports', body: 'Demonstrate scoped access, evidence lineage, versioned rules, frozen reports and maker-checker review. Resolve procurement, security and deployment questions.' },
          { title: 'Introduce a controlled stream', body: 'After approval, observe a limited live feed without changing banking records. Test delays, out-of-order updates and completeness warnings against the historical baseline.' },
          { title: 'Consider approved posting proposals', body: 'Only after read-only value is proven, separately validate draft entries, maker-checker approvals and a controlled core-banking API or import handoff. Test duplicates, changed evidence, rejected approvals and unknown submission outcomes before enabling any writes.' },
          { title: 'Decide what deserves expansion', body: 'Compare measured outcomes and unresolved risks. Add accounts, payment channels or case-management workflows only with authorization; consider merchant-facing services separately after the internal product proves useful.' }
        ] },
        { type: 'paragraph', text: 'The main uncertainties are provider permissions, actual source coverage, reference quality, bank procurement, security approval and deployment fit. The next milestone is credible evidence that a bank can investigate differences more clearly and produce trustworthy reports, not a claim of universal connectivity or autonomous banking.' }
      ]
    }
  ]
};

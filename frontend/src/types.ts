export type CaseState = 'matched' | 'pending' | 'exception' | 'ambiguous';

export interface Finding {
  state: CaseState;
  code: string;
  title: string;
  explanation: string;
  next_step: string;
}

export interface PaymentCase {
  receipt: string;
  account_reference: string;
  amount: string;
  currency: string;
  occurred_at: string;
  evidence_id: number;
  rule_version: string;
  finding: Finding;
}

export interface Evidence {
  id: number;
  source: string;
  payload: Record<string, unknown>;
  sha256: string;
  recorded_at: string;
  received_at: string;
}

export interface CaseDetail extends PaymentCase {
  postings: {
    entry_id: string;
    account_reference: string;
    amount: string;
    currency: string;
    posted_at: string;
    evidence_id: number;
  }[];
  evidence: Evidence[];
  history: { id: number; kind: string; description: string; at: string }[];
}

export interface DemoMetadata {
  run_id: string;
  as_of: string;
  counts: Record<CaseState, number>;
  bank_update_released: boolean;
  presenter_secret_required?: boolean;
  rule_version: string;
  ai_enabled: boolean;
  source_notice: string;
}

export interface Contracts {
  notice: string;
  supported_ingestion: string;
  documentation: string[];
  examples: {
    name: string;
    purpose: string;
    request: Record<string, unknown>;
    acknowledgement: Record<string, unknown>;
    callback: Record<string, unknown>;
  }[];
  scenarios: {
    notice: string;
    c2b_confirmations: Record<string, unknown>[];
    bank_postings: Record<string, unknown>[];
    delayed_bank_posting: Record<string, unknown>;
  };
}

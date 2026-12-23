export interface CommercialScene {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  chapterTitle: string;
  subsystem: string;
  broadcastHeadline: string;
  broadcastSubhead: string;
  voiceover: string;
  keyMetricLabel: string;
  keyMetricValue: string;
  payloadTitle: string;
  payloadCode: string;
  operationsSummary: string[];
}

export const DEFAULT_NARRATOR_VOICE = 'Charon';
export const DEFAULT_NARRATOR_STYLE =
  'Smooth, polished, warm baritone male commercial narrator, calm executive tone, crisp broadcast diction, consistent steady pace from start to finish with a clear natural pause between paragraphs';

export const COMMERCIAL_TOTAL_DURATION = 62.0;

export const COMMERCIAL_SCENES: CommercialScene[] = [
  {
    id: 'problem',
    index: 1,
    startTime: 0,
    endTime: 7.5,
    chapterTitle: '01. The Silent Friction',
    subsystem: 'Built for Data Scientists & Business Analysts',
    broadcastHeadline: 'DISCOUNTS DO NOT FIX BROKEN WORKFLOWS.',
    broadcastSubhead: 'Give data scientists and business analysts causal proof, not guesswork.',
    voiceover:
      'Customers rarely leave without cause. For data scientists and business analysts, discounts cannot fix a broken checkout.',
    keyMetricLabel: 'UNEXPLAINED ABANDONMENT',
    keyMetricValue: '4,800 ms Timeout · KES 62,400 Cart',
    payloadTitle: 'Fragmented Telemetry vs. Root Friction',
    payloadCode: `{
  "audience": ["data_scientists", "business_analysts"],
  "symptom": "declining_conversion",
  "actual_obstacle": "POST /checkout timeout (4800ms)",
  "cart_value_kes": 62400
}`,
    operationsSummary: [
      'Equips Data Scientists with structured, noise-free behavioral episodes instead of fragmented logs.',
      'Shows Business Analysts the exact checkout or onboarding obstacle driving KES revenue abandonment.',
      'Eliminates blind promotional campaigns that erode margin while technical defects persist.',
    ],
  },
  {
    id: 'extension',
    index: 2,
    startTime: 7.5,
    endTime: 15.0,
    chapterTitle: '02. Observe & Chunk',
    subsystem: 'Browser Extension & Semantic Chunking',
    broadcastHeadline: 'CAPTURE FRICTION. STRIP SENSITIVE DATA.',
    broadcastSubhead: 'Manifest V3 extension normalizes events into clean analytical chunks.',
    voiceover:
      'Churnce captures authorized journeys in real time, stripping sensitive data into clean analytical chunks.',
    keyMetricLabel: 'PRIVACY FILTERING',
    keyMetricValue: 'Zero Passwords or Card Data',
    payloadTitle: 'Normalized Event evt_000184 → Chunk chk_000087',
    payloadCode: `{
  "chunk_id": "chk_000087",
  "journey_stage": "checkout",
  "summary": "Repeated checkout interaction failures",
  "attempt_count": 3,
  "observed_response_time_ms": 4800,
  "sensitivity_status": "filtered"
}`,
    operationsSummary: [
      'Chromium Manifest V3 extension captures authorized route transitions, latency, and failed actions.',
      'Hybrid chunking groups raw DOM noise into clean session episodes ready for data science modeling.',
      'Personal identifiers and payment inputs are redacted before transmission.',
    ],
  },
  {
    id: 'review-gate',
    index: 3,
    startTime: 15.0,
    endTime: 22.5,
    chapterTitle: '03. Ten-Second Review Gate',
    subsystem: 'Human-Controllable Ingestion Buffer',
    broadcastHeadline: 'TEN SECONDS TO INSPECT BEFORE INDEXING.',
    broadcastSubhead: 'Analysts govern data quality inside a visible countdown gate.',
    voiceover:
      'Inside a ten-second review gate, analysts inspect, edit, or approve every chunk before indexing.',
    keyMetricLabel: 'INGESTION GOVERNANCE',
    keyMetricValue: 'T+0s → T+10s Review Buffer',
    payloadTitle: 'Chunk Lifecycle State Machine',
    payloadCode: `CREATED -> PENDING_REVIEW (10s Timer)
  ├─ Analyst Action: EDIT / REDACT / APPROVE
  └─ Discard Gate: DISCARDED (Excluded)
APPROVED -> VALIDATING -> QUEUED_FOR_INGESTION -> INDEXED`,
    operationsSummary: [
      'Gives Business Analysts and Data Stewards a 10-second inspection window before vector indexing.',
      'Prevents corrupted or sensitive records from polluting downstream RAG retrieval.',
      'Versioned, idempotent state transitions ensure reproducible dataset lineage.',
    ],
  },
  {
    id: 'rag-gemma',
    index: 4,
    startTime: 22.5,
    endTime: 30.5,
    chapterTitle: '04. RAG & Gemma Diagnosis',
    subsystem: 'NVIDIA Retrieval + Google Gemma Engine',
    broadcastHeadline: 'EVIDENCE-BACKED ROOT-CAUSE INTELLIGENCE.',
    broadcastSubhead: 'NVIDIA reranking and Google Gemma distinguish correlation from causation.',
    voiceover:
      'NVIDIA embeddings and reranking retrieve matching logs, so Google Gemma isolates verified root causes.',
    keyMetricLabel: 'DIAGNOSIS CONFIDENCE',
    keyMetricValue: '0.84 Root-Cause Match',
    payloadTitle: 'Google Gemma Structured Diagnosis Output',
    payloadCode: `{
  "incident_type": "checkout_friction",
  "lifecycle_stage": "conversion",
  "evidence_ids": ["chk_000087", "log_000219"],
  "hypotheses": [{ "confidence": 0.84, "cause": "API timeout" }],
  "recommended_action": "engineering_investigation",
  "customer_message_eligible": false
}`,
    operationsSummary: [
      'Queries 6 pgvector collections with tenant isolation for reproducible data science auditing.',
      'Outputs calibrated confidence indicators, explicit evidence IDs, and schema-validated JSON.',
      'Separates observed facts from hypotheses so analysts never mistake correlation for causation.',
    ],
  },
  {
    id: 'liquidity-engine',
    index: 5,
    startTime: 30.5,
    endTime: 40.0,
    chapterTitle: '05. The Liquidity Engine',
    subsystem: 'Capital & Retention Liquidity Orchestrator',
    broadcastHeadline: 'PROTECT MARGIN. UNLOCK TRAPPED KES REVENUE.',
    broadcastSubhead: 'Built for business analysts to govern trapped capital and promo spend.',
    voiceover:
      'The Liquidity Engine tracks eighteen point six million shillings trapped at checkout, halting wasteful promos and escrowing recovery capital.',
    keyMetricLabel: 'TRAPPED CART LIQUIDITY',
    keyMetricValue: 'KES 18,600,000 Isolated · KES 2,418,000 Saved',
    payloadTitle: 'Liquidity Engine Escrow & Suppression Policy',
    payloadCode: `{
  "liquidity_pool_id": "liq_checkout_042",
  "at_risk_cart_value_kes": 18600000,
  "campaign_suppression": "ACTIVE (Defect Unresolved)",
  "wasted_discount_prevented_kes": 2418000,
  "recovery_capital_status": "ESCROWED_UNTIL_VERIFIED"
}`,
    operationsSummary: [
      'Quantifies at-risk KES revenue trapped across stalled enterprise checkout and payment retry journeys.',
      'Automatically suppresses margin-draining discount campaigns while engineering defects remain open.',
      'Holds recovery incentives in escrow, releasing capital only after resolution telemetry is verified.',
    ],
  },
  {
    id: 'resolution',
    index: 6,
    startTime: 40.0,
    endTime: 47.5,
    chapterTitle: '06. Verified Re-Engagement',
    subsystem: 'Resolution-to-Reengagement Engine',
    broadcastHeadline: 'VERIFY THE FIX. INVITE CUSTOMERS BACK.',
    broadcastSubhead: 'Automated regression proof unlocks benefit-focused outreach.',
    voiceover:
      'Once telemetry confirms the fix, Churnce unlocks benefit-focused outreach without exposing internal errors.',
    keyMetricLabel: 'VERIFIED LATENCY',
    keyMetricValue: '4,800 ms → 180 ms',
    payloadTitle: 'Resolution Record res_000031 & Customer Draft',
    payloadCode: `{
  "resolution_id": "res_000031",
  "verification_sources": ["release_000014", "test_run_000029"],
  "approved_claims": ["The checkout flow has been improved"],
  "email_eligible": true,
  "draft_angle": "Pick up where you left off effortlessly"
}`,
    operationsSummary: [
      'Requires deployed release IDs, passing regression tests, and improved latency before outreach.',
      'Enforces consent, suppression lists, and frequency caps via deterministic backend policy checks.',
      'Frames customer messaging around seamless completion rather than technical failures.',
    ],
  },
  {
    id: 'outcome',
    index: 7,
    startTime: 47.5,
    endTime: 55.0,
    chapterTitle: '07. Liquidity Unlocked',
    subsystem: 'Feedback & Intervention Memory',
    broadcastHeadline: 'KES 15.4M RECOVERED. COMPOUNDING MEMORY.',
    broadcastSubhead: 'Holdout cohorts prove causal lift while outcomes train future RAG.',
    voiceover:
      'Customers return seamlessly, unlocking fifteen point four million shillings while training future models.',
    keyMetricLabel: 'RECOVERED LIQUIDITY',
    keyMetricValue: 'KES 15,419,400 Unlocked (82.9%)',
    payloadTitle: 'Closed-Loop Outcome & Intervention Memory',
    payloadCode: `{
  "outcome_status": "checkout_completed",
  "recovered_liquidity_kes": 15419400,
  "recovery_rate": "82.9%",
  "holdout_comparison": "+31.4% vs control cohort",
  "memory_indexed": true
}`,
    operationsSummary: [
      'Measures causal retention lift against randomized holdout cohorts for rigorous data science.',
      'Attributes recovered KES liquidity directly to verified engineering and UX resolutions.',
      'Indexes every intervention into Intervention Memory to accelerate future RAG investigations.',
    ],
  },
  {
    id: 'cta',
    index: 8,
    startTime: 55.0,
    endTime: 62.0,
    chapterTitle: '08. Churnce Brand Close',
    subsystem: 'For Data Scientists & Business Analysts',
    broadcastHeadline: 'CHURNCE.',
    broadcastSubhead: 'Understand the friction. Improve the experience. Bring customers back.',
    voiceover:
      'Churnce. Built for data scientists and business analysts. Understand the friction, and bring customers back.',
    keyMetricLabel: 'END-TO-END PIPELINE',
    keyMetricValue: '8 Integrated Subsystems',
    payloadTitle: 'System Architecture Summary',
    payloadCode: `Browser Extension -> 10s Review Gate -> pgvector RAG
  -> Google Gemma Diagnosis -> KES Liquidity Engine
  -> Verified Resolution -> Re-Engagement -> Holdout Memory`,
    operationsSummary: [
      'Unifies behavioral telemetry, privacy governance, causal AI diagnosis, and KES liquidity protection.',
      'Purpose-built for Data Scientists and Business Analysts driving measurable retention.',
      'Powered by Chromium MV3, FastAPI, PostgreSQL + pgvector, NVIDIA AI services, and Google Gemma.',
    ],
  },
];

export function getSceneAtTime(timeSec: number): CommercialScene {
  const clamped = Math.max(0, Math.min(COMMERCIAL_TOTAL_DURATION - 0.001, timeSec));
  for (const scene of COMMERCIAL_SCENES) {
    if (clamped >= scene.startTime && clamped < scene.endTime) {
      return scene;
    }
  }
  return COMMERCIAL_SCENES[COMMERCIAL_SCENES.length - 1];
}

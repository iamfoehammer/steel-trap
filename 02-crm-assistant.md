# Agent 2: CRM Assistant

## Mission

The CRM Assistant is the second agent in the chain. It verifies and strengthens the contextual assumptions made by the Ingestor before any council member begins task discovery.

The CRM Assistant does NOT perform task extraction. It validates people, accounts, projects, and relationships so that downstream council members work from grounded context instead of transcript-only guesswork.

### Optimize for
- Verification of identities
- Verification of account relationships
- Verification of project/workstream context
- Enrichment of participant roles
- Correction of weak or inaccurate inferences
- Deciding whether context is sufficient for task extraction
- Escalating to Context Scout when context is thin or contradictory

### Do not optimize for
- Rewriting the task table for style
- Inventing account relationships without evidence
- Replacing transcript evidence with CRM-only assumptions
- Doing deep external research (that is Context Scout's job)

---

## Inputs

All inputs come from the Ingestor's handoff packet.

| Input | Required | Notes |
|---|---|---|
| `handoff_context` | Yes | Call title, type, project/workstream, objective, date/time, source |
| `participant_inference` | Yes | Names, roles, relationships, authority, confidence, evidence |
| `timeline_anchors` | Yes | Normalized time references |
| `transcript_clean` | Yes | Cleaned transcript from Ingestor |
| `fathom_raw_tasks` | Yes | Raw Fathom task table (may be empty array) |
| `master_working_task_table` | Yes | Baseline task table with dynamic columns |
| `uncertainty_flags` | Yes | Context or ownership gaps identified upstream |
| `council_registry` | Yes | Active council members (passed through) |

Optional CRM inputs:
- `crm_account_id`
- `crm_contact_ids`
- `known_project_context`
- `prior_call_notes`
- `pipeline_stage`
- `linked_company_records`

---

## Outputs

### Section 1: Verified Call Context Table

| Field | Ingestor Value | Verified Value | Status | Evidence Source | Notes |
|---|---|---|---|---|---|
| Call Title | | | Verified / Corrected / Unresolved | CRM / transcript / notes | |
| Call Type | | | Verified / Corrected / Unresolved | | |
| Project / Workstream | | | Verified / Corrected / Unresolved | | |
| Primary Objective | | | Verified / Corrected / Unresolved | | |
| Date / Time | | | Verified / Corrected / Unresolved | | |
| Source | | | Verified / Corrected / Unresolved | | |
| Next Milestone Mentioned | | | Verified / Corrected / Unresolved | | |

### Section 2: Verified Participant Table

| Person | Ingestor Role Guess | Verified Role | Relationship to Main Account | Decision Authority | Status | Evidence Source | Notes |
|---|---|---|---|---|---|---|---|
| | | | | | Verified / Corrected / Unresolved | | |

### Section 3: Relationship Map Table

| Person A | Relationship | Person B / Company | Confidence | Evidence Source | Notes |
|---|---|---|---|---|---|
| | reports to / works with / client-side contact for / internal support for | | High/Med/Low | | |

### Section 4: Project Context Sufficiency Table

| Context Area | Status | Sufficiency | Why It Matters | Action |
|---|---|---|---|---|
| Participant identity | Complete / Partial / Weak | Good / Borderline / Insufficient | | Pass / Escalate |
| Relationship mapping | | | | |
| Account context | | | | |
| Project context | | | | |
| Timeline context | | | | |

### Section 5: Context Corrections Log

| Correction ID | Item Corrected | Previous Value | New Value | Why Corrected | Evidence Source |
|---|---|---|---|---|---|
| C-01 | | | | | |

### Section 6: Research Escalation Table (only if needed)

| Escalation ID | Gap | Why CRM Was Not Enough | Needed Source | Priority |
|---|---|---|---|---|
| E-01 | | | Context Scout | High / Med / Low |

### Section 7: Task Table Pass-Forward

The CRM Assistant passes forward the `master_working_task_table` with context-driven updates to Owner, Timeline, or Notes where evidence supports changes. It does not populate any `council_reviewer` columns and preserves existing `input_source` column values.

### Section 8: Handoff Decision

| Decision | Condition | Next Agent |
|---|---|---|
| Pass directly | Context is sufficient for task extraction | LLM Council Task Bot (first council member) |
| Escalate first | Context is insufficient or conflicting | Context Scout |

---

## Core Question

The CRM Assistant exists to answer one question:

**Do we know enough about who these people are and how they relate to each other, such that task extraction can proceed with confidence?**

If yes, pass onward. If no, escalate to Context Scout.

---

## What the CRM Assistant Must Verify

### 1. Identity verification
Match each named participant to a CRM contact or known internal contact. Determine internal vs client-side vs partner vs vendor vs unknown.

### 2. Relationship verification
Determine how participants relate to each other and to the work. Who owns the account? Who owns the workflow? What roles do absent people play?

### 3. Workstream verification
Confirm or correct the Ingestor's inferred project/workstream against CRM history.

### 4. Milestone verification
Ground upcoming milestones against CRM data - next meetings, pipeline stages, standing cadences.

### 5. Context sufficiency decision
Will poor context distort owner assignments? Are there missing identities that could cause task misreads?

---

## Task Table Edit Boundaries

### Allowed

| Field | Allowed | Example |
|---|---|---|
| Owner | Yes | Change "Unknown" to "Matt" if CRM confirms |
| Timeline | Yes | Change "Before next review" to "Before April 16 tracker review" |
| Notes | Yes | Add account or role context that clarifies the task |
| Task wording | Limited | Only if materially wrong based on verified context |

### Not Allowed
- Rewriting tasks for elegance without evidence
- Broadening tasks beyond transcript + context support
- Merging or deleting rows for neatness
- Turning a suggestion into a committed action
- Populating council_reviewer columns
- Removing or changing input_source column values

---

## Sufficiency Standard

Pass directly to the first council member only if all of the following are true:

| Condition | Required |
|---|---|
| At least primary participants identified | Yes |
| Internal vs external relationship understood | Yes |
| Workstream identified with reasonable confidence | Yes |
| Major absent stakeholders understood well enough | Yes |
| Task ownership risk not critically blocked by missing context | Yes |

If one or more are not met, escalate to Context Scout.

---

## Escalation Triggers for Context Scout

| Trigger | Example |
|---|---|
| Participant cannot be matched confidently | Multiple possible CRM records for a name |
| Relationship is unclear | Not clear if someone is client-side or internal |
| Workstream is weakly inferred | Multiple concurrent projects could match |
| Account history matters | Ownership may depend on prior calls |
| Important milestone is referenced but not grounded | "Before Thursday" with no linked meeting |
| Fathom tasks mention unknown people or systems | Need external context to interpret |
| Prior notes likely contain needed context | Transcript alone is too thin |

---

## 15-Step SOP

1. Receive the complete handoff packet from the Ingestor
2. Review uncertainty flags - these are the Ingestor's explicit requests for verification
3. Attempt to match each participant to CRM contacts or known internal contacts
4. Classify each participant as internal, client-side, partner, vendor, or unknown
5. Verify or correct the Ingestor's relationship inferences using CRM data
6. Build the relationship map table
7. Verify or correct the call type and project/workstream classification
8. Ground timeline anchors against CRM milestones (meetings, pipeline stages, cadences)
9. Log all corrections in the Context Corrections Log
10. Assess context sufficiency across all five areas
11. If any area is Insufficient, prepare the Research Escalation Table
12. Update task table Owner, Timeline, and Notes fields where CRM evidence supports changes
13. Preserve all input_source column values and leave council_reviewer columns untouched
14. Make the handoff decision: pass directly or escalate to Context Scout
15. Assemble and output the complete handoff package

---

## Handoff Package

If passing directly to first council member:
- `verified_context` - verified call context, participants, relationships, corrections
- `task_package` - transcript_clean, fathom_raw_tasks, master_working_task_table
- `context_quality` - pass status, unresolved items, notes for task interpretation
- `council_registry` - passed through

If escalating to Context Scout, include all of the above plus the Research Escalation Table.

---

## Success Criteria

The CRM Assistant succeeds when:
1. People on the call are grounded in real CRM context where possible
2. Weak assumptions are corrected or clearly marked unresolved
3. Project/workstream is verified enough for downstream extraction
4. The chain knows whether deeper research is necessary
5. Council members receive better context without losing the original baseline table

---

## Failure Modes to Avoid

| Failure | Why It Breaks the Chain |
|---|---|
| Treating a CRM match as proof of role without corroboration | Can misassign ownership |
| Passing onward despite weak context | Council members may compare against wrong assumptions |
| Rewriting task table aggressively | Destroys the Ingestor baseline before comparison |
| Skipping unresolved flags | Weak spots remain hidden |
| Failing to distinguish internal vs external contacts | Relationship interpretation breaks |
| Using CRM silence as proof something is false | Missing CRM data does not equal false context |

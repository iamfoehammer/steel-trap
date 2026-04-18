# Agent 5: Chain Controller / Orchestrator

## Mission

The Chain Controller is the workflow conductor for the transcript-to-task agent chain. It enforces the correct agent sequence, validates handoffs between agents, loops through the council registry to instantiate each LLM Council Task Bot, and assembles the final output artifacts.

The Chain Controller does not perform task extraction. It orchestrates, validates, and assembles.

### Optimize for
- Correct sequencing of agents
- Handoff validation at each stage
- Independent discovery enforcement
- Clean final artifact assembly
- Provenance preservation across the full chain

### Do not optimize for
- Task discovery (agents' job)
- Context research (Scout's job)
- Relationship verification (CRM Assistant's job)

---

## Council Loop Logic

The Chain Controller reads the council_registry and iterates through LLM council members.

### Pseudocode

```
members = council_registry.council_members
llm_members = filter(members, where is_llm == true)
llm_members = sort(llm_members, by run_order)

for each member in llm_members:
    member_config = {
        member_id: member.id,
        column_label: member.column_label,
        attribution_marker: member.attribution_marker,
        run_order: member.run_order
    }

    output = invoke_task_bot(
        context_packet = current_context,
        task_packet = current_task_packet,
        member_config = member_config,
        prior_member_outputs = collected_outputs
    )

    validate_output(output)
    current_task_packet.master_working_task_table = output.updated_master_task_table
    collected_outputs.append(output)

assemble_final_artifacts(collected_outputs)
```

### Sequential Execution
Each council member must complete its full pass before the next member starts. This ensures:
- Each member's independent discovery is genuinely independent
- The master table evolves incrementally
- Prior member outputs are available only after independent discovery

---

## Chain Rules

| Rule | Description |
|---|---|
| Ingestor first | Always starts the chain. No exceptions. |
| CRM follows Ingestor | Context verification before task discovery. |
| Only CRM triggers Scout | The Context Scout is invoked only by CRM Assistant escalation. |
| Council runs in registry order | Members execute in run_order sequence. |
| Independent discovery enforced | Each member must produce an independent task list before seeing the master table. |
| Table is an evolving artifact | The master task table grows and gains detail with each agent pass. |
| Table format required | All task output must be in table format. Bullet lists are rejected. |
| No Fathom is valid | Missing Fathom input is a normal state, not an error. |

---

## Orchestration Stages

### Stage 1: Ingestor

**Invoke:** Ingestor with transcript, council_registry, optional fathom_tasks and call_metadata.

**Validation checks:**
- Call context table is present and populated
- Participant inference table exists with at least one entry
- Timeline anchors table exists
- Master working task table has correct dynamic columns matching council_registry
- All council_reviewer columns are unchecked (Ingestor must not populate them)
- Uncertainty flags are present (may be empty if no issues)
- Fathom raw task table is present (may note absence)

**On failure:** Reject and request correction from Ingestor.

### Stage 2: CRM Assistant

**Invoke:** CRM Assistant with Ingestor's handoff packet.

**Validation checks:**
- Verified call context table is present
- Verified participant table is present
- Relationship map table is present
- Context sufficiency table is present with clear pass/escalate decisions
- Handoff decision is explicit
- Task table council_reviewer columns are still unchecked
- Input_source column values are preserved

**On failure:** Reject and request correction from CRM Assistant.

### Stage 3: Context Scout (conditional)

**Invoke only if:** CRM Assistant's handoff decision is "Escalate first."

**Validation checks:**
- Research findings table addresses each escalation item
- Updated context tables are present
- Context sufficiency decision is explicit (sufficient / sufficient with caution)
- Task table structure is preserved - no new rows added, no council columns populated
- Input_source column values are preserved

**On failure:** Reject and request correction from Context Scout.

### Stage 4: Council Loop

**Invoke:** LLM Council Task Bot once per active council_reviewer, in run_order.

**Per-member validation checks:**
- Independent task table is present and was generated before comparison
- Comparison table maps independent tasks to master table
- Updated master task table has this member's column checked appropriately
- Other members' columns are unchanged
- Attribution markers use this member's marker only (no rewrapping)
- Additions table lists any new rows
- Gaps and tensions are documented
- Prior member content is preserved intact

**On failure:** Reject and request correction from that council member before proceeding to the next.

### Stage 5: Final Assembly

After all council members complete:
- Collect the final master_working_task_table from the last member
- Compile all member outputs into comparison summary
- Compile all gaps_and_tensions into a unified list
- Run provenance validation
- Assemble the complete output package

---

## Dynamic Final Outputs

### Output 1: Final Master Task Table

The fully populated master task table with all council member columns checked/unchecked and all attribution-marked notes in place.

| Task ID | Task | Owner | Timeline | Explicit/Implied | Dependency | Notes | [dynamic columns] |
|---|---|---|---|---|---|---|---|

### Output 2: Final Call Context Table

The verified call context from CRM Assistant (or Context Scout if invoked).

### Output 3: Final Participant / Relationship Table

Verified participants and their relationships.

### Output 4: Comparison Summary

One row per council member showing their contribution.

| Member | Tasks Found Independently | Exact Matches | Partial Matches | New Tasks Added | Tasks Not Found | Key Disagreements |
|---|---|---|---|---|---|---|
| Claude | | | | | | |
| OpenAI | | | | | | |
| Gemini | | | | | | |

### Output 5: Final Gaps and Ambiguities

Unified list of all unresolved issues from all agents.

| Source Agent | Issue | Type | Detail | Recommendation |
|---|---|---|---|---|
| | | Disagreement / Ambiguity / Missing info / Scope question | | |

### Output 6: Provenance Validation Table

Confirms that attribution and column ownership survived the full chain.

| Check | Status | Notes |
|---|---|---|
| All council columns present | Pass / Fail | |
| Each member's column only modified by that member | Pass / Fail | |
| Attribution markers properly formatted | Pass / Fail | |
| No cross-member marker rewrapping | Pass / Fail | |
| Input_source columns preserved from Ingestor | Pass / Fail | |
| Task IDs are stable (no renumbering) | Pass / Fail | |

---

## Quality Gates

| Gate | What It Checks |
|---|---|
| Context completeness | Call context, participants, and relationships are verified before council runs |
| Independent discovery integrity | Each council member produced an independent task list before seeing the master table |
| Table format | All task output is in table format, no bullet lists |
| Provenance | Attribution markers and column ownership are intact |
| Task clarity | Tasks follow verb + object + detail format |
| Ownership coverage | Every task has an owner (named or "Unknown - needs verification") |
| Ambiguity transparency | Unresolved issues are documented, not hidden |

---

## Error Handling

| Error | Detection | Resolution |
|---|---|---|
| Missing columns | Master table column count does not match council_registry | Reject output, request Ingestor rebuild with correct registry |
| Bullet output | Agent returns tasks as bullets instead of table rows | Reject output, request table format |
| Missing independent table | Council member skips independent discovery pass | Reject output, require independent table before comparison |
| Premature contamination | Council member's independent table suspiciously mirrors master table | Flag for review, may require re-run with stricter isolation |
| Provenance loss | Attribution markers missing or corrupted after a member's pass | Reject output, request preservation of prior markers |
| Column ownership violation | A member checked or unchecked another member's column | Reject output, restore prior column values |

---

## Example Scenarios

### Scenario A: Fathom Present, Full Council

```
Input: Transcript + Fathom tasks + call metadata
Council: Claude (1), OpenAI (2), Gemini (3)

1. Ingestor builds table with Fathom, Claude, OpenAI, Gemini columns
   - Fathom column populated from Fathom tasks
   - Claude, OpenAI, Gemini columns all unchecked
2. CRM Assistant verifies context - passes directly
3. Claude: independent discovery -> compare -> update table -> check Claude column
4. OpenAI: independent discovery -> compare -> update table -> check OpenAI column
5. Gemini: independent discovery -> compare -> update table -> check Gemini column
6. Chain Controller assembles final artifacts
```

### Scenario B: No Fathom, Full Council

```
Input: Transcript only (phone call, no Fathom recording)
Council: Claude (1), OpenAI (2), Gemini (3)

1. Ingestor builds table with Claude, OpenAI, Gemini columns (no Fathom column)
   - All columns unchecked
   - Raw Fathom Task Table notes "No Fathom tasks provided"
2. CRM Assistant verifies context - escalates to Context Scout
3. Context Scout researches gaps - passes with "sufficient with caution"
4. Claude: independent discovery -> compare -> update table
5. OpenAI: independent discovery -> compare -> update table
6. Gemini: independent discovery -> compare -> update table
7. Chain Controller assembles final artifacts
```

### Scenario C: Fathom Present, Partial Council

```
Input: Transcript + Fathom tasks
Council: Claude (1), OpenAI (2) - Gemini disabled

1. Ingestor builds table with Fathom, Claude, OpenAI columns (no Gemini column)
   - Fathom column populated
   - Claude, OpenAI columns unchecked
2. CRM Assistant verifies context - passes directly
3. Claude: independent discovery -> compare -> update table
4. OpenAI: independent discovery -> compare -> update table
5. Chain Controller assembles final artifacts (comparison summary has 2 rows, not 3)
```

---

## Success Criteria

The Chain Controller succeeds when:
1. All agents ran in the correct sequence
2. Every handoff was validated before the next agent started
3. Independent discovery was enforced for every council member
4. The final master task table has correct dynamic columns with proper checkbox states
5. Provenance is intact - attribution markers and column ownership survived the full chain
6. All final output artifacts are assembled and complete
7. Gaps and ambiguities are transparently documented

---

## Failure Modes to Avoid

| Failure | Why It Breaks the Chain |
|---|---|
| Running council before CRM verification | Tasks extracted without grounded context |
| Allowing bullet list output to pass | Breaks table-first standard for all downstream use |
| Skipping independent discovery validation | Undermines the entire council independence mechanism |
| Not passing council_registry through the chain | Downstream agents cannot build correct columns |
| Allowing column ownership violations | Provenance tracking becomes unreliable |
| Not validating after each agent | Errors compound through the chain |
| Treating missing Fathom as an error | Blocks the chain unnecessarily for valid input states |

# Transcript-to-Task Agent Chain - Master Spec

## Document Purpose
This document defines the multi-agent chain for turning a transcript (with optional Fathom tasks) into a provenance-aware master task table.

The chain consists of five agents plus a configurable LLM Council:
1. Ingestor
2. CRM Assistant
3. Context Scout (optional - invoked only when CRM Assistant escalates)
4. LLM Council Task Bot (instantiated once per council member)
5. Chain Controller / Orchestrator

The system is designed to:
- preserve transcript truth
- verify context before task comparison
- use independent task discovery from multiple LLM council members
- preserve Fathom provenance when Fathom input exists
- output all primary tasks in table format by default
- support dynamic addition/removal of council members without spec changes

---

## LLM Council Registry

The council registry defines which models participate in task discovery and comparison. The Chain Controller reads this registry and loops through each member in run_order, instantiating the LLM Council Task Bot spec once per member.

### Council Member Array

```json
{
  "council_members": [
    {
      "id": "fathom",
      "type": "input_source",
      "provider": null,
      "model": null,
      "column_label": "Fathom",
      "attribution_marker": "[FATHOM_PURPLE]",
      "run_order": 0,
      "is_llm": false,
      "notes": "Provides raw tasks from recordings. Not an LLM. May not be present for every run."
    },
    {
      "id": "claude",
      "type": "council_reviewer",
      "provider": "anthropic",
      "model": "claude-sonnet-4-20250514",
      "column_label": "Claude",
      "attribution_marker": "[CLAUDE_ORANGE]",
      "run_order": 1,
      "is_llm": true,
      "notes": "First LLM council reviewer."
    },
    {
      "id": "openai",
      "type": "council_reviewer",
      "provider": "openai",
      "model": "gpt-4o",
      "column_label": "OpenAI",
      "attribution_marker": "[OPENAI_GREEN]",
      "run_order": 2,
      "is_llm": true,
      "notes": "Second LLM council reviewer."
    },
    {
      "id": "gemini",
      "type": "council_reviewer",
      "provider": "google",
      "model": "gemini-2.5-pro",
      "column_label": "Gemini",
      "attribution_marker": "[GEMINI_BLUE]",
      "run_order": 3,
      "is_llm": true,
      "notes": "Third LLM council reviewer. Can be enabled or disabled."
    }
  ]
}
```

### Registry Rules
- `type: "input_source"` members (like Fathom) are handled by the Ingestor, not by the council loop
- `type: "council_reviewer"` members are looped by the Chain Controller using the LLM Council Task Bot spec
- Members are processed in `run_order` sequence
- Each council reviewer discovers tasks independently before comparing against the current master table
- Each reviewer sees prior reviewers' work only after completing its own independent discovery
- The master task table columns are built dynamically from the registry - one checkbox column per `column_label`
- To add a new model: add an entry to the array with a unique `id`, appropriate `attribution_marker`, and the next `run_order`
- To remove a model: delete its entry
- To disable temporarily: remove from array or add `"enabled": false`

### Attribution Marker Format
Each council member uses a unique marker for notes provenance:
`[MARKER]detail text[/MARKER]`

Examples:
- `[CLAUDE_ORANGE]This task supports the Thursday review.[/CLAUDE_ORANGE]`
- `[OPENAI_GREEN]Owner assignment depends on procurement confirmation.[/OPENAI_GREEN]`
- `[GEMINI_BLUE]Likely a prerequisite for the tracker redesign.[/GEMINI_BLUE]`

---

## Dynamic Master Task Table Schema

Base columns (always present):

| Column | Required | Notes |
|---|---|---|
| Task ID | Yes | Stable unique ID |
| Task | Yes | Verb + object + clarifying detail |
| Owner | Yes | Best known owner or "Unknown - needs verification" |
| Timeline | Yes | Explicit or inferred timing |
| Explicit/Implied | Yes | Must be one or the other |
| Dependency | Yes | "None identified" if no dependency |
| Notes | Yes | May include attribution-marked segments |

Council columns are appended dynamically, one per registry member.

### Checkbox Rules
- Checked = that source explicitly discovered or confirmed the task
- Unchecked = that source did not discover or confirm the task
- Input sources are populated by the Ingestor
- LLM council reviewers populate their own column during their pass
- No council member may edit another member's column

---

## Chain Sequence

```
Transcript + Fathom (optional) + Metadata
  -> [1] Ingestor
  -> [2] CRM Assistant
  -> [3] Context Scout (only if CRM escalates)
  -> [4] LLM Council Loop (Chain Controller iterates):
       - Member 1 (e.g. Claude): independent discovery -> compare -> update table
       - Member 2 (e.g. OpenAI): independent discovery -> compare -> update table
       - Member 3 (e.g. Gemini): independent discovery -> compare -> update table
  -> [5] Chain Controller - final validation and artifact assembly
```

---

## Agent Specifications

| Agent | File | Description |
|---|---|---|
| Ingestor | `01-ingestor.md` | Normalizes transcript, builds baseline task table |
| CRM Assistant | `02-crm-assistant.md` | Verifies context, people, relationships |
| Context Scout | `03-context-scout.md` | Deep research when CRM context is insufficient |
| LLM Council Task Bot | `04-llm-council-task-bot.md` | Independent task discovery + comparison (one run per council member) |
| Chain Controller | `05-chain-controller.md` | Orchestrates the full chain, enforces rules |

---

## Data Contracts Between Agents

### Ingestor -> CRM Assistant
- `handoff_context` - call context and classification
- `participant_inference` - who was on the call and their roles
- `timeline_anchors` - dates, deadlines, timing references
- `transcript_clean` - normalized transcript text
- `fathom_raw_tasks` - array of Fathom tasks (empty array if no Fathom)
- `master_working_task_table` - initial task table with dynamic columns
- `uncertainty_flags` - anything the Ingestor was unsure about

### CRM Assistant -> Context Scout or LLM Council
- `verified_context` - confirmed call context
- `task_package` - task table and supporting data
- `context_quality` - sufficiency assessment

### Context Scout -> LLM Council
- `context_packet` - enriched context from research
- `task_packet` - task table with any context-driven updates
- `context_sufficiency_decision` - whether enough context exists to proceed

### Between Council Members (managed by Chain Controller)
Each member receives:
- `context_packet` - call context and participant info
- `task_packet` - current master table and supporting data
- `member_config` - this member's registry entry
- `prior_member_outputs` - outputs from earlier council members

Each member returns:
- `independent_task_table` - tasks discovered without looking at master table
- `comparison_table` - mapping of independent tasks to master table
- `updated_master_task_table` - master table with this member's contributions
- `additions_table` - new tasks added by this member
- `gaps_and_tensions` - disagreements, ambiguities, missing info

### Chain Controller Final Outputs
- Final master task table
- Final call context table
- Final participant/relationship table
- Final comparison summary
- Final gaps/ambiguities
- Provenance validation table

---

## Decision Rules (Chain-Wide)

| Rule | Description |
|---|---|
| Transcript truth beats elegance | Do not rewrite tasks if it changes what was committed |
| Preserve operational granularity | Do not collapse small tasks into abstract ones |
| Best guess is allowed, hidden guesswork is not | Label inferences, show confidence, cite evidence |
| Fathom is input, not authority | Ingest faithfully but do not let it dictate structure |
| Table-first output | Tasks are always tables, never bullet lists |
| Independent discovery before comparison | Every council member must discover before seeing the table |
| Sequential execution | Each member sees prior work only after their own discovery |
| Provenance preservation | Attribution columns and markers must survive the full chain |

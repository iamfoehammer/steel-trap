#!/usr/bin/env node
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { select, checkbox, confirm, input } from "@inquirer/prompts";

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, "data");
const TRANSCRIPTS_DIR = resolve(DATA_DIR, "transcripts");
const REVIEWS_DIR = resolve(DATA_DIR, "reviews");
const DRAFTS_DIR = resolve(DATA_DIR, "drafts");
const STATE_FILE = resolve(DATA_DIR, "state.json");

for (const dir of [DATA_DIR, TRANSCRIPTS_DIR, REVIEWS_DIR, DRAFTS_DIR]) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

// Load .env
const envPath = resolve(__dirname, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

const FATHOM_API_KEY = process.env.FATHOM_API_KEY;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

if (!FATHOM_API_KEY) { console.error("Missing FATHOM_API_KEY"); process.exit(1); }
if (!ANTHROPIC_API_KEY) { console.error("Missing ANTHROPIC_API_KEY"); process.exit(1); }

const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

// ---------------------------------------------------------------------------
// State management
// ---------------------------------------------------------------------------

function loadState() {
  if (existsSync(STATE_FILE)) {
    return JSON.parse(readFileSync(STATE_FILE, "utf-8"));
  }
  return { lastSessionDate: null, reviewedMeetings: [] };
}

function saveState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
}

// ---------------------------------------------------------------------------
// Fathom API
// ---------------------------------------------------------------------------

const FATHOM_BASE = "https://api.fathom.ai/external/v1";

async function fathomGet(path, params = {}) {
  const url = new URL(`${FATHOM_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url.toString(), {
    headers: { "X-Api-Key": FATHOM_API_KEY },
  });
  if (!res.ok) throw new Error(`Fathom API ${res.status}: ${await res.text()}`);
  return res.json();
}

async function fetchMeetingsSince(sinceDate) {
  const params = {
    include_action_items: "true",
    include_transcript: "true",
  };
  if (sinceDate) params.created_after = sinceDate;
  return fathomGet("/meetings", params);
}

// ---------------------------------------------------------------------------
// Transcript helpers
// ---------------------------------------------------------------------------

function formatTranscript(transcript) {
  if (!transcript || !Array.isArray(transcript)) return "(no transcript)";
  return transcript
    .map((t) => {
      const speaker = t.speaker?.display_name || "Unknown";
      const ts = t.timestamp || "";
      return `[${ts}] ${speaker}: ${t.text}`;
    })
    .join("\n");
}

function formatActionItems(items) {
  if (!items || items.length === 0) return "(none)";
  return items
    .map((item, i) => {
      const assignee = item.assignee?.name || "Unassigned";
      const ts = item.recording_timestamp || "";
      return `FT-${String(i + 1).padStart(2, "0")}: ${item.description} [${assignee}] (${ts})`;
    })
    .join("\n");
}

function saveTranscript(meeting) {
  const date = new Date(meeting.created_at).toISOString().slice(0, 10);
  const safeName = (meeting.title || "untitled")
    .replace(/[^a-zA-Z0-9]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 50);
  const filename = `${date}_${safeName}_${meeting.recording_id}.md`;
  const filepath = resolve(TRANSCRIPTS_DIR, filename);

  const content = `# ${meeting.title || "Untitled"}
## Date: ${meeting.created_at}
## Recording ID: ${meeting.recording_id}
## Recording URL: ${meeting.recording_url || "N/A"}
## Duration: ${meeting.duration_seconds ? Math.round(meeting.duration_seconds / 60) + " min" : "Unknown"}

---

## Fathom Action Items

${formatActionItems(meeting.action_items)}

---

## Transcript

${formatTranscript(meeting.transcript)}
`;

  writeFileSync(filepath, content, "utf-8");
  return filepath;
}

// ---------------------------------------------------------------------------
// Claude API
// ---------------------------------------------------------------------------

async function callClaude(systemPrompt, userMessage) {
  const response = await anthropic.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: 8192,
    system: systemPrompt,
    messages: [{ role: "user", content: userMessage }],
  });
  return response.content[0].text;
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

const INGESTOR_PROMPT = `You are the Ingestor agent in a transcript-to-task chain.

Your job: take the raw transcript and any Fathom-detected action items and produce a structured task package.

You must output ALL of the following sections in this exact order, using markdown tables:

## Call Context Table
| Field | Value | Confidence | Evidence |
Populate: Call Title, Call Type (one of: Scheduling/Coordination, Discovery/Scoping, Audit/Walkthrough, Internal Planning, Sales/Proposal, Implementation/Build, Training/Handoff, Follow-up/Review, Partnership/Collaboration, Decision/Alignment), Project/Workstream, Primary Objective, Date/Time, Source, Next Milestone Mentioned.

## Participant Inference Table
| Person | Inferred Role | Relationship to Main Account | Likely Decision Authority | Confidence | Evidence |

## Timeline Anchors Table
| Mentioned Time Reference | Normalized Meaning | Confidence | Evidence |

## Raw Fathom Task Table
| Fathom Task ID | Raw Fathom Task | Assignee | Source Timestamp | Notes |
If no Fathom tasks provided, write "No Fathom tasks provided for this transcript."

## Master Working Task Table

IMPORTANT: For each task, you MUST include:
- The exact transcript timestamp where the task was discussed
- A brief quote (1-2 sentences) of what was said that created the task
- The Fathom recording playback URL with timestamp if available

| Task ID | Task | Owner | Timeline | Explicit/Implied | Dependency | Timestamp | Context Quote | Notes | Claude | Fathom |
- Task wording: Verb + object + clarifying detail. Be specific and executable.
- Split compound tasks into separate rows.
- Owner: best guess from transcript. Never leave blank - use "Unknown - needs verification" if unsure.
- Timestamp: the transcript timestamp where this task was discussed (e.g. "00:31:08")
- Context Quote: 1-2 sentence quote from the transcript showing what was said before/during the task mention
- Claude column: all unchecked for now (leave empty).
- Fathom column: checked if the task matches a Fathom action item, unchecked otherwise.
- Mark Explicit or Implied for each task.
- Mark dependencies. Use "None identified" if none.

## Uncertainty Flags
| Flag ID | Issue | Why It Matters | Suggested Resolution |

Rules:
- Transcript truth beats elegance. Do not rewrite tasks into something more polished if it changes meaning.
- Preserve operational granularity. Do not collapse multiple small tasks into one abstract task.
- Table-first output. Always tables, never bullet lists for tasks.
- Best guess is allowed, hidden guesswork is not. Label all inferences with confidence.
- Every task MUST have a timestamp and context quote.`;

const COUNCIL_PROMPT = `You are the Claude Council Task Bot - an independent task-discovery agent.

You will receive a transcript, context from the Ingestor, and the current Master Working Task Table.

You MUST follow this exact sequence:

## PHASE 1: INDEPENDENT DISCOVERY
Read the transcript and context. Generate your OWN task list independently. Do NOT look at or reference the existing Master Working Task Table during this phase.

Output your independent list as:
## Claude Independent Task Table
| Claude Task ID | Independently Discovered Task | Owner | Timeline | Explicit/Implied | Dependency | Timestamp | Context Quote | Detail Note |
Use C-01, C-02, etc. for IDs. Write tasks as Verb + object + clarifying detail.
Include the transcript timestamp and a brief context quote for each task.

## PHASE 2: COMPARISON
Now compare your independent list against the Master Working Task Table.

Output:
## Claude Comparison Table
| Claude Task ID | Matching Task ID | Match Type | Action Needed | Notes |
Match Types: Exact, Partial, Missing from table, Table-only item
Actions: Keep, Enrich, Add new row, Leave unchanged

## PHASE 3: UPDATE
Produce the final updated table:

## Updated Master Task Table
| Task ID | Task | Owner | Timeline | Explicit/Implied | Dependency | Timestamp | Context Quote | Notes | Claude | Fathom |
- Mark Claude = X for any task you independently discovered or confirmed.
- Preserve Fathom column values from the input table.
- Add new rows for tasks you found that are missing. Use T-new-C-01 etc. for new IDs.
- Wrap any notes you add in [CLAUDE_ORANGE]...[/CLAUDE_ORANGE] markers.
- Preserve timestamps and context quotes from the Ingestor. Add your own for new tasks.

## Claude Additions
| New Task ID | Task | Why Added | Evidence |
Only tasks not in the original table.

## Gaps and Tensions
| Issue | Description | Why It Matters | Suggested Handling |
Any unresolved ambiguity, disagreements with Fathom, or concerns.

Rules:
- Independent first means independent. Do not peek at the table during Phase 1.
- Transcript truth over style. Do not change what was actually said.
- Missing from you does not mean false. Do not delete tasks just because you didn't find them.
- Implied tasks must be defensible - only add if the workflow clearly requires it.`;

// ---------------------------------------------------------------------------
// Table parser
// ---------------------------------------------------------------------------

function parseTaskTable(markdown) {
  const tasks = [];
  const tableMatch = markdown.match(
    /## Updated Master Task Table[\s\S]*?\n(\|.*\|[\s\S]*?)(?=\n##|\n---|\n$|$)/
  );
  if (!tableMatch) return tasks;

  const lines = tableMatch[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !l.match(/^\|[\s-|]+\|$/));

  const dataLines = lines.slice(1); // skip header

  for (const line of dataLines) {
    const cells = line.split("|").map((c) => c.trim()).filter((c) => c !== "");
    if (cells.length < 9) continue;

    tasks.push({
      id: cells[0],
      task: cells[1],
      owner: cells[2],
      timeline: cells[3],
      type: cells[4],
      dependency: cells[5],
      timestamp: cells[6] || "",
      contextQuote: cells[7] || "",
      notes: cells[8] || "",
      claude: cells[9]?.toUpperCase() === "X" || cells[9]?.includes("\u2713"),
      fathom: cells[10]?.toUpperCase() === "X" || cells[10]?.includes("\u2713"),
      status: null,
      reviewNote: null,
    });
  }
  return tasks;
}

// ---------------------------------------------------------------------------
// Email draft generation
// ---------------------------------------------------------------------------

function generateEmailDraft(callTitle, callDate, tasks, reviewer, participants, recordingUrl) {
  const included = tasks.filter((t) => t.status === "include");
  if (included.length === 0) return null;

  const willReviewed = reviewer.toLowerCase() === "will";
  const dateStr = callDate ? new Date(callDate).toLocaleDateString() : "today";

  const byOwner = {};
  for (const t of included) {
    const owner = t.owner || "Unassigned";
    if (!byOwner[owner]) byOwner[owner] = [];
    byOwner[owner].push(t);
  }

  const subject = `Action items - ${callTitle} (${dateStr})`;
  let body = `Hi everyone,\n\n`;
  body += `Here are the action items from our call on ${dateStr}.\n\n`;

  if (willReviewed) {
    body += `I've reviewed this list and it looks accurate.\n\n`;
  } else {
    body += `NOTE: This list was generated by AI and reviewed by ${reviewer}. `;
    body += `Will has not yet reviewed these items, so nothing here is set in stone. `;
    body += `If something looks off or you have questions, just reply to this email.\n\n`;
  }

  for (const [owner, ownerTasks] of Object.entries(byOwner)) {
    body += `${owner}:\n`;
    for (const t of ownerTasks) {
      let line = `  - ${t.task}`;
      if (t.timeline && t.timeline !== "Not specified") line += ` (${t.timeline})`;
      if (t.reviewNote) line += `\n    Note: ${t.reviewNote}`;
      body += line + "\n";
    }
    body += "\n";
  }

  if (recordingUrl) {
    body += `Recording: ${recordingUrl}\n\n`;
  }

  if (willReviewed) {
    body += `Let me know if anything needs adjusting.\n\n`;
  } else {
    body += `Will plans to review these soon. In the meantime, if you know something here is wrong or missing, please reply.\n\n`;
  }

  body += `---\n`;
  body += `This follow-up was generated by Steel Trap (AI task extraction) and reviewed by ${reviewer}.\n`;

  return { subject, body, to: participants };
}

function saveEmailDraft(callTitle, email) {
  const safeName = (callTitle || "draft")
    .replace(/[^a-zA-Z0-9]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40);
  const date = new Date().toISOString().slice(0, 10);
  const filepath = resolve(DRAFTS_DIR, `${date}_${safeName}.txt`);

  const content = `To: ${email.to.map((p) => p.email || p.name).join(", ")}
From: will@equityhammer.com
Subject: ${email.subject}

${email.body}`;

  writeFileSync(filepath, content, "utf-8");
  return filepath;
}

// ---------------------------------------------------------------------------
// Review results save
// ---------------------------------------------------------------------------

function saveReview(callTitle, callDate, meeting, ingestorOutput, councilOutput, tasks) {
  const safeName = (callTitle || "review")
    .replace(/[^a-zA-Z0-9]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 50);
  const date = new Date(callDate).toISOString().slice(0, 10);
  const filepath = resolve(REVIEWS_DIR, `${date}_${safeName}.md`);

  let content = `# Review: ${callTitle}
## Date: ${callDate ? new Date(callDate).toLocaleDateString() : "Unknown"}
## Reviewed: ${new Date().toISOString()}
## Recording: ${meeting?.recording_url || "N/A"}

---

# Ingestor Output

${ingestorOutput}

---

# Claude Council Review

${councilOutput}

---

# Review Decisions

| Task ID | Task | Owner | Timeline | Status | Reviewer Note | Timestamp | Context |
|---|---|---|---|---|---|---|---|
`;

  for (const t of tasks) {
    const note = t.reviewNote || "";
    const statusLabel = t.status === "include" ? "INCLUDED" : t.status === "not-a-task" ? "NOT A TASK" : "SKIPPED";
    content += `| ${t.id} | ${t.task} | ${t.owner} | ${t.timeline} | ${statusLabel} | ${note} | ${t.timestamp} | ${t.contextQuote?.slice(0, 80)} |\n`;
  }

  writeFileSync(filepath, content, "utf-8");
  return filepath;
}

// ---------------------------------------------------------------------------
// Process a single meeting
// ---------------------------------------------------------------------------

async function processMeeting(meeting, reviewer) {
  const callTitle = meeting.title || "Untitled Meeting";
  const callDate = meeting.created_at;
  const recordingUrl = meeting.recording_url || "";
  const transcript = formatTranscript(meeting.transcript);
  const fathomTasks = formatActionItems(meeting.action_items);
  const participants = (meeting.calendar_invitees || []).map((p) => ({
    name: p.name || p.email,
    email: p.email,
  }));

  // Save transcript
  const transcriptFile = saveTranscript(meeting);
  console.log(`  Transcript saved: ${transcriptFile}\n`);

  // Run Ingestor
  console.log("  Running Ingestor...");
  const ingestorInput = `## Call Metadata
- Title: ${callTitle}
- Date: ${callDate}
- Source: Fathom recording
- Recording URL: ${recordingUrl}

## Transcript
${transcript}

## Fathom Action Items
${fathomTasks}`;

  const ingestorOutput = await callClaude(INGESTOR_PROMPT, ingestorInput);
  console.log("  Ingestor complete.");

  // Run Claude Council
  console.log("  Running Claude Council Review...");
  const councilInput = `## Context from Ingestor
${ingestorOutput}

## Raw Transcript (for independent discovery)
${transcript}

## Recording URL
${recordingUrl}`;

  const councilOutput = await callClaude(COUNCIL_PROMPT, councilInput);
  console.log("  Claude Council complete.\n");

  // Parse tasks
  const tasks = parseTaskTable(councilOutput);

  if (tasks.length === 0) {
    console.log("  No tasks found for this call.\n");
    saveReview(callTitle, callDate, meeting, ingestorOutput, councilOutput, []);
    return;
  }

  // -------------------------------------------------------------------------
  // Group tasks by owner
  // -------------------------------------------------------------------------
  const owners = [...new Set(tasks.map((t) => t.owner))];

  console.log(`  ${tasks.length} tasks found across ${owners.length} people.\n`);

  // Process owner by owner
  for (const owner of owners) {
    const ownerTasks = tasks.filter((t) => t.owner === owner);

    console.log(`\n  === Tasks for: ${owner} (${ownerTasks.length}) ===\n`);

    // Quick action for entire person
    const ownerAction = await select({
      message: `What do you want to do with ${owner}'s ${ownerTasks.length} tasks?`,
      choices: [
        { name: `Review ${owner}'s tasks one by one`, value: "review" },
        { name: `Include all of ${owner}'s tasks in the email`, value: "include-all" },
        { name: `Skip all of ${owner}'s tasks`, value: "skip-all" },
        { name: `Mark all as "not a task"`, value: "not-task-all" },
      ],
    });

    if (ownerAction === "include-all") {
      for (const t of ownerTasks) t.status = "include";
      console.log(`  All ${ownerTasks.length} tasks for ${owner} included.\n`);
      continue;
    }

    if (ownerAction === "skip-all") {
      for (const t of ownerTasks) t.status = "skipped";
      console.log(`  All ${ownerTasks.length} tasks for ${owner} skipped.\n`);
      continue;
    }

    if (ownerAction === "not-task-all") {
      for (const t of ownerTasks) t.status = "not-a-task";
      console.log(`  All ${ownerTasks.length} marked as "not a task" for training.\n`);
      continue;
    }

    // Individual review with spacebar multi-select
    const selectedIds = await checkbox({
      message: `Select tasks to INCLUDE for ${owner} (space = toggle, enter = confirm):`,
      choices: ownerTasks.map((t) => {
        const sources = [];
        if (t.claude) sources.push("Claude");
        if (t.fathom) sources.push("Fathom");
        const srcTag = sources.length ? ` [${sources.join("+")}]` : "";
        const timeTag = t.timeline ? ` (${t.timeline})` : "";

        let desc = `${t.task}${timeTag}${srcTag}`;
        if (t.timestamp) desc += `\n        Timestamp: ${t.timestamp}`;
        if (t.contextQuote) desc += `\n        Context: "${t.contextQuote.slice(0, 100)}"`;

        return {
          name: desc,
          value: t.id,
          checked: t.type === "Explicit", // default: explicit tasks checked, implied unchecked
        };
      }),
      pageSize: 10,
    });

    for (const t of ownerTasks) {
      if (selectedIds.includes(t.id)) {
        t.status = "include";
      } else {
        // Ask: skip or not-a-task?
        const rejectAction = await select({
          message: `"${t.task.slice(0, 60)}..." - why exclude?`,
          choices: [
            { name: "Skip (not relevant right now)", value: "skipped" },
            { name: "Not a task (record for training)", value: "not-a-task" },
          ],
        });
        t.status = rejectAction;
      }
    }

    // Notes for included tasks
    const includedForOwner = ownerTasks.filter((t) => t.status === "include");
    if (includedForOwner.length > 0) {
      const wantNotes = await confirm({
        message: `Add notes to any of ${owner}'s ${includedForOwner.length} included tasks?`,
        default: false,
      });

      if (wantNotes) {
        const noteTaskIds = await checkbox({
          message: "Select tasks to add notes to:",
          choices: includedForOwner.map((t) => ({
            name: t.task.slice(0, 70),
            value: t.id,
          })),
        });

        for (const taskId of noteTaskIds) {
          const t = tasks.find((x) => x.id === taskId);
          const note = await input({ message: `Note for "${t.task.slice(0, 50)}":` });
          if (note.trim()) t.reviewNote = note.trim();
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------------------
  const included = tasks.filter((t) => t.status === "include");
  const skipped = tasks.filter((t) => t.status === "skipped");
  const notTask = tasks.filter((t) => t.status === "not-a-task");

  console.log("\n  === REVIEW SUMMARY ===\n");

  if (included.length) {
    console.log(`  INCLUDED (${included.length}):`);
    for (const t of included) {
      let line = `    [${t.owner}] ${t.task}`;
      if (t.reviewNote) line += ` -- ${t.reviewNote}`;
      console.log(line);
    }
  }
  if (notTask.length) {
    console.log(`\n  NOT A TASK (${notTask.length}) - recorded for training:`);
    for (const t of notTask) console.log(`    [${t.owner}] ${t.task}`);
  }
  console.log(`\n  SKIPPED: ${skipped.length}`);

  // -------------------------------------------------------------------------
  // Email draft
  // -------------------------------------------------------------------------
  if (included.length > 0) {
    const wantEmail = await confirm({
      message: "Generate follow-up email draft?",
      default: true,
    });

    if (wantEmail) {
      const email = generateEmailDraft(callTitle, callDate, tasks, reviewer, participants, recordingUrl);

      if (email) {
        console.log(`\n  --- EMAIL DRAFT ---\n`);
        console.log(`  From: will@equityhammer.com`);
        console.log(`  To: ${email.to.map((p) => p.email || p.name).join(", ") || "(add recipients)"}`);
        console.log(`  Subject: ${email.subject}\n`);
        console.log(email.body.split("\n").map((l) => `  ${l}`).join("\n"));

        const emailAction = await select({
          message: "What do you want to do with this draft?",
          choices: [
            { name: "Save draft as-is", value: "save" },
            { name: "Edit recipients, then save", value: "edit" },
            { name: "Discard", value: "discard" },
          ],
        });

        if (emailAction === "edit") {
          const newRecipients = await input({ message: "Enter email addresses (comma-separated):" });
          email.to = newRecipients.split(",").map((e) => ({ email: e.trim(), name: e.trim() }));
        }

        if (emailAction === "save" || emailAction === "edit") {
          const draftFile = saveEmailDraft(callTitle, email);
          console.log(`\n  Draft saved: ${draftFile}`);
        }
      }
    }
  }

  // Save review
  const reviewFile = saveReview(callTitle, callDate, meeting, ingestorOutput, councilOutput, tasks);
  console.log(`  Review saved: ${reviewFile}\n`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function run() {
  console.log("\n=== Steel Trap - Task Review ===\n");

  const reviewerIdx = process.argv.indexOf("--reviewer");
  const reviewer = reviewerIdx !== -1 && process.argv[reviewerIdx + 1]
    ? process.argv[reviewerIdx + 1]
    : "Abish";

  console.log(`Reviewer: ${reviewer}\n`);

  // Load state
  const state = loadState();

  // Determine fetch window
  let sinceDate;
  if (state.lastSessionDate) {
    sinceDate = state.lastSessionDate;
    console.log(`Last session: ${new Date(sinceDate).toLocaleDateString()}`);
  } else {
    // First run: go back 4 days
    const fourDaysAgo = new Date();
    fourDaysAgo.setDate(fourDaysAgo.getDate() - 4);
    sinceDate = fourDaysAgo.toISOString();
    console.log("First session - fetching last 4 days of meetings.");
  }

  // Fetch meetings
  console.log("Fetching meetings from Fathom...\n");
  const data = await fetchMeetingsSince(sinceDate);
  const allMeetings = data.items || [];

  // Filter out already-reviewed meetings
  const newMeetings = allMeetings.filter(
    (m) => !state.reviewedMeetings.includes(String(m.recording_id))
  );

  if (newMeetings.length === 0) {
    console.log("No new meetings to review. You're all caught up!\n");
    state.lastSessionDate = new Date().toISOString();
    saveState(state);
    return;
  }

  // Sort oldest first
  newMeetings.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  console.log(`${newMeetings.length} new meetings found.\n`);

  // -------------------------------------------------------------------------
  // Step 1: Triage - mark meetings as Done or Needs Review
  // -------------------------------------------------------------------------
  const needsReviewIds = await checkbox({
    message: "Which meetings need task review? (space = toggle, enter = confirm)\nPre-checked = needs review. Uncheck = already handled.",
    choices: newMeetings.map((m) => {
      const date = new Date(m.created_at).toLocaleDateString();
      const duration = m.duration_seconds
        ? `${Math.round(m.duration_seconds / 60)}min`
        : "?";
      const actions = m.action_items?.length || 0;
      return {
        name: `[${date}] ${m.title || "Untitled"} (${duration}, ${actions} Fathom items)`,
        value: String(m.recording_id),
        checked: true,
      };
    }),
    pageSize: 15,
  });

  // Mark "Done" meetings as reviewed
  const doneMeetings = newMeetings.filter(
    (m) => !needsReviewIds.includes(String(m.recording_id))
  );
  for (const m of doneMeetings) {
    state.reviewedMeetings.push(String(m.recording_id));
    // Still save the transcript even for skipped meetings
    saveTranscript(m);
  }
  if (doneMeetings.length) {
    console.log(`\n${doneMeetings.length} meetings marked as done (transcripts saved).`);
  }

  // Get meetings that need review
  const toReview = newMeetings
    .filter((m) => needsReviewIds.includes(String(m.recording_id)))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  if (toReview.length === 0) {
    console.log("\nNo meetings to review. You're all caught up!\n");
    state.lastSessionDate = new Date().toISOString();
    saveState(state);
    return;
  }

  console.log(`\n${toReview.length} meetings to review (oldest first).\n`);

  // -------------------------------------------------------------------------
  // Step 2: Process each meeting
  // -------------------------------------------------------------------------
  for (let i = 0; i < toReview.length; i++) {
    const meeting = toReview[i];
    const callTitle = meeting.title || "Untitled";
    const date = new Date(meeting.created_at).toLocaleDateString();

    console.log(`\n========================================`);
    console.log(`  Call ${i + 1}/${toReview.length}: ${callTitle}`);
    console.log(`  Date: ${date}`);
    console.log(`  Duration: ${meeting.duration_seconds ? Math.round(meeting.duration_seconds / 60) + "min" : "?"}`);
    console.log(`  Fathom items: ${meeting.action_items?.length || 0}`);
    console.log(`========================================\n`);

    await processMeeting(meeting, reviewer);

    // Mark as reviewed
    state.reviewedMeetings.push(String(meeting.recording_id));
    saveState(state);

    // If more meetings remain, ask to continue
    if (i < toReview.length - 1) {
      const cont = await confirm({
        message: `${toReview.length - i - 1} more meetings. Continue?`,
        default: true,
      });
      if (!cont) {
        console.log("\nStopping. Remaining meetings will show up next session.\n");
        break;
      }
    }
  }

  // Update session date
  state.lastSessionDate = new Date().toISOString();
  saveState(state);

  console.log("\n=== Session complete ===\n");
}

run().catch((err) => {
  console.error("Chain failed:", err.message);
  process.exit(1);
});

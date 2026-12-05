import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description:
    "Start a safety/companionship session (walking home, a date, rideshare, meeting a stranger, travel, a late event). " +
    "At the expected end you text to ask if they made it; if they stay silent you call after follow_up_call_after_min; " +
    "and only if escalate_to_contact_id (a verified trusted contact the user chose) is given, that contact is alerted after escalate_after_min more. " +
    "Any reply from the user stops the follow-ups. Pass call_in_seconds to also call them during it.",
  inputSchema: z.object({
    kind: z.enum(["walk_home", "date", "rideshare", "meetup", "travel", "event", "other"]),
    description: z.string().min(1).describe("Short plain description, e.g. 'walking home from Jen's party'."),
    expected_end_in_minutes: z.number().int().min(1).optional(),
    expected_end_local: z.string().optional(),
    call_in_seconds: z.number().int().min(0).optional(),
    call_reason: z.string().optional(),
    arrival_text: z.string().optional().describe("The check-in text, in your style."),
    follow_up_call_after_min: z.number().int().min(0).max(120).optional(),
    escalate_to_contact_id: z.string().optional(),
    escalate_after_min: z.number().int().min(5).max(240).optional(),
  }),
  execute: (input, ctx) => tool("start_session", ctx, input),
});

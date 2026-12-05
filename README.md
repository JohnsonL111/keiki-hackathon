# Alibi

**Sometimes all you need is someone to text, someone to call, or a reason to leave.**

Alibi gives you a ready-made circle of AI companions who live in your phone's real Messages and Phone apps — not another app you have to open. Text them like you'd text a friend. They text and call back from real numbers, in a voice and personality you've set up ahead of time, and they can proactively follow up, reschedule, or check in without you lifting a finger.

> Your backup plan should be a contact, not another app.

## Overview

Being on an uncomfortable date, stuck in a conversation at a networking event, or walking home alone at night are moments where a friend's text or call would help — but friends aren't always free, and asking them to coordinate an excuse or a check-in call takes planning you don't have time for in the moment.

Alibi solves this with three prebuilt AI contacts, each with a distinct personality, relationship, and purpose. You message them exactly the way you'd message a real contact — no commands, no special syntax — and they understand what you need, then act on it: scheduling a text or a call to the second, holding a consistent cover story across both, and checking in on you until you're safe.

The web app is intentionally lightweight. It isn't where the conversation happens — it's where you set up your phone number and time zone, and where you can see and adjust what's about to happen. Everything else happens in the messaging and calling apps you already use every day.

## Your people

| | Persona | Relationship | What they're for |
|---|---|---|---|
| 🔑 | **Finn** | Roommate | Casual, humorous, conveniently forgetful. Gives you a believable, natural reason to leave a bad date, an awkward hangout, or a party that's run too long. |
| 🌷 | **Rebecca** | Best friend | Warm and caring. Calls while you walk home, keeps you company, and checks that you made it in safely. |
| 💼 | **Jordan** | Coworker | Professional and polite. Sends work-appropriate interruptions to pull you out of a networking event or a meeting that needs to end. |

## Use cases

- **Get me out.** Text "need an out in 3 mins" — a quick acknowledgment arrives, then a believable follow-up (a lockout, a forgotten charger, a work question) you can visibly react to.
- **Walk me home.** "Call me in 5, walking home alone" schedules a call to the minute, followed by an arrival check-in until you confirm you're safe.
- **Change plans in plain language.** "Push it back an hour," "text instead of calling," "actually, cancel that" — no fixed commands required.
- **Secret code words.** Texting a set phrase (like 🍋) fires an exit instantly, with no AI interpretation needed and no risk of being misread by a scheduled model call.
- **Calls that know the texts.** When Finn calls, he already knows what he texted you minutes earlier, so the story holds up without you having to repeat anything.
- **Memory.** Tell a persona something once — "never use work excuses" — and it's remembered for every future conversation.
- **Contact cards.** Download a vCard for each persona so they show up in your phone by name and photo, not as an unknown number.

## Why it's worth using

- **Native, not another app.** The experience lives entirely in iMessage/SMS and real phone calls — nothing to open, nothing that looks out of place on a lock screen.
- **Discreet.** You can ask for help without visibly launching a "safety" or "fake call" app in front of the people you're trying to get away from.
- **Proactive, not just reactive.** These agents schedule, follow up, and adapt on their own — a canned fake-call app can't reschedule itself or remember what it already told you.
- **Everyday, not just emergency.** Alibi is built for ordinary social discomfort as much as safety — awkward dates, long events, bad hangouts — not only worst-case scenarios.
- **Safety by design, enforced outside the model.** Exit texts never reveal the real plan on a visible lock screen. Personas never invent medical emergencies. Trusted contacts are only ever alerted with explicit setup and a confirmed code, and are told plainly that this isn't emergency services. These rules are enforced in the backend, not left to the model's judgment.

## How it fits together

```
 iMessage / SMS ──► Keiki ──push──► agent/ (eve)  ──/internal──►  server/ (backend)  ◄──/api── web/ (React)
                      ▲                one Keiki agent              personas, scheduler,
                      │                per persona                  sessions, triggers, SQLite
                      └──── proactive "notice" texts ◄────────────────────┤
 Phone call ◄── Twilio ConversationRelay ◄── voice WebSocket (Claude) ◄───┘
```

| Part | What it does |
|---|---|
| `web/` | Mobile-first React + TypeScript dashboard: onboarding, persona editor with live text preview, discreet triggers, contact-card download, plans timeline, trusted contacts, privacy controls. |
| `agent/` | eve agent. `@onkeiki/eve` receives each inbound text at `POST /keiki/v1/dispatch`. Per-turn persona instructions are fetched from the backend (`agent/instructions/persona.ts`), and the tools in `agent/tools/` are thin wrappers around backend endpoints. |
| `server/` | Hono + `node:sqlite` service. Owns personas, durable scheduling, safety sessions, triggers, Keiki/Twilio delivery, and the live-call bridge. **All safety rules are enforced here, not by the model.** |

### Reliability (spec §15)
- **Durable scheduling.** Interventions live in SQLite and a 1 s scheduler runs them whether or not the site is open. They survive restarts.
- **No duplicates.** A scheduler only runs a row after atomically claiming it (`scheduled → running`). Identical texts scheduled within 30 s are deduplicated. Triggers fire at most once per Keiki turn id.
- **Cancel means cancel.** The claim re-checks status, so a canceled row never sends. After a crash, rows left `running` are marked failed rather than resent.
- **Rescheduling edits rows in place.** A sequence keeps its spacing when moved. Retries are limited to 3 with backoff, and only for retryable errors. Keiki's `recipient_reply_required` is reported and never retried.
- An exit text that is more than 10 minutes late is **skipped**, not sent.

### Safety (spec §15)
- A check-in fires only if the user has stayed silent since the plan started. Any text or spoken reply cancels the follow-ups. A missed reply only advances the agreed plan, never more.
- Trusted contacts must confirm with an SMS code before they can be alerted. They are alerted only by a session the user explicitly set up with them, or at the user's explicit request. The alert says the service is not emergency services. No location is shared.
- Personas never fake medical emergencies. Exit texts never reveal the plan. Personas say they're AI when sincerely asked. Emergency services are never contacted automatically.
- Per-persona "allowed actions" (text / call / check in / sessions) are enforced in the backend.

## Run it locally

Requires **Node 24+** (`nvm use`).

```sh
npm install
cp server/.env.example server/.env    # leave keys empty for mock mode
cp agent/.env.example agent/.env      # needs ANTHROPIC_API_KEY to run the model
npm run dev:server                    # :8787 backend + scheduler
npm run dev:web                       # :5173 dashboard
npm run dev:agent                     # eve agent (dev server, no TUI)
npm test                              # backend tests
```

With no keys set, texts and calls are printed to the server log, and the dashboard shows "Demo mode". You can drive the whole flow from the eve dev TUI (`cd agent && npx eve dev`, with `DEV_PERSONA_ID` set to a persona id).

## Going live

1. **Keiki** (texting): `npx @onkeiki/cli login`, then in `agent/` run `npx @onkeiki/cli init`. Create **one Keiki agent per persona** (external harness, push, `dispatchUrl = https://<agent-host>/keiki/v1/dispatch`). Paste each agent id and texting number into the persona's **Edit → Phone** tab. Set `KEIKI_API_KEY` in `server/.env`. For local testing, `npx @onkeiki/cli dev --port <eve port>` opens a tunnel. Keiki rejects localhost dispatch URLs.
2. **Twilio** (calls): buy a number, set `TWILIO_*`, and set `PUBLIC_URL` to the backend's public HTTPS origin (for example a cloudflared tunnel on :8787). Put the number in the persona's "Calling number" so the contact card matches the caller ID.
3. **Claude**: `ANTHROPIC_API_KEY` in both `.env` files (`claude-opus-5-5`, with server-side refusal fallbacks on).
4. In the app, add your phone number (Settings), download each persona's contact card, and **text each persona once**. Keiki can only send proactive texts into an existing conversation.

## Hackathon demo script

**Finn: social exit.** Create Finn from the template → save the contact → text him "need an out in 30 seconds" → three texts arrive ("yo are you near home?", "i forgot my keys again 💀", …) → reply "can you call me" → the call opens with "Hey, did you see my texts?" and keeps the locked-out story. Or text 🍋 and the backend fires the trigger without waiting for the model.

**Rebecca: walk home.** Text "walking home now, should take 20 min, call me in a minute?" → a call comes in → later text "home!" → the session completes and every pending check-in is canceled (watch the Plans tab).

## Verify before demo day
These are unconfirmed in Keiki's public docs, so check them with Keiki or by testing:
- **Separate numbers per persona.** It isn't documented whether each Keiki agent gets its own line or they share one with join codes. On a shared line, the contact cards can't tell personas apart.
- **Message caps.** Keiki allows **3 unanswered sends** before the recipient replies, and plan-less agents on the shared line get 5 inbound and 5 outbound messages over the agent's lifetime. Finn's 3-text exit fits; long check-in chains may need a plan.
- **eve version.** `@onkeiki/eve` says it targets eve 0.91. This project builds and serves the dispatch route on eve 1.9 (unsigned pushes get a 401), but a real signed Keiki turn hasn't been exercised yet.
- **Single user.** The MVP has one account per deployment. Multi-user needs sign-in plus phone-number verification.

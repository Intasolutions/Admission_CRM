# Plan: Phase 8A foundation, the safe part of WhatsApp messages (owner chose "build the safe foundation now", 18 Dec 2026)

Written for the owner. Phase 8 (WhatsApp and AI) cannot be finished without outside accounts, so this builds **only the part that needs none**:
the switches, the message log, a built-in fake sender, and the first two messages. **Nothing is sent to anyone until Admin switches it on
and a real WhatsApp (Meta) account is connected.** The rest of Phase 8 (telephony recordings, AI scoring, the AI counsellor, WhatsApp Flows,
certificate reading) stays as it was in `docs/roadmap.md`; each of those needs its own provider and your cost approval.

## 1. What you get

| Piece | What it does |
|---|---|
| **Settings > WhatsApp messages** (Admin only, uses the existing "Manage integrations" permission) | One master switch (OFF at the start), a choice of sender (**Practice mode** or **WhatsApp (Meta)**), a switch and the wording for each message, a "send a test" box, and the **message log** |
| **Practice mode** (the built-in fake sender) | Pretends to send. Every message is written to the log with the exact words, but nothing leaves the CRM. This is what the tests use, and what you use to check the wording |
| **Message 1: welcome after a website inquiry** | Thanks the student, names the course and college, and gives the fee summary (total fee and the fee structure from the Catalog) |
| **Message 2: stage update** | When a lead moves to a stage that has "words students see", the student is told that wording |
| **Opt-in** | A student is only messaged if they agreed. The website form gets an **unticked** box "Send me updates on WhatsApp"; staff can tick "The student agreed to WhatsApp messages" on a lead. No tick, no message |
| **The log** | Every message, sent or not, is recorded: who, which message, the words, the sender used, sent / failed / skipped and why. A phone number is hidden from people who may not see contact details |

## 2. Safety rules (built in, each one has a test)

1. **Off by default.** Master switch off, and a new database starts with it off.
2. **Opt-in only.** No agreement, no message (it is logged as "skipped: the student has not agreed").
3. **Secrets never go in the database or on a screen.** The Meta access token and phone-number id are server settings (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`); the screen only says "connected" or "not connected".
4. **A failed message never breaks the CRM.** A lead is still created and a stage still moves if WhatsApp is down; the failure is logged. Messages go out only after the change is saved.
5. **AI and automation never change a stage or money.** (There is no AI in this step.) Messages only talk; they change nothing.
6. **Least data to the vendor.** Only the phone number and the words of the message leave the CRM.
7. **Tests never call the internet.** They use Practice mode, and a stand-in for the Meta call that checks only the shape of the request.

## 3. What I cannot check

The real **WhatsApp (Meta)** sender is written from Meta's published Cloud API. I cannot test it against Meta without your account, so it is
covered only by tests that check the request it would send. Before you switch it on for real: open a Meta business account, get it verified,
create and get approved a message template for each message (Meta only lets a business start a conversation with an approved template),
add the two server settings, press **Send a test** to your own phone, and watch the log.

## 4. Steps (ticked in `docs/PROGRESS.md` as they are written)

- W1 Backend: switches, log, opt-in on leads, the sender (Practice + Meta), the two messages, the API, tests, `docs/permissions.md`
- W2 Screens: the Settings page and its log, the opt-in box on the website form and on the lead, the Integrations card, a browser test
- W3 Finish: operating guide, roadmap and progress, all checks, merge

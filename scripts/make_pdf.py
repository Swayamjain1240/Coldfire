"""Build the Coldfire technical PDF: architecture, system design, full application detail."""
import os
import matplotlib
from PIL import Image as PILImage

from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer,
                                PageBreak, Image, Table, TableStyle, HRFlowable,
                                Preformatted, KeepTogether, CondPageBreak)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, "docs")
os.makedirs(DOCS, exist_ok=True)

# ---------------------------------------------------------------- fonts
TTF = os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data", "fonts", "ttf")


def reg(name, filename):
    pdfmetrics.registerFont(TTFont(name, os.path.join(TTF, filename)))


reg("DejaVu", "DejaVuSans.ttf")
reg("DejaVu-Bold", "DejaVuSans-Bold.ttf")
reg("DejaVu-Italic", "DejaVuSans-Oblique.ttf")
reg("DejaVu-BoldItalic", "DejaVuSans-BoldOblique.ttf")
reg("DejaVuMono", "DejaVuSansMono.ttf")
reg("DejaVuMono-Bold", "DejaVuSansMono-Bold.ttf")
pdfmetrics.registerFontFamily("DejaVu", normal="DejaVu", bold="DejaVu-Bold",
                              italic="DejaVu-Italic", boldItalic="DejaVu-BoldItalic")
pdfmetrics.registerFontFamily("DejaVuMono", normal="DejaVuMono", bold="DejaVuMono-Bold",
                              italic="DejaVuMono", boldItalic="DejaVuMono-Bold")

INK = HexColor("#0f172a")
SUB = HexColor("#334155")
MUTED = HexColor("#64748b")
ACCENT = HexColor("#4338ca")
ACCENT_SOFT = HexColor("#eef2ff")
AMBER = HexColor("#b45309")
AMBER_SOFT = HexColor("#fffbeb")
ROSE = HexColor("#be123c")
GREEN = HexColor("#047857")
RULE = HexColor("#cbd5e1")
PANEL = HexColor("#f8fafc")

PAGE_W, PAGE_H = A4
ML = MR = 18 * mm
MT = 21 * mm
MB = 18 * mm
CW = PAGE_W - ML - MR

# ---------------------------------------------------------------- styles
ST = {
    "body": ParagraphStyle("body", fontName="DejaVu", fontSize=9.8, leading=14.6,
                           textColor=SUB, spaceAfter=6, alignment=4),
    "lead": ParagraphStyle("lead", fontName="DejaVu", fontSize=11, leading=16.8,
                           textColor=INK, spaceAfter=9, alignment=4),
    "h1": ParagraphStyle("h1", fontName="DejaVu-Bold", fontSize=19, leading=23,
                         textColor=INK, spaceBefore=2, spaceAfter=2, keepWithNext=1),
    "h2": ParagraphStyle("h2", fontName="DejaVu-Bold", fontSize=12.2, leading=16,
                         textColor=INK, spaceBefore=12, spaceAfter=4, keepWithNext=1),
    "h3": ParagraphStyle("h3", fontName="DejaVu-Bold", fontSize=10.2, leading=14,
                         textColor=ACCENT, spaceBefore=8, spaceAfter=2, keepWithNext=1),
    "bullet": ParagraphStyle("bullet", fontName="DejaVu", fontSize=9.6, leading=14,
                             textColor=SUB, leftIndent=14, bulletIndent=3,
                             spaceAfter=3, bulletFontName="DejaVu-Bold",
                             bulletFontSize=9.6, bulletColor=ACCENT, alignment=4),
    "cell": ParagraphStyle("cell", fontName="DejaVu", fontSize=8.5, leading=11.6,
                           textColor=SUB),
    "cellb": ParagraphStyle("cellb", fontName="DejaVu-Bold", fontSize=8.5, leading=11.6,
                            textColor=INK),
    "cellhead": ParagraphStyle("cellhead", fontName="DejaVu-Bold", fontSize=8.5,
                               leading=11.4, textColor=colors.white),
    "caption": ParagraphStyle("caption", fontName="DejaVu-Italic", fontSize=8.4,
                              leading=11.5, textColor=MUTED, spaceBefore=4, spaceAfter=10,
                              alignment=1),
    "code": ParagraphStyle("code", fontName="DejaVuMono", fontSize=7.9, leading=10.9,
                           textColor=HexColor("#e2e8f0")),
    "quote": ParagraphStyle("quote", fontName="DejaVu-Italic", fontSize=9.6, leading=14,
                            textColor=INK, leftIndent=10, borderPadding=(6, 6, 6, 6),
                            backColor=ACCENT_SOFT, spaceBefore=4, spaceAfter=8),
    "coverlabel": ParagraphStyle("coverlabel", fontName="DejaVu-Bold", fontSize=9,
                                 leading=12, textColor=ACCENT, spaceAfter=10),
    "covertitle": ParagraphStyle("covertitle", fontName="DejaVu-Bold", fontSize=50,
                                 leading=54, textColor=INK, spaceAfter=4),
    "coversub": ParagraphStyle("coversub", fontName="DejaVu-Bold", fontSize=17.5,
                               leading=23, textColor=ACCENT, spaceAfter=10),
    "covertag": ParagraphStyle("covertag", fontName="DejaVu", fontSize=11.5, leading=17,
                               textColor=SUB, spaceAfter=6),
    "box": ParagraphStyle("box", fontName="DejaVu", fontSize=10, leading=15.5,
                          textColor=INK, spaceAfter=0),
    "meta": ParagraphStyle("meta", fontName="DejaVu", fontSize=9, leading=13,
                           textColor=SUB),
    "metab": ParagraphStyle("metab", fontName="DejaVu-Bold", fontSize=9, leading=13,
                            textColor=INK),
}


# ---------------------------------------------------------------- helpers
def H1(num, title):
    return [CondPageBreak(170), Spacer(1, 16),
            Paragraph(f'<font color="#4338ca">{num}</font>&nbsp;&nbsp;{title}', ST["h1"]),
            HRFlowable(width="100%", thickness=1.4, color=ACCENT, spaceBefore=5,
                       spaceAfter=12)]


def H2(text):
    return Paragraph(text, ST["h2"])


def H3(text):
    return Paragraph(text, ST["h3"])


class _IterParagraph(Paragraph):
    """A paragraph that can be used as flowable or list: both s += P(...) and s += [P(...)] work."""

    def __iter__(self):
        yield self


def P(text, style="body"):
    return _IterParagraph(text, ST[style])


def UL(items):
    return [Paragraph(t, ST["bullet"], bulletText="•") for t in items]


def OL(items):
    out = []
    for i, t in enumerate(items, 1):
        out.append(Paragraph(t, ST["bullet"], bulletText=f"{i}."))
    return out


def CODE(text):
    pre = Preformatted(text.strip("\n"), ST["code"])
    t = Table([[pre]], colWidths=[CW])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), HexColor("#0f172a")),
        ("LEFTPADDING", (0, 0), (-1, -1), 11),
        ("RIGHTPADDING", (0, 0), (-1, -1), 11),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    return [Spacer(1, 2), t, Spacer(1, 9)]


def T(rows, widths, head=True, zebra=True, fs=None):
    data = []
    for r, row in enumerate(rows):
        out = []
        for c in row:
            if isinstance(c, str):
                sty = "cellhead" if (head and r == 0) else "cell"
                out.append(Paragraph(c, ST[sty]))
            else:
                out.append(c)
        data.append(out)
    tot = sum(widths)
    widths = [w / tot * CW for w in widths]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0, hAlign="LEFT")
    cmds = [
        ("GRID", (0, 0), (-1, -1), 0.5, RULE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    if head:
        cmds += [("BACKGROUND", (0, 0), (-1, 0), ACCENT),
                 ("LINEBELOW", (0, 0), (-1, 0), 0.8, ACCENT)]
    if zebra:
        start = 1 if head else 0
        for i in range(start, len(rows)):
            if (i - start) % 2 == 1:
                cmds.append(("BACKGROUND", (0, i), (-1, i), PANEL))
    t.setStyle(TableStyle(cmds))
    return [Spacer(1, 2), t, Spacer(1, 10)]


def CALLOUT(title, text, color=ACCENT, bg=ACCENT_SOFT):
    inner = Paragraph(f'<b>{title}</b><br/>{text}', ST["box"])
    t = Table([[inner]], colWidths=[CW])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), bg),
        ("LINEBEFORE", (0, 0), (0, -1), 3, color),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, -1), 9),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
    ]))
    return [Spacer(1, 2), t, Spacer(1, 10)]


def PIC(path, caption):
    iw, ih = PILImage.open(path).size
    w = CW
    h = w * ih / iw
    img = Image(path, width=w, height=h)
    return [KeepTogether([img, Paragraph(caption, ST["caption"])])]


# ---------------------------------------------------------------- page decorations
def on_cover(c, doc):
    c.saveState()
    c.setFillColor(ACCENT)
    c.rect(0, PAGE_H - 14 * mm, PAGE_W, 14 * mm, stroke=0, fill=1)
    c.setFillColor(INK)
    c.rect(0, 0, 8 * mm, PAGE_H - 14 * mm, stroke=0, fill=1)
    c.setFillColor(HexColor("#a5b4fc"))
    c.setFont("DejaVu-Bold", 8.4)
    c.drawString(ML, PAGE_H - 8.7 * mm, "TECHNICAL DESIGN DOCUMENT")
    c.drawRightString(PAGE_W - MR, PAGE_H - 8.7 * mm, "v1.0  ·  December 2026")
    c.setFillColor(MUTED)
    c.setFont("DejaVu", 8)
    c.drawString(ML, 11 * mm, "Coldfire  ·  Architecture, System Design and Application Detail")
    c.drawRightString(PAGE_W - MR, 11 * mm, "Prepared for Swayam Jain")
    c.restoreState()


def on_page(c, doc):
    c.saveState()
    c.setStrokeColor(RULE)
    c.setLineWidth(0.6)
    c.line(ML, PAGE_H - 15.5 * mm, PAGE_W - MR, PAGE_H - 15.5 * mm)
    c.setFillColor(MUTED)
    c.setFont("DejaVu", 7.8)
    c.drawString(ML, PAGE_H - 12.6 * mm, "Coldfire  ·  Architecture, System Design and Application Detail")
    c.drawRightString(PAGE_W - MR, PAGE_H - 12.6 * mm, f"Page {c.getPageNumber() - 1}")
    c.line(ML, 13.5 * mm, PAGE_W - MR, 13.5 * mm)
    c.drawString(ML, 9.6 * mm, "Coldfire  ·  Technical Design v1.0")
    c.drawRightString(PAGE_W - MR, 9.6 * mm, "Confidential  ·  build-ready specification")
    c.restoreState()


# ---------------------------------------------------------------- cover
def cover_story():
    s = [
        Spacer(1, 34 * mm),
        Paragraph("ARCHITECTURE   ·   SYSTEM DESIGN   ·   APPLICATION DETAIL", ST["coverlabel"]),
        Paragraph("Coldfire", ST["covertitle"]),
        Paragraph("Technical Design and<br/>Build Specification", ST["coversub"]),
        Spacer(1, 4 * mm),
        Paragraph("Bulk personalized outreach with a live dashboard.", ST["covertag"]),
        Spacer(1, 6 * mm),
    ]
    box_txt = ("<b>What it does.</b> Drop 1000+ email addresses and your resume. "
               "Coldfire writes one personal mail per contact, sends it slowly and safely, "
               "and shows the truth on one dashboard: sent, delivered, opened, replied, bounced.")
    box = Table([[Paragraph(box_txt, ST["box"])]], colWidths=[CW])
    box.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), ACCENT_SOFT),
        ("LINEBEFORE", (0, 0), (0, -1), 4, ACCENT),
        ("LEFTPADDING", (0, 0), (-1, -1), 14),
        ("RIGHTPADDING", (0, 0), (-1, -1), 14),
        ("TOPPADDING", (0, 0), (-1, -1), 12),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
    ]))
    s += [box, Spacer(1, 12 * mm)]
    meta = [
        ["Document", "Architecture, system design and full application detail"],
        ["Version / date", "1.0  ·  December 2026"],
        ["Status", "Design complete - ready for Week 1 build"],
        ["Stack", "Next.js  ·  Postgres  ·  Redis + BullMQ  ·  Node worker  ·  Email API (Resend / Postmark / SES)"],
        ["Author", "Swayam Jain  ·  Software Developer and AI Engineer"],
    ]
    s += T(meta, [30, 170], head=False, zebra=True)
    s += [Spacer(1, 6 * mm), Paragraph("INSIDE THIS DOCUMENT", ST["coverlabel"])]
    toc = [
        ["1", "Overview", "What we build and the rules the system never breaks"],
        ["2", "Architecture", "Components, data stores, external services, why this shape"],
        ["3", "System design", "Data model, state machine, request flows, limits, security, deliverability"],
        ["4", "Application detail", "Screens, features, API, folders, stack, env, build plan, tests"],
        ["A", "Appendix", "Sample mail, event timeline, status map"],
    ]
    s += T(toc, [12, 45, 143], head=False, zebra=True)
    s += [Spacer(1, 8 * mm)]
    return s


# ---------------------------------------------------------------- sections
def section_overview():
    s = H1("1", "Overview")
    s += [P("Coldfire is a web application and a background engine. A user drops a list of "
            "email addresses and one sender profile (resume, intro, project, tone). The system "
            "writes one unique short mail per contact, holds it for the user to approve, then "
            "sends it at a safe pace. A live dashboard reports what happened to every mail.", "lead")]
    s += [P("The hard part of this product is not the text generation. The hard part is "
            "deliverability: mail must reach the inbox, not the spam folder, and the sending "
            "domain must stay healthy. Coldfire treats the safety rules as core features, "
            "not as settings.")]

    s += [H2("1.1  The problem")]
    s += [P("Manual job outreach does not scale. Copy-pasting the same mail to 1000 HR addresses "
            "gives poor results: the mail looks like spam, it lands in spam, the domain gets "
            "blocked, and the sender has no idea what happened. Coldfire fixes all four: each "
            "mail is personal, sending is slow and throttled, the domain is protected, and "
            "every event is visible.")]

    s += [H2("1.2  What we build - three parts")]
    s += T([
        ["Part", "Contains", "Responsibility"],
        ["<b>The app</b><br/>Next.js", "8 screens and REST API", "Takes input, shows previews, "
         "shows the dashboard. Reads state. Never sends mail."],
        ["<b>The worker</b><br/>Node process", "Queue consumers, scheduler, sender, reply poller",
         "Does slow and risky work: AI calls, throttling, sending, event writing."],
        ["<b>The data</b><br/>Postgres + Redis", "Tables (truth) and queues/counters (speed)",
         "Postgres is the single source of truth. Redis coordinates jobs and rate limits."],
    ], [26, 44, 120])

    s += [H2("1.3  The six promises (design rules)")]
    s += CALLOUT("These rules never break.",
                 "1. One person, one mail. Every mail is written for one contact.<br/>"
                 "2. One mail, one send. A retry never sends the same mail twice.<br/>"
                 "3. Slow is safe. Daily caps, random gaps, one mail per domain per minute.<br/>"
                 "4. Stop means stop. A reply, an opt-out or a block stops all future mail.<br/>"
                 "5. Only true facts. The AI rewrites what the user gave. It never adds experience.<br/>"
                 "6. The dashboard reads truth. It shows events that really happened, never guesses.")
    return s


def section_architecture():
    s = H1("2", "Architecture")
    s += PIC(os.path.join(DOCS, "coldfire_architecture.png"),
             "Figure 1 - Coldfire system architecture. The browser talks to the API. The API writes "
             "state to Postgres and jobs to Redis. The worker does the slow work and talks to the AI "
             "model, the email provider and the user's inbox.")
    s += [H2("2.1  Components")]
    s += T([
        ["Component", "Job", "Talks to"],
        ["<b>Browser / Next.js UI</b>", "Shows 8 screens. Uploads resume and CSV. Polls or "
         "subscribes for live status. Never holds provider keys.", "API only"],
        ["<b>Next.js API routes</b>", "Auth, validation, import, generate trigger, approve, launch, "
         "pause, webhook receive. Writes state. Never sends mail.", "Postgres, Redis, Provider webhook"],
        ["<b>Postgres</b>", "Single source of truth: users, profiles, campaigns, contacts, messages, "
         "events, suppression list, mailboxes.", "API, worker, webhook"],
        ["<b>Redis + BullMQ</b>", "Job queues (generate, send, follow-up), retries with backoff, "
         "rate-limit counters with expiry, campaign lock.", "API, worker"],
        ["<b>Worker (Node)</b>", "Cleans lists, calls the AI model, schedules sends, enforces limits, "
         "calls the mailer adapter, polls IMAP, writes events and status.", "Redis, Postgres, AI, provider, IMAP"],
        ["<b>Mailer adapter</b>", "One interface over Resend / Postmark / SES. Adds idempotency key, "
         "verifies webhook signatures. Provider can be swapped by config.", "Provider"],
        ["<b>Webhook endpoint</b>", "<i>POST /api/webhooks/mail</i> - receives delivered, opened, "
         "bounced, complained. Verifies signature, adds event, updates status, checks thresholds.",
         "Provider, Postgres, Redis"],
        ["<b>IMAP poller</b>", "Reads the user's mailbox every 3 minutes. Finds replies, matches "
         "them to a contact, classifies them, stops follow-ups.", "IMAP, Postgres, AI"],
        ["<b>AI model</b>", "Writes the mail body and subject from profile plus contact facts. "
         "Output is structured JSON, then checked.", "Worker"],
    ], [34, 96, 60])

    s += [H2("2.2  Data stores")]
    s += [P("<b>Postgres tables.</b> users, sender_profiles, campaigns, contacts, messages, events, "
            "suppression_list, mailboxes. Full columns are in section 3.2.")]
    s += [P("<b>Redis keys.</b> The worker uses small atomic keys. They expire on their own, so a "
            "crash cannot leave a permanent block.")]
    s += CODE("""
q:generate            BullMQ queue  - one job: write one mail for one contact
q:send                BullMQ queue  - one job: send one approved mail
q:followup            BullMQ queue  - delayed 4-day follow-up check
rl:day:{campaign}:{date}     daily counter (max = campaign.daily_limit)
rl:domain:{domain}           per-domain lock (1 mail per 60 s)
rl:mailbox:{id}:{hour}       per-mailbox hourly cap
lock:campaign:{id}           pause / launch lock
""")
    s += [P("Every Redis value is a speed helper. If Redis is lost, nothing is lost that matters: "
            "the truth is always in Postgres. The worker can rebuild counters from events.")]

    s += [H2("2.3  Why this shape")]
    s += UL([
        "<b>Web and worker are separate.</b> The web app answers in milliseconds. AI calls, "
        "sends and IMAP reads take seconds to minutes. Slow work must never block a browser.",
        "<b>The queue is the buffer.</b> 1000 generate jobs arrive at once. The queue keeps them "
        "in order and retries the ones that fail. The database does not get hammered.",
        "<b>The worker is safe to restart.</b> A job that dies goes back to the queue. The "
        "idempotency key makes sure the provider does not send the same mail twice.",
        "<b>Sending lives in one adapter.</b> Swapping Resend for SES is a config change, not a "
        "rewrite. This also keeps provider keys out of the web app.",
        "<b>Events are append-only.</b> The dashboard is a simple read over messages and events. "
        "No hidden state, no guesswork, full audit trail.",
    ])

    s += [H2("2.4  External services")]
    s += T([
        ["Service", "Why we use it", "Requirement"],
        ["<b>AI model API</b>", "Write one unique mail per contact from profile + facts.", "Structured JSON output, low temperature, per-call timeout"],
        ["<b>Email provider</b><br/>Resend, Postmark or SES", "Actually deliver mail. Returns a provider id and delivery events.",
         "API key, sender domain, webhook URL, idempotency support"],
        ["<b>IMAP access</b> to the sender mailbox", "Read replies and stop follow-ups.", "App password or OAuth, read-only scope"],
        ["<b>DNS records</b><br/>SPF, DKIM, DMARC", "Prove to inbox providers that mail really comes from this domain.",
         "3 records on the sending domain, checked before launch"],
        ["<b>Object storage</b> (S3-compatible)", "Store resume PDFs privately.", "Private bucket, signed short-lived links"],
    ], [38, 80, 72])
    return s


def section_system_design():
    s = H1("3", "System design")
    s += [H2("3.1  User flow - end to end")]
    s += PIC(os.path.join(DOCS, "coldfire_workflow.png"),
             "Figure 2 - Coldfire application workflow. Top row: what the user does in the app. "
             "Second row: the background pipeline. Bottom bar: the database of record.")
    s += [P("The flow has 8 numbered steps. Steps 1-4 happen in the app and wait for the user. "
            "Steps 5-8 run in the background. The user can pause or stop at any time.")]
    s += OL([
        "<b>Profile setup.</b> The user uploads a resume and writes intro, best project, links, tone and length. Saved once.",
        "<b>Paste list.</b> Emails are pasted or a CSV is uploaded. Email is required; name, company, role, job link are optional.",
        "<b>Clean list.</b> The API removes duplicates, bad formats, role-only noise and suppressed addresses. A small report shows what was removed and why.",
        "<b>Preview and approve.</b> The worker writes one mail per contact (step 2 of the app story). The user edits, regenerates or approves all.",
        "<b>Queue and throttle.</b> Approved mails wait in the queue. Limits: daily cap, random gap, one per domain per minute, per-mailbox hourly cap.",
        "<b>Send worker.</b> Each mail is claimed once, sent with an idempotency key, and marked sent.",
        "<b>Provider to HR inbox.</b> The provider signs and delivers the mail. It calls our webhook for delivered, opened, bounced and complaint events.",
        "<b>Dashboard and replies.</b> Counts and per-recipient timeline update live. Replies are detected by IMAP, classified, and follow-ups are cancelled.",
    ])

    s += [H2("3.2  Data model")]
    s += [P("Eight tables in Postgres. Every foreign key is indexed. Money-like safety data "
            "(suppression and events) is append-only.")]
    s += CODE("""
users(id, email UNIQUE, password_hash, created_at)

sender_profiles(user_id PK FK, full_name, role, resume_url,
                intro, best_project, links_json, tone, length, updated_at)

campaigns(id PK, user_id FK, name, subject_template,
          daily_limit INT DEFAULT 25, gap_min_s INT DEFAULT 120,
          gap_max_s INT DEFAULT 300, start_hour INT DEFAULT 9,
          send_days TEXT, status, created_at)

contacts(id PK, campaign_id FK, email, name, company, role, job_link,
         clean_status, suppressed BOOL DEFAULT false)

messages(id PK, campaign_id FK, contact_id FK, subject, body,
         status, provider_id, idempotency_key UNIQUE,
         scheduled_at, sent_at, created_at, updated_at)

events(id PK, message_id FK, type, at, meta_json)

suppression_list(email PK, reason, created_at)

mailboxes(id PK, user_id FK, address, provider, daily_used, warmup_day)
""")
    s += T([
        ["Table", "Important rule"],
        ["messages", "status is the only control field. idempotency_key is UNIQUE. provider_id is "
         "NULL until the provider accepts the mail."],
        ["events", "Insert only. Never update. Each row is one real thing that happened."],
        ["suppression_list", "Checked before every send. One row blocks an address in all campaigns."],
        ["contacts", "suppressed = true can be set by the cleaner, by a reply, or by a bounce."],
    ], [34, 156])

    s += [H2("3.3  Message state machine")]
    s += CODE("""
MAIN PATH
  DRAFT --approve--> APPROVED --schedule--> QUEUED --claim--> SENDING
  SENDING --provider accepts--> SENT --delivered--> DELIVERED --open--> OPENED
  SENT / DELIVERED / OPENED --reply found--> REPLIED   (cancels every follow-up)

SIDE EXITS (from QUEUED or SENDING; all are final)
  --pause / opt-out / cap reached--> STOPPED   (user stopped it, or address opted out)
  --hard bounce / spam complaint---> BOUNCED   (address is added to the suppression list)
  --retries exhausted--------------> FAILED    (provider kept refusing, or temp errors)
""")
    s += UL([
        "<b>Forward only.</b> A mail never goes back to an earlier status.",
        "<b>One claim.</b> QUEUED to SENDING is a single SQL update with a condition. Two workers "
        "cannot claim the same mail.",
        "<b>Every change writes an event.</b> The timeline on the dashboard is built from events.",
        "<b>REPLIED cancels every pending follow-up</b> for that contact.",
        "<b>BOUNCED (hard)</b> and <b>STOPPED</b> are final. The address goes to the suppression list.",
    ])

    s += [H2("3.4  Request flows")]
    s += [H3("A  Import")]
    s += P("POST /api/campaigns/:id/import. The cleaner runs in-process and fast. No AI, no queue. "
           "It returns the clean report: found, duplicates, bad format, blocked, ready.")
    s += CODE("""
rules in core/clean.ts
  - trim + lowercase email, check strict format
  - drop duplicates inside the upload and across campaigns
  - drop role-only addresses if the user turns that option on
  - drop any address present in suppression_list
  - store company from CSV, or derive domain from email (user choice)
result -> insert contacts -> return counts per reason
""")

    s += [H3("B  Generate (AI personalization)")]
    s += P("POST /api/campaigns/:id/generate enqueues one job per ready contact. The worker "
           "runs jobs with a small concurrency, writes a draft message, and saves it. The UI "
           "watches message rows for status = draft.")
    s += CODE("""
worker job: generateMail(campaignId, contactId)
  profile = load sender_profile + campaign settings
  facts   = company pages or job link (short fetch, cached per domain)
  prompt  = system rules + profile + facts + output JSON schema
  mail    = await ai.write(prompt)            # subject, body, usedFacts
  check   = core/checks(mail, profile, facts) # rules below
  if not check.ok -> repair once -> if still bad -> mark needs_review
  insert message (status = draft)
""")
    s += P("<b>Checks after writing:</b> no invented facts (every claim must map to profile or "
           "fetched facts), correct name and company spelling, no banned claims (years, salary, "
           "visa), length inside the limit, and not near-identical to another draft. A similarity "
           "key (hash of body with names removed) blocks copy-paste batches.")

    s += [H3("C  Approve")]
    s += P("PATCH /api/messages/:id/approve sets status to approved. Edit before approve is "
           "allowed and logged. Approve all is one bulk update over the drafts of a campaign.")

    s += [H3("D  Launch and schedule")]
    s += P("POST /api/campaigns/:id/launch runs the gate checks first: DNS records pass, at "
           "least one mailbox connected, list non-empty, all drafts reviewed. Then it sets the "
           "campaign active and the scheduler picks due contacts.")
    s += CODE("""
scheduler tick (every 30 s, per active campaign)
  if campaign paused or lock held: skip
  if redis day counter >= daily_limit: skip
  if local time outside send_days or before start_hour: skip
  if gap timer not elapsed: skip
  pick next approved message ordered by id
  compute scheduled_at = now + random(gap_min_s, gap_max_s)
  push job: send(messageId) with delay
""")

    s += [H3("E  Send worker (the most important code in the system)")]
    s += CODE("""
job: send(messageId)
  1. atomic claim:
       UPDATE messages SET status='sending', updated_at=now()
       WHERE id=$1 AND status IN ('queued','approved','scheduled')
       RETURNING *
     if 0 rows -> stop. Someone already claimed it.
  2. if contact suppressed -> status='stopped'; stop
  3. domain lock:  SET rl:domain:{domain} 1 NX EX 60
     if not set -> requeue with delay 60 s
  4. provider call:
       mailer.send({ to, subject, body, resume, idempotencyKey: message.idempotency_key })
  5. on success: UPDATE messages SET provider_id=$pid, status='sent', sent_at=now()
  6. on 4xx permanent error: status='failed', event failed
  7. on 429 / 5xx: retry with backoff 5 min, 30 min, 2 h, then failed
""")
    s += CALLOUT("Why idempotency matters.",
                 "If the worker crashes after the provider accepted the mail but before the "
                 "database update, the job runs again. The provider sees the same idempotency "
                 "key and does not send a second mail. This one rule saves the sender's "
                 "domain and the user's trust.", color=AMBER, bg=AMBER_SOFT)

    s += [H3("F  Delivery events (webhook)")]
    s += P("The provider calls POST /api/webhooks/mail. We verify the signature with the "
           "webhook secret, find the message by provider_id, insert an event, and update status.")
    s += CODE("""
on webhook(event)
  if signature invalid -> 401
  msg = messages.byProviderId(event.message_id)
  insert into events (msg.id, event.type, now(), event.meta)
  delivered  -> status = delivered (only from sent)
  opened     -> status = opened   (only from delivered or opened)
  bounced    -> status = bounced; if hard: suppress(email)
  complained -> status = stopped;  suppress(email)
  then check campaign health:
    bounce_rate  = bounced / sent     > 0.02 -> pause campaign + event campaign_paused
    complaint    = complained / sent  > 0.001 -> pause campaign
    notify user  -> banner on dashboard with the reason
""")

    s += [H3("G  Reply handling")]
    s += P("An IMAP poller reads the sender's mailbox every 3 minutes. A new mail from a known "
           "contact email is a reply.")
    s += UL([
        "Match the From address to contacts. Ignore unknown senders.",
        "Insert event replied, set message status replied.",
        "Cancel every pending follow-up job for that contact.",
        "Send the reply text to the AI with a small label schema: interview, rejection, "
        "more_info, auto_reply, unclear. Store on the message.",
        "Auto-replies do not cancel follow-ups. Unclear replies go to a human review list.",
    ])

    s += [H3("H  Follow-up chain")]
    s += P("When a mail is sent, one delayed check is queued for 4 days later. At that time the "
           "worker looks at the message. If the status is delivered or opened and no reply "
           "exists, it enqueues exactly one short follow-up. Then it stops. Maximum two mails "
           "per contact, ever.")

    s += [H2("3.5  Rate limits and throttling")]
    s += T([
        ["Limit", "Default", "Why"],
        ["Daily cap per campaign", "25 mails (user can change 10-100 during warm-up)",
         "New domains get flagged above a certain volume per day."],
        ["Random gap between mails", "120-300 seconds",
         "A fixed interval looks like a machine. Random looks like a human."],
        ["Per recipient domain", "1 mail / 60 s",
         "Five mails to one company in one minute gets a spam complaint."],
        ["Per mailbox per hour", "30 mails",
         "Protects the mailbox reputation and the provider account."],
        ["Warm-up schedule", "Day 1: 10, then +10-20 per day up to target",
         "A fresh domain must earn trust before sending volume."],
        ["Bounce auto-pause", "> 2% of sent",
         "High bounce rate is the fastest way to a blocked domain."],
        ["Complaint auto-pause", "> 0.1% of sent",
         "One complaint per 1000 mails is the industry red line."],
    ], [46, 70, 74])
    s += P("<b>How the counters work.</b> The counter is in Redis with an expiry. A send "
           "increments the day key. If the value passes the cap, the job is delayed to the next "
           "allowed window, not dropped. The provider's own 429 is treated as a soft error and "
           "uses the same backoff.")

    s += [H2("3.6  Failure and retry policy")]
    s += T([
        ["Failure", "What happens", "Result"],
        ["Provider 429 (rate limit)", "Requeue with 5 min, 30 min, 2 h backoff", "Sent later"],
        ["Provider 5xx or timeout", "Same backoff", "Sent later, then failed"],
        ["Soft bounce (mailbox full, temporary)", "One retry after 24 h", "Then failed"],
        ["Hard bounce (no such user)", "No retry. Suppress the address.", "Bounced, final"],
        ["Spam complaint", "Suppress. Pause campaign. Banner for the user.", "Stopped, final"],
        ["AI call fails or gives bad JSON", "Two retries, then one repair pass", "needs_review"],
        ["Worker crash mid-send", "Queue re-delivers job. Atomic claim + key prevent a double send.", "At most one mail"],
        ["Webhook missed", "Hourly reconcile job asks the provider for recent events", "No lost events"],
        ["IMAP down", "Poll skips the round and retries next round", "No lost reply"],
        ["Redis down", "Worker stops claiming jobs. API still reads and writes Postgres.", "Safe pause, no data loss"],
    ], [42, 98, 50])

    s += [H2("3.7  Security and privacy")]
    s += UL([
        "<b>Session.</b> HTTP-only cookie, signed. Password hash with argon2id (or bcrypt cost 12).",
        "<b>Ownership checks.</b> Every query includes user_id. A user can never read another user's "
        "campaign, contacts or events.",
        "<b>Secrets live in env only.</b> Provider key, AI key, IMAP password, webhook secret and "
        "database URL are never in the browser and never in the repo.",
        "<b>Webhook signature.</b> Verify on every call. Reject unsigned requests.",
        "<b>Resume privacy.</b> Private bucket, short-lived signed links, no public URL.",
        "<b>Minimum data.</b> Store only email, name, company, role and link. Never store HR "
        "personal data beyond the list itself.",
        "<b>Deletion.</b> Delete campaign removes contacts and bodies. Deleting an account "
        "removes everything and adds addresses to a local-only do-not-contact list before removal.",
        "<b>Audit log.</b> Approvals, edits, launches, pauses and suppressions are all events.",
        "<b>User throttle.</b> API rate limit per user so one account cannot flood the service.",
    ])

    s += [H2("3.8  Deliverability requirements")]
    s += [P("These are launch gates. If a gate fails, the Launch button stays disabled and the "
            "app shows exactly what is missing.")]
    s += T([
        ["Gate", "Requirement", "Where it is checked"],
        ["Sending domain", "A real domain, not a free mailbox. A subdomain like mail.mydomain.com is best.",
         "Profile setup screen"],
        ["SPF record", "Lists the provider as an allowed sender.", "DNS check before launch"],
        ["DKIM record", "Provider signs every mail. Record must resolve.", "DNS check before launch"],
        ["DMARC record", "At least p=none with a reporting address, p=quarantine later.", "DNS check before launch"],
        ["From address", "A real name and a working address like swayam@mydomain.com.", "Campaign settings"],
        ["Warm-up", "Day 1 starts at 10 mails. Daily cap rises only when bounce is under 2%.", "Scheduler"],
        ["Mail shape", "Plain text + simple HTML. No images, no tracking pixel in the first weeks. One PDF under 1 MB.", "Checks before send"],
        ["Links", "At most two. No URL shorteners.", "Checks before send"],
        ["List hygiene", "Duplicates, invalid formats and suppressed addresses are always removed.", "Cleaner"],
        ["Legal footer", "Real postal address and a working opt-out line in every mail.", "Template layer"],
    ], [30, 110, 50])

    s += [H2("3.9  Legal and consent - in simple words")]
    s += UL([
        "Business outreach to work addresses is allowed in most countries, but the mail must be "
        "honest: real sender name, real reply address, true subject line.",
        "Every mail needs a working opt-out and a real postal address (required by US CAN-SPAM, "
        "and a good practice everywhere).",
        "An opt-out must be honoured fast. Stop the address in the suppression list immediately, "
        "in every campaign.",
        "Do not buy scraped lists. Sources should be public job posts, company sites or the "
        "user's own collected business contacts.",
        "Keep a simple privacy note: what we store, why, how to delete it.",
    ])

    s += [H2("3.10  Scale - what changes later")]
    s += T([
        ["Stage", "Volume", "Change"],
        ["MVP", "1 mailbox, up to 100 mails/day", "One worker, one queue. As designed here."],
        ["Growth", "5 mailboxes, 1-5k mails/day", "Multi-mailbox rotation; partition worker queues "
         "by mailbox; provider with dedicated IP."],
        ["Scale", "50k+ mails/day, many users", "Queue per tenant, read replicas for the dashboard, "
         "events partitioned by month, archived old campaigns, batch provider calls."],
    ], [26, 48, 116])
    return s


def section_app_detail():
    s = H1("4", "Application detail")
    s += [H2("4.1  The 8 screens")]
    s += T([
        ["#", "Screen", "User does", "App does"],
        ["1", "<b>Sign up / Log in</b>", "Email + password or Google login.",
         "Creates session cookie. No email sending yet."],
        ["2", "<b>Sender profile</b>", "Uploads resume PDF, writes intro, best project, links, "
         "tone and length.", "Stores profile and resume in private storage. Marks profile ready."],
        ["3", "<b>New campaign</b>", "Names the campaign, pastes emails or uploads CSV, maps "
         "columns.", "Parses rows, validates email column, previews first 5 rows."],
        ["4", "<b>Clean report</b>", "Reads the report and confirms.",
         "Runs the cleaner. Shows found / duplicate / bad format / blocked / ready with reasons."],
        ["5", "<b>Preview and approve</b>", "Reads mail cards, edits, regenerates one, approves all.",
         "Enqueues generation jobs. Runs the checks. Saves drafts."],
        ["6", "<b>Schedule and safety</b>", "Sets daily cap, gap, start hour and days. Fixes DNS.",
         "Checks DNS records and mailbox. Enables Launch only when gates pass."],
        ["7", "<b>Dashboard</b>", "Watches counts and the recipient table. Pauses or stops.",
         "Reads messages and events. Shows a live timeline per recipient and health banner."],
        ["8", "<b>Replies</b>", "Reviews classified replies. Turns follow-ups off for one person.",
         "IMAP poller writes events, labels replies, cancels follow-ups, shows what needs a human."],
    ], [8, 34, 76, 72])

    s += [H2("4.2  Features - MVP and later")]
    s += T([
        ["Area", "MVP (build now)", "Later"],
        ["List", "Paste or CSV, clean report, suppression list", "Google Sheets sync, Chrome "
         "extension to collect job posts"],
        ["Writing", "One profile, AI mail per contact with checks, edit, regenerate", "Multiple "
         "profiles per role, A/B subject test, ATS keyword score against job description"],
        ["Sending", "One provider adapter, limits, warm-up, retries, idempotency", "Multi-mailbox "
         "rotation, sending windows per timezone, provider failover"],
        ["Tracking", "Webhook events, live timeline, bounce auto-pause", "Reply inbox, "
         "open-rate trends, domain health score"],
        ["Replies", "IMAP poller + labels + follow-up stop", "AI draft replies for the user"],
        ["Team", "One user", "Shared campaigns with roles and approval chain"],
    ], [24, 82, 84])

    s += [H2("4.3  API endpoints (MVP)")]
    s += CODE("""
POST   /api/auth/signup | login | logout
GET    /api/me                                   profile + plan
PUT    /api/profile                              resume, intro, tone, length
POST   /api/resume                               upload PDF -> private URL
POST   /api/campaigns                            create
GET    /api/campaigns/:id                        status + counts
POST   /api/campaigns/:id/import                 paste or CSV -> clean report
POST   /api/campaigns/:id/generate               enqueue one job per contact
PATCH  /api/messages/:id                         edit subject or body
PATCH  /api/messages/:id/approve                 approve one   (approve-all = bulk)
POST   /api/campaigns/:id/launch                 gate checks, then active
POST   /api/campaigns/:id/pause | resume | stop
GET    /api/campaigns/:id/events?after=...       live timeline polling
GET    /api/campaigns/:id/replies                classified replies
POST   /api/webhooks/mail                        provider events (signature verified)
GET    /api/domains/:domain/check                SPF, DKIM, DMARC status
""")

    s += [H2("4.4  Folder structure")]
    s += CODE("""
coldfire/
  apps/
    web/                      Next.js app (App Router)
      app/                    pages: campaigns, review, dashboard, replies
      app/api/                REST route handlers
      components/             mail card, timeline, banner, charts
    worker/                   Node process (started separately)
      src/index.ts            queue consumers + scheduler loop
      src/jobs/generate.ts    AI personalization job
      src/jobs/send.ts        claim + throttle + provider call
      src/jobs/followup.ts    delayed follow-up check
      src/poller/imap.ts      reply reader
  packages/
    db/                       schema, migrations, typed queries
    core/                     clean.ts, prompt.ts, checks.ts, state.ts, limits.ts
    mailer/                   provider adapters (resend.ts, postmark.ts, ses.ts)
  docs/                       this PDF and the two figures
""")

    s += [H2("4.5  Tech stack")]
    s += T([
        ["Layer", "Choice", "Why"],
        ["Frontend + API", "Next.js (App Router), TypeScript, Tailwind", "One repo, one deploy, "
         "fast screens, typed API."],
        ["Database", "Postgres + Drizzle ORM", "Relational truth, strong constraints, simple "
         "transactions for the atomic claim."],
        ["Queue", "Redis + BullMQ", "Delayed jobs, retries with backoff, repeatable scheduler."],
        ["Worker", "Node + TypeScript", "Same language and shared core code as the web app."],
        ["Email", "Resend or Postmark (SES later)", "Webhooks, idempotency keys, good inbox "
         "rate, easy DKIM setup."],
        ["Replies", "imapflow (read-only)", "Plain IMAP works with Gmail app passwords and "
         "custom mailboxes."],
        ["AI", "Chat completion with JSON schema", "One call per mail; temperature 0.4 for "
         "natural tone without drift."],
        ["Files", "S3-compatible private bucket", "Resume PDFs with signed URLs."],
    ], [30, 60, 100])

    s += [H2("4.6  Environment variables")]
    s += CODE("""
DATABASE_URL=postgres://...
REDIS_URL=redis://...
APP_URL=https://app.coldfire.dev
SESSION_SECRET=...

MAIL_PROVIDER=resend            # resend | postmark | ses
MAIL_API_KEY=...
MAIL_FROM="Swayam <swayam@mail.mydomain.com>"
MAIL_WEBHOOK_SECRET=...
MAIL_TEST_MODE=true             # redirect all mail to TEST_INBOX during dev
TEST_INBOX=you@test-inbox.dev

IMAP_HOST=imap.gmail.com
IMAP_USER=swayam@mail.mydomain.com
IMAP_PASS=...                   # app password, read-only

AI_API_KEY=...
AI_MODEL=...

S3_ENDPOINT=...  S3_BUCKET=...  S3_KEY=...  S3_SECRET=...
""")

    s += [H2("4.7  Build plan - 2 weeks")]
    s += T([
        ["Day", "Deliverable", "Done when"],
        ["1", "Repo, Next.js app, Postgres schema, migrations", "Tables exist, health check passes"],
        ["2", "Auth, profile setup, resume upload", "User can log in and save a profile"],
        ["3", "Campaign create, CSV paste, cleaner + clean report", "Upload 50 test rows, report matches manual count"],
        ["4", "Queue, worker skeleton, provider adapter, test inbox", "One test mail lands in test inbox"],
        ["5", "Send worker: atomic claim, idempotency, limits, suppression", "Two workers on one job send once"],
        ["6", "Webhook endpoint + events + status updates", "Provider test event shows in events table"],
        ["7", "Dashboard: counts, recipient table, timeline, pause/stop", "Live dashboard shows real events"],
        ["8", "AI personalization job + prompt + checks", "10 drafts are unique and factual"],
        ["9", "Preview/approve screen, edit, regenerate", "User can edit one and approve all"],
        ["10", "Launch gate: DNS check, schedule, warm-up cap", "Launch blocked until DNS passes"],
        ["11", "IMAP poller, reply labels, follow-up cancel", "Reply from test mailbox stops follow-up"],
        ["12", "Health banner, bounce auto-pause, report card", "Fake bounce events pause the campaign"],
        ["13", "Hardening: rate limits, error states, empty states", "No unhandled 500 in logs"],
        ["14", "Seed demo data, walkthrough, handoff notes", "Full demo runs start to finish"],
    ], [18, 84, 88])

    s += [H2("4.8  Testing plan")]
    s += T([
        ["Test", "Type", "Covers"],
        ["cleaner unit tests", "Unit", "dupes, bad format, role addresses, suppressed"],
        ["state machine unit tests", "Unit", "illegal transitions rejected"],
        ["checks unit tests", "Unit", "fake facts, wrong name, length, similarity"],
        ["send worker integration", "Integration", "atomic claim, idempotency, backoff, suppression"],
        ["fake mailer + webhook", "Integration", "events, status escalation, bounce auto-pause"],
        ["rate limit test", "Integration", "daily cap, per-domain lock, random gap"],
        ["end-to-end on test inbox", "E2E", "profile -> import -> approve -> send -> event -> dashboard"],
        ["warm-up gate test", "E2E", "day 1 cap enforced; bounce over 2% pauses campaign"],
    ], [44, 30, 116])
    s += [P("<b>Test rule.</b> All test mail goes to our own test inbox. Never to a real HR. "
            "Test mode rewrites every recipient to TEST_INBOX, and the provider key is a test key.")]

    s += [H2("4.9  Success metrics")]
    s += UL([
        "<b>Delivery rate</b> above 98% of sent.",
        "<b>Bounce rate</b> below 2% (auto-pause threshold).",
        "<b>Reply rate</b> is the main number the user cares about.",
        "<b>Approval time</b> below 5 minutes for 50 drafts (good UX signal).",
        "<b>Time to first send</b> below 10 minutes for a new user.",
    ])
    return s


def section_appendix():
    s = H1("A", "Appendix")
    s += [H2("A.1  Sample mail (short, personal, factual)")]
    s += CODE("""
Subject: Backend intern - quick intro

Hi Priya,

I saw the Backend Intern role on Zomato's careers page.

I am Swayam, a final-year CS student. I built a queue service in
Node.js that cut mail delivery time by 40% for 5,000 users, and I
have done two backend internships.

Resume is attached. Happy to share more if it looks useful.

Swayam
github.com/swayam  ·  +91-XXXXXXXXXX
""")
    s += [P("Five lines of body. One link. One PDF. No images, no tracking pixel in the first "
            "weeks. Every fact comes from the user's profile.")]

    s += [H2("A.2  Sample event timeline (what the dashboard shows for one contact)")]
    s += T([
        ["Time", "Event", "Meaning"],
        ["09:02:10", "queued", "Scheduler picked this mail"],
        ["09:02:11", "sending", "Worker claimed it (only one worker can)"],
        ["09:02:13", "sent", "Provider accepted it, provider_id saved"],
        ["09:02:14", "delivered", "Recipient server accepted the mail"],
        ["11:40:02", "opened", "Provider recorded an open"],
        ["12:10:44", "replied", "IMAP poller found a reply. Follow-up cancelled."],
        ["12:10:45", "label: interview", "AI classified the reply"],
    ], [26, 44, 120])

    s += [H2("A.3  Status map - quick reference")]
    s += T([
        ["Status", "Set by", "Next possible status", "Follow-up?"],
        ["draft", "AI writer", "approved, needs_review", "no"],
        ["approved", "User", "queued, stopped", "no"],
        ["queued", "Scheduler", "sending, stopped", "no"],
        ["sending", "Worker claim", "sent, failed", "no"],
        ["sent", "Provider accept", "delivered, bounced, failed", "yes, after 4 days"],
        ["delivered", "Webhook", "opened, replied, bounced", "yes, after 4 days"],
        ["opened", "Webhook", "replied", "yes, after 4 days"],
        ["replied", "IMAP poller", "final", "cancelled"],
        ["bounced / failed / stopped", "Webhook, worker, user", "final", "no"],
    ], [38, 40, 72, 40])

    s += CALLOUT("Build order in one line",
                 "Boring half first: import, queue, worker, send limits, webhook, dashboard. "
                 "Smart half second: AI writing, checks, replies, follow-ups. "
                 "A perfect mail in the spam folder is a failed mail.", color=GREEN,
                 bg=HexColor("#ecfdf5"))
    return s


# ---------------------------------------------------------------- build
def main():
    out = os.path.join(DOCS, "Coldfire_Architecture_and_System_Design.pdf")
    doc = BaseDocTemplate(out, pagesize=A4, leftMargin=ML, rightMargin=MR, topMargin=MT,
                          bottomMargin=MB, title="Coldfire - Architecture, System Design and Application Detail",
                          author="Swayam Jain", subject="Coldfire technical design v1.0")
    cover_frame = Frame(ML, 18 * mm, CW, PAGE_H - 14 * mm - 18 * mm - 18 * mm, id="cover",
                        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    body_frame = Frame(ML, MB, CW, PAGE_H - MT - MB, id="body",
                       leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    doc.addPageTemplates([
        PageTemplate(id="cover", frames=[cover_frame], onPage=on_cover),
        PageTemplate(id="body", frames=[body_frame], onPage=on_page),
    ])

    from reportlab.platypus.doctemplate import NextPageTemplate as NPT
    story = []
    story.append(NPT("cover"))
    story += cover_story()
    story.append(NPT("body"))
    story.append(PageBreak())
    story += section_overview()
    story += section_architecture()
    story += section_system_design()
    story += section_app_detail()
    story += section_appendix()

    doc.build(story)
    print(out)


if __name__ == "__main__":
    main()

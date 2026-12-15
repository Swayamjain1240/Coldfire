"""Draw the Coldfire workflow and architecture diagrams (PNG)."""
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch, Circle

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs")
os.makedirs(OUT, exist_ok=True)

INK = "#0f172a"
SUB = "#334155"
MUTED = "#64748b"
BG = "#f8fafc"

IND = ("#4338ca", "#eef2ff")
AMB = ("#b45309", "#fffbeb")
ROS = ("#be123c", "#fff1f2")
EMR = ("#047857", "#ecfdf5")
SLT = ("#475569", "#e2e8f0")
BLU = ("#0369a1", "#e0f2fe")
VIO = ("#6d28d9", "#f5f3ff")


def canvas_16x9(title, subtitle):
    fig = plt.figure(figsize=(16, 9), dpi=135)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 56.25)
    ax.set_aspect("equal")
    ax.axis("off")
    fig.patch.set_facecolor(BG)
    ax.set_facecolor(BG)
    ax.text(3.5, 54.0, title, fontsize=25, fontweight="bold", color=INK, va="center")
    ax.text(3.6, 51.4, subtitle, fontsize=10.8, color=MUTED, va="center")
    return fig, ax


def rbox(ax, cx, cy, w, h, edge, fill, lw=1.8, r=1.5, z=2):
    p = FancyBboxPatch((cx - w / 2, cy - h / 2), w, h,
                       boxstyle=f"round,pad=0,rounding_size={r}",
                       linewidth=lw, edgecolor=edge, facecolor=fill, zorder=z)
    ax.add_patch(p)


def badge(ax, x, y, n, color):
    ax.add_patch(Circle((x, y), 1.5, facecolor=color, edgecolor="white", linewidth=1.2, zorder=4))
    ax.text(x, y - 0.05, str(n), ha="center", va="center", color="white",
            fontsize=12.5, fontweight="bold", zorder=5)


def arrow(ax, p1, p2, color=MUTED, lw=2.0, style="-|>", ls="-", rad=0.0, z=3):
    a = FancyArrowPatch(p1, p2, arrowstyle=style, mutation_scale=19, linewidth=lw,
                        color=color, linestyle=ls, zorder=z, shrinkA=0, shrinkB=0,
                        connectionstyle=f"arc3,rad={rad}")
    ax.add_patch(a)


def poly_arrow(ax, pts, color=MUTED, lw=2.0):
    xs = [p[0] for p in pts[:-1]]
    ys = [p[1] for p in pts[:-1]]
    ax.plot(xs, ys, color=color, lw=lw, zorder=3, solid_capstyle="round")
    arrow(ax, pts[-2], pts[-1], color=color, lw=lw)


def label(ax, x, y, text, fs=8.8, color=MUTED, rot=0, bold=False):
    ax.text(x, y, text, fontsize=fs, color=color, ha="center", va="center",
            rotation=rot, zorder=6, fontweight="bold" if bold else "normal",
            bbox=dict(boxstyle="round,pad=0.28", fc=BG, ec="none", alpha=0.95))


# ---------------------------------------------------------------- WORKFLOW
def workflow():
    fig, ax = canvas_16x9(
        "Coldfire — Application Workflow",
        "Drop a list and a resume. The app writes one personal mail per contact, sends slowly and safely, and shows live results.",
    )

    W, H = 20.5, 11.0
    row1, row2 = 41.5, 21.5
    xs = [13, 36, 59, 82]

    ax.text(3.0, 49.7, "USER APP   ·   Next.js screens (what the user sees)",
            fontsize=9.6, fontweight="bold", color=IND[0], va="center")
    ax.text(3.0, 29.7, "SEND PIPELINE   ·   background worker + queue",
            fontsize=9.6, fontweight="bold", color=AMB[0], va="center")

    steps1 = [
        ("Profile setup", "Resume PDF · 1-line intro\nBest project · tone · length", IND),
        ("Paste list", "1000+ emails or CSV upload\nname · company · role (optional)", IND),
        ("Clean list", "Remove duplicates, bad format,\nblocked and unsubscribed", IND),
        ("Preview and approve", "AI wrote 1 mail per person\nEdit · regenerate · approve all", IND),
    ]
    steps2 = [
        ("Queue and throttle", "25 mails / day · random gap\nmax 1 per domain / minute", AMB),
        ("Send worker", "One mail, one key: never 2x\nRetry with backoff", AMB),
        ("Provider to HR inbox", "Resend / Postmark / SES\nSPF · DKIM · DMARC checked", ROS),
        ("Dashboard and replies", "Sent · opened · replied · bounced\nAuto-pause if bounce > 2%", EMR),
    ]

    for i, (t, b, col) in enumerate(steps1):
        cx, cy = xs[i], row1
        rbox(ax, cx, cy, W, H, col[0], col[1])
        badge(ax, cx - W / 2 + 2.3, cy + H / 2 - 2.3, i + 1, col[0])
        ax.text(cx - W / 2 + 4.6, cy + H / 2 - 2.35, t, fontsize=12.6, fontweight="bold",
                color=INK, va="center", ha="left", zorder=5)
        ax.text(cx, cy - 1.8, b, fontsize=9.4, color=SUB, ha="center", va="center",
                linespacing=1.5, zorder=5)

    order2 = [3, 2, 1, 0]
    for j, idx in enumerate(order2):
        t, b, col = steps2[idx]
        cx, cy = xs[j], row2
        rbox(ax, cx, cy, W, H, col[0], col[1])
        badge(ax, cx - W / 2 + 2.3, cy + H / 2 - 2.3, idx + 5, col[0])
        ax.text(cx - W / 2 + 4.6, cy + H / 2 - 2.35, t, fontsize=12.6, fontweight="bold",
                color=INK, va="center", ha="left", zorder=5)
        ax.text(cx, cy - 1.8, b, fontsize=9.4, color=SUB, ha="center", va="center",
                linespacing=1.5, zorder=5)

    # arrows row 1
    for i in range(3):
        arrow(ax, (xs[i] + W / 2 + 0.4, row1), (xs[i + 1] - W / 2 - 0.4, row1))
    # connector 4 -> 5
    poly_arrow(ax, [(xs[3] + W / 2 + 0.4, row1), (96.8, row1), (96.8, row2),
                    (xs[0] + W / 2 + 0.4, row2)])
    # arrows row 2 (right to left)
    for j in range(3):
        arrow(ax, (xs[j] - W / 2 - 0.4, row2), (xs[j + 1] + W / 2 + 0.4, row2))

    # data truth bar
    rbox(ax, 50, 7.1, 96, 6.6, SLT[0], SLT[1])
    ax.text(50, 8.55, "POSTGRES  —  SOURCE OF TRUTH", fontsize=10.2, fontweight="bold",
            color=INK, ha="center", va="center", zorder=5)
    ax.text(50, 5.85,
            "Provider webhooks write delivered / opened / bounced.   IMAP poller finds replies, "
            "classifies them (interview · reject · more info) and stops follow-ups.",
            fontsize=9.2, color=SUB, ha="center", va="center", zorder=5)

    # step 7 -> bar
    arrow(ax, (xs[2], row2 - H / 2 - 0.3), (xs[2], 10.6), color=ROS[0])
    label(ax, xs[2] + 0.4, 13.6, "delivery events + replies", color=ROS[0])
    # bar -> step 8
    arrow(ax, (xs[3], 10.6), (xs[3], row2 - H / 2 - 0.3), color=EMR[0])
    label(ax, xs[3] + 0.4, 13.6, "dashboard reads state", color=EMR[0])

    ax.text(50, 1.9,
            "Every send is idempotent: a retry never sends twice.   Every change is logged as an event.   "
            "The dashboard only reads state - it never sends.",
            fontsize=9.2, color=MUTED, ha="center", va="center", style="italic")

    path = os.path.join(OUT, "coldfire_workflow.png")
    fig.savefig(path, dpi=135, facecolor=BG)
    plt.close(fig)
    return path


# ---------------------------------------------------------------- ARCHITECTURE
def architecture():
    fig, ax = canvas_16x9(
        "Coldfire — System Architecture",
        "Two processes, one database: the web app answers fast; the worker does slow and risky work; Postgres keeps the truth.",
    )

    def node(cx, cy, w, h, title, sub, col, ts=12.5, bs=9.1, body_dy=None):
        rbox(ax, cx, cy, w, h, col[0], col[1])
        ax.text(cx, cy + h / 2 - 2.55, title, fontsize=ts, fontweight="bold", color=INK,
                ha="center", va="center", zorder=5)
        dy = body_dy if body_dy is not None else -(h / 2 - 3.4)
        ax.text(cx, cy + dy, sub, fontsize=bs, color=SUB, ha="center", va="center",
                linespacing=1.5, zorder=5)

    # row 1
    node(11, 43, 22, 9.5, "Browser", "Next.js UI · 8 screens\nreview · dashboard · replies", VIO)
    node(37, 43, 22, 9.5, "Next.js API", "REST · auth · validation\nnever sends mail itself", IND)
    node(77, 43, 27, 10.5, "Postgres", "users · profiles · campaigns · contacts\nmessages · events · suppression · mailboxes", BLU, bs=8.6)

    # row 2
    node(20, 24.5, 19, 11, "Redis + BullMQ", "job queues\nrate counters · locks", AMB, bs=8.8)
    node(55, 24.5, 31, 12.5, "Worker  (Node process)", "cleaner · AI writer · scheduler · throttler\nsender · reply poller · event writer", AMB, bs=8.9)

    # row 3
    node(11.5, 8.2, 21, 9.2, "AI model", "writes mail body (JSON)\nno invented facts", EMR)
    node(37, 8.2, 21, 9.2, "Email provider", "Resend · Postmark · SES\nDKIM signed, idempotent", ROS)
    node(63.5, 8.2, 21, 9.2, "HR inbox", "1000+ recipients\nreads, opens, replies", ROS)
    node(88.5, 8.2, 20, 9.2, "IMAP inbox", "your mailbox\nreceives replies", SLT)

    # arrows
    arrow(ax, (22.3, 43), (25.7, 43), style="<|-|>")
    label(ax, 24.0, 45.0, "HTTPS", color=SUB)
    arrow(ax, (48.3, 43), (63.3, 43), color=BLU[0])
    label(ax, 56.0, 45.0, "SQL: read / write state", color=BLU[0])

    arrow(ax, (31.0, 38.0), (23.0, 30.4))
    label(ax, 24.0, 35.6, "enqueue jobs")

    arrow(ax, (29.9, 24.5), (39.3, 24.5), style="<|-|>")
    label(ax, 34.6, 22.3, "jobs / results")

    arrow(ax, (63.0, 30.8), (71.5, 38.0), color=BLU[0])
    label(ax, 70.6, 33.0, "state + events", color=BLU[0])

    arrow(ax, (44.5, 18.1), (16.5, 12.9), color=EMR[0])
    label(ax, 26.5, 16.0, "prompt", color=EMR[0])

    arrow(ax, (51.0, 18.1), (41.0, 12.9), color=ROS[0])
    label(ax, 50.2, 16.2, "send via adapter", color=ROS[0])

    arrow(ax, (47.6, 8.2), (52.9, 8.2), color=ROS[0])
    label(ax, 50.2, 10.2, "SMTP / API", color=ROS[0])

    arrow(ax, (74.1, 8.2), (78.4, 8.2), color=SLT[0])
    label(ax, 76.2, 10.2, "reply", color=SLT[0])

    arrow(ax, (88.5, 12.9), (68.2, 19.0), color=SLT[0])
    label(ax, 81.5, 15.0, "reply poller", color=SLT[0])

    # webhook line provider -> API
    poly_arrow(ax, [(35.5, 12.9), (35.5, 38.2)], color=VIO[0], lw=1.8)
    label(ax, 33.2, 26.5, "webhook events", fs=8.4, color=VIO[0], rot=90)

    ax.text(50, 1.9,
            "Postgres is the only source of truth.  The web app never sends mail.  The worker is safe to restart: "
            "jobs are retried and every send carries an idempotency key.",
            fontsize=9.2, color=MUTED, ha="center", va="center", style="italic")

    path = os.path.join(OUT, "coldfire_architecture.png")
    fig.savefig(path, dpi=135, facecolor=BG)
    plt.close(fig)
    return path


if __name__ == "__main__":
    print(workflow())
    print(architecture())

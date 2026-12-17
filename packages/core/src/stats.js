// Send stats for the dashboard. Pure function over message status counts.

export function computeSendStats(statusCounts = {}, complaintCount = 0) {
  const count = (name) => Math.max(0, Math.trunc(Number(statusCounts?.[name]) || 0));
  const queued = count("QUEUED") + count("SENDING");
  const replied = count("REPLIED");
  const opened = count("OPENED") + replied;
  const delivered = count("DELIVERED") + count("OPENED") + replied;
  const bounced = count("BOUNCED");
  const failed = count("FAILED");
  const sent = count("SENT") + delivered + bounced;
  const complained = Math.max(0, Math.trunc(Number(complaintCount) || 0));

  const rate = (part, total) => (total > 0 ? part / total : 0);

  return {
    queued,
    sent,
    delivered,
    opened,
    replied,
    bounced,
    failed,
    complained,
    openRate: rate(opened, sent),
    bounceRate: rate(bounced, sent),
    complaintRate: rate(complained, sent),
  };
}

// Turn a Prisma groupBy result into { STATUS: count }.
export function statusCountsFromGroups(groups = []) {
  const counts = {};
  for (const row of groups) {
    if (row?.status) counts[row.status] = Number(row?._count?._all ?? 0);
  }
  return counts;
}

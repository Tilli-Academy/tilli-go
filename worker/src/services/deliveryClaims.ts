import prisma from '../config/prisma';

/**
 * Recoverable email delivery.
 *
 * Before sending, a worker CLAIMS the email with one conditional UPDATE. The claim
 * records who it is for and when it was taken. It is granted only if:
 *   - the email hasn't been sent to that person yet,
 *   - the task is still in the right state AND still assigned to that person,
 *   - nobody else holds a live claim (a claim older than LEASE_MS is treated as
 *     abandoned: the worker that took it crashed).
 * The email is recorded as sent only after the provider accepted it, and only by the
 * worker that still holds the claim. A failed send releases the claim.
 *
 * Guarantee: at-least-once with duplicate suppression. A worker crash after the
 * provider accepted the email but before the database update is saved can still
 * lead to one repeat after the lease. No database design can rule that out with an
 * external email provider; the window is a few milliseconds.
 */
export const LEASE_MS = 5 * 60 * 1000;
// Prisma stores timestamps without a time zone as UTC. Keep raw SQL on that convention.
const LEASE_SECONDS = LEASE_MS / 1000;

/** Thrown when a live claim is held by another worker: BullMQ retries the job later. */
export class ClaimBusyError extends Error {
  constructor(what: string) {
    super(`${what} is being sent by another worker right now - will retry`);
    this.name = 'ClaimBusyError';
  }
}

// ── Start-time alert (task_alerts row) ──────────────────────────────────────

/** Returns the claim time (the claim's identity) or null if the claim was refused. */
export async function claimStartAlert(taskId: string, ownerId: string, to: string): Promise<Date | null> {
  await prisma.taskAlert.createMany({ data: [{ taskId, status: 'SENDING', recipient: to }], skipDuplicates: true });
  const rows = await prisma.$queryRaw<Array<{ claimed_at: Date }>>`
    UPDATE task_alerts a
       SET claim_user_id = ${ownerId}, claimed_at = (now() AT TIME ZONE 'UTC'), status = 'SENDING', recipient = ${to}, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE a.task_id = ${taskId}
       AND NOT (${ownerId} = ANY(a.notified_user_ids))
       AND a.status <> 'ACKNOWLEDGED'
       AND (a.claim_user_id IS NULL OR a.claimed_at < (now() AT TIME ZONE 'UTC') - make_interval(secs => ${LEASE_SECONDS}))
       AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = a.task_id AND t.assigned_user_id = ${ownerId} AND t.status = 'Triggered')
    RETURNING a.claimed_at`;
  return rows[0]?.claimed_at ?? null;
}

/** Why a start-alert claim was refused: decides between "skip" and "retry later". */
export async function whyStartAlertRefused(taskId: string, ownerId: string): Promise<'already_alerted' | 'owner_changed' | 'busy'> {
  const [alert, task] = await Promise.all([
    prisma.taskAlert.findUnique({ where: { taskId }, select: { status: true, notifiedUserIds: true } }),
    prisma.task.findUnique({ where: { id: taskId }, select: { status: true, assignedUserId: true } }),
  ]);
  if (alert && (alert.notifiedUserIds.includes(ownerId) || alert.status === 'ACKNOWLEDGED')) return 'already_alerted';
  if (!task || task.status !== 'Triggered' || task.assignedUserId !== ownerId) return 'owner_changed';
  return 'busy';
}

/** Record the send. Only the worker still holding the claim can do this. */
export async function completeStartAlert(taskId: string, ownerId: string, claimedAt: Date, data: { messageId: string; attempts: number }): Promise<boolean> {
  const n = await prisma.$executeRaw`
    UPDATE task_alerts
       SET notified_user_ids = array_append(notified_user_ids, ${ownerId}),
           status = 'SENT', sent_at = (now() AT TIME ZONE 'UTC'), message_id = ${data.messageId}, attempts = ${data.attempts},
           last_error = NULL, claim_user_id = NULL, claimed_at = NULL, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE task_id = ${taskId} AND claim_user_id = ${ownerId} AND claimed_at = CAST(${claimedAt.toISOString()} AS timestamp)`;
  return n === 1;
}

/** Give the claim back (send failed or the owner changed) so a retry can take it. */
export async function releaseStartAlert(taskId: string, ownerId: string, claimedAt: Date): Promise<void> {
  await prisma.$executeRaw`
    UPDATE task_alerts SET claim_user_id = NULL, claimed_at = NULL, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE task_id = ${taskId} AND claim_user_id = ${ownerId} AND claimed_at = CAST(${claimedAt.toISOString()} AS timestamp)`;
}

// ── Completion email (columns on tasks) ─────────────────────────────────────

export async function claimCompletion(taskId: string, ownerId: string): Promise<Date | null> {
  const now = new Date();
  const res = await prisma.task.updateMany({
    where: {
      id: taskId,
      status: 'Acknowledged',
      assignedUserId: ownerId,
      completionEmailSentAt: null,
      OR: [{ completionEmailStatus: null }, { completionEmailStatus: { not: 'FAILED' } }],
      AND: [{ OR: [{ completionEmailClaimedAt: null }, { completionEmailClaimedAt: { lt: new Date(now.getTime() - LEASE_MS) } }] }],
    },
    data: { completionEmailStatus: 'SENDING', completionEmailClaimedAt: now },
  });
  return res.count === 1 ? now : null;
}

export async function whyCompletionRefused(taskId: string, ownerId: string): Promise<'already_sent' | 'owner_changed' | 'busy'> {
  const t = await prisma.task.findUnique({
    where: { id: taskId },
    select: { status: true, assignedUserId: true, completionEmailSentAt: true, completionEmailStatus: true },
  });
  if (!t || t.completionEmailSentAt || t.completionEmailStatus === 'FAILED') return 'already_sent';
  if (t.status !== 'Acknowledged' || t.assignedUserId !== ownerId) return 'owner_changed';
  return 'busy';
}

export async function completeCompletion(taskId: string, claimedAt: Date): Promise<boolean> {
  const res = await prisma.task.updateMany({
    where: { id: taskId, completionEmailClaimedAt: claimedAt },
    data: { completionEmailStatus: 'SENT', completionEmailSentAt: new Date(), completionEmailClaimedAt: null },
  });
  return res.count === 1;
}

/** Release after a failed send; on the last attempt the email is marked FAILED (no more automatic sends). */
export async function releaseCompletion(taskId: string, claimedAt: Date, final: boolean): Promise<void> {
  await prisma.task.updateMany({
    where: { id: taskId, completionEmailClaimedAt: claimedAt },
    data: { completionEmailStatus: final ? 'FAILED' : null, completionEmailClaimedAt: null },
  });
}

/** Re-check just before handing the email to the provider. */
export async function stillOwnedBy(taskId: string, ownerId: string, status: string): Promise<boolean> {
  const t = await prisma.task.findUnique({ where: { id: taskId }, select: { status: true, assignedUserId: true } });
  return !!t && t.status === status && t.assignedUserId === ownerId;
}

// ── Release Management notices for a task with no owner (task_alerts row) ───
// The notice ("due but no owner") and its one reminder use the same claim columns,
// with a marker instead of a user id. Same guarantees as above.

export type ManagerNotice = 'notice' | 'reminder';
const MARKER: Record<ManagerNotice, string> = { notice: 'release-manager:no-owner', reminder: 'release-manager:reminder' };

/**
 * Notice: granted while Release Management hasn't been told (status not NO_OWNER).
 * Reminder: granted after the notice, while no reminder has been sent.
 * Both only while the task is still waiting with no owner.
 */
export async function claimManagerNotice(taskId: string, which: ManagerNotice, recipient: string): Promise<Date | null> {
  if (which === 'notice') {
    await prisma.taskAlert.createMany({ data: [{ taskId, status: 'SENDING', recipient }], skipDuplicates: true });
  }
  const marker = MARKER[which];
  const rows = await prisma.$queryRaw<Array<{ claimed_at: Date }>>`
    UPDATE task_alerts a
       SET claim_user_id = ${marker}, claimed_at = (now() AT TIME ZONE 'UTC'), updated_at = (now() AT TIME ZONE 'UTC')
     WHERE a.task_id = ${taskId}
       AND (${which} = 'notice' AND a.status <> 'NO_OWNER'
            OR ${which} = 'reminder' AND a.status = 'NO_OWNER' AND a.reminder_sent_at IS NULL)
       AND (a.claim_user_id IS NULL OR a.claimed_at < (now() AT TIME ZONE 'UTC') - make_interval(secs => ${LEASE_SECONDS}))
       AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = a.task_id AND t.assigned_user_id IS NULL AND t.status IN ('Pending', 'Triggered'))
    RETURNING a.claimed_at`;
  return rows[0]?.claimed_at ?? null;
}

export async function whyManagerNoticeRefused(taskId: string, which: ManagerNotice): Promise<'already_sent' | 'owner_assigned' | 'busy'> {
  const [alert, task] = await Promise.all([
    prisma.taskAlert.findUnique({ where: { taskId }, select: { status: true, reminderSentAt: true } }),
    prisma.task.findUnique({ where: { id: taskId }, select: { status: true, assignedUserId: true } }),
  ]);
  if (!task || task.assignedUserId || !['Pending', 'Triggered'].includes(task.status)) return 'owner_assigned';
  if (which === 'notice' && alert?.status === 'NO_OWNER') return 'already_sent';
  if (which === 'reminder' && (alert?.status !== 'NO_OWNER' || alert.reminderSentAt)) return 'already_sent';
  return 'busy';
}

export type ManagerNoticeOutcome = 'recorded' | 'owner_assigned' | 'task_no_longer_eligible' | 'claim_lost';

/**
 * Record the notice / reminder as sent - serialised against owner changes.
 *
 * One transaction, locks always taken in the order tasks → task_alerts (the same order
 * as every other transaction that touches both, e.g. acknowledge and owner changes in
 * the API, so no deadlock cycle is possible):
 *   1. SELECT … FROM tasks … FOR SHARE: waits for an owner change in progress and then
 *      reads the committed owner; while held, nobody can change the owner/status.
 *      (FOR SHARE, not FOR UPDATE: it doesn't block rows that merely reference the
 *      task, like history entries.)
 *   2. SELECT … FROM task_alerts … FOR UPDATE: the claim can't change under us.
 *   3. Decide on the locked, current values:
 *        claim not ours (marker + claim time)   → 'claim_lost', nothing touched
 *        task gone / owner set / status moved   → not recorded; our claim is cleaned up
 *        still waiting with no owner            → recorded ('recorded')
 * If an owner is assigned right after we commit, the owner change itself clears the
 * finished no-owner state (backend taskService.update), so an owned task never keeps
 * a "no owner" alert.
 */
export async function completeManagerNotice(
  taskId: string,
  which: ManagerNotice,
  claimedAt: Date,
  recipient: string,
): Promise<ManagerNoticeOutcome> {
  const marker = MARKER[which];
  return prisma.$transaction(async (tx) => {
    const [task] = await tx.$queryRaw<Array<{ assigned_user_id: string | null; status: string }>>`
      SELECT assigned_user_id, status FROM tasks WHERE id = ${taskId} FOR SHARE`;
    const [alert] = await tx.$queryRaw<Array<{ claim_user_id: string | null; claimed_at: Date | null; status: string; notified: number }>>`
      SELECT claim_user_id, claimed_at, status, cardinality(notified_user_ids) AS notified
        FROM task_alerts WHERE task_id = ${taskId} FOR UPDATE`;
    if (!alert || alert.claim_user_id !== marker || alert.claimed_at?.getTime() !== claimedAt.getTime()) return 'claim_lost';

    const eligible = !!task && !task.assigned_user_id && ['Pending', 'Triggered'].includes(task.status);
    if (eligible) {
      if (which === 'notice') {
        await tx.$executeRaw`
          UPDATE task_alerts SET status = 'NO_OWNER', recipient = ${recipient}, sent_at = (now() AT TIME ZONE 'UTC'), reminder_sent_at = NULL,
                 claim_user_id = NULL, claimed_at = NULL, updated_at = (now() AT TIME ZONE 'UTC')
           WHERE task_id = ${taskId}`;
      } else {
        await tx.$executeRaw`
          UPDATE task_alerts SET reminder_sent_at = (now() AT TIME ZONE 'UTC'), claim_user_id = NULL, claimed_at = NULL, updated_at = (now() AT TIME ZONE 'UTC')
           WHERE task_id = ${taskId}`;
      }
      return 'recorded';
    }

    // Not recorded. Clean up our claim: a row that only ever held this no-owner notice
    // (nobody emailed, still SENDING / NO_OWNER) is removed, so the new owner's start
    // alert starts from a clean row and nothing shows a stale "Sending…" or "no owner";
    // otherwise only our claim is released and the status is left as it was.
    if (Number(alert.notified) === 0 && ['SENDING', 'NO_OWNER'].includes(alert.status)) {
      await tx.$executeRaw`DELETE FROM task_alerts WHERE task_id = ${taskId}`;
    } else {
      await tx.$executeRaw`
        UPDATE task_alerts SET claim_user_id = NULL, claimed_at = NULL, updated_at = (now() AT TIME ZONE 'UTC') WHERE task_id = ${taskId}`;
    }
    return task?.assigned_user_id ? 'owner_assigned' : 'task_no_longer_eligible';
  });
}

/** Give the claim back after a failed send, so the retry can take it. */
export async function releaseManagerNotice(taskId: string, which: ManagerNotice, claimedAt: Date): Promise<void> {
  const marker = MARKER[which];
  await prisma.$executeRaw`
    UPDATE task_alerts SET claim_user_id = NULL, claimed_at = NULL, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE task_id = ${taskId} AND claim_user_id = ${marker} AND claimed_at = CAST(${claimedAt.toISOString()} AS timestamp)`;
}

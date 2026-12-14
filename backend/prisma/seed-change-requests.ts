// Demo data for the Change Request module. Safe to re-run: it removes previous
// records marked as Greenlight demo data and recreates them.
// Dates are relative to today so the demo always looks current.
// Run from backend/:  DATABASE_URL=... npm run db:seed:cr
import { PrismaClient, type Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';

const client = new PrismaClient();
const DEMO_LABEL = 'greenlight-demo-seed';
const DEMO_PROJECT_DESCRIPTION = 'Greenlight demo seed project';
const DAY = 86400000;
const day = (n: number) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() + n * DAY); };
// Times are wall-clock times in the demo projects' zone (US Central), like a real cutover.
const ZONE = 'America/Chicago';
function zoneOffsetMs(d: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) - Math.floor(d.getTime() / 60000) * 60000;
}
/** Day n (from today) at h:m US Central time. */
const at = (n: number, h: number, m = 0) => {
  const wall = day(n).getTime() + (h * 60 + m) * 60000;
  return new Date(wall - zoneOffsetMs(new Date(wall - zoneOffsetMs(new Date(wall)))));
};
const ago = (days: number) => new Date(Date.now() - days * DAY);

async function seed(prisma: Prisma.TransactionClient, password: string): Promise<number> {
  const person = (name: string, email: string, role: 'user' | 'admin') =>
    prisma.user.upsert({
      where: { email },
      update: { name, role, password },
      create: { email, name, role, password, oauthProvider: 'local' },
    });
  const jane = await person('Jane Doe', 'jane.doe@example.com', 'user');
  const alex = await person('Alex Smith', 'alex.smith@example.com', 'user');
  const sam = await person('Sam Taylor', 'sam.taylor@example.com', 'user');
  const casey = await person('Casey Morgan', 'casey.morgan@example.com', 'user');
  const jordan = await person('Jordan Lee', 'jordan.lee@example.com', 'admin');
  const john = await person('John Doe', 'john.doe@example.com', 'admin');

  await prisma.changeRequest.deleteMany({
    where: { labels: { has: DEMO_LABEL }, reporterId: { in: [jordan.id, john.id] } },
  });
  await prisma.project.deleteMany({
    where: { code: { in: ['DEMO-REL-OCT', 'DEMO-REL-NOV'] }, description: DEMO_PROJECT_DESCRIPTION },
  });

  type Step = { to: string; by: string; daysAgo: number; msg?: string };

  // Managed-list values (Admin → Lists). The migration creates the standard ones;
  // demo products and teams are added here if missing.
  async function value(list: string, label: string) {
    const found = await prisma.listValue.findFirst({ where: { list, label } });
    if (found) return found.id;
    const last = await prisma.listValue.aggregate({ where: { list }, _max: { sortOrder: true } });
    return (await prisma.listValue.create({ data: { list, label, sortOrder: (last._max.sortOrder ?? 0) + 1 } })).id;
  }
  const RELEASE: Record<string, string> = { 'Major release': 'Major', 'Minor release': 'Minor', Hotfix: 'Minor', Configuration: 'Minor' };
  const TEAM: Record<string, string> = { Messaging: 'Integrations', Platform: 'Platform', 'Test Manager': 'QA', 'Internal Tools': 'Platform' };
  const CAB_DAY = 2; // next CAB meeting, days from today

  async function cr(d: {
    title: string; description: string; product: string; changeType?: string; releaseType: string; priority: string;
    impact: string; risk: string; customer?: string; labels?: string[]; goLive: number; needsCutover?: boolean;
    assigneeId: string; reporterId: string; createdDaysAgo: number; path?: Step[];
  }) {
    const path = d.path ?? [];
    const last = path.map((s) => s.to).lastIndexOf('SCHEDULED');
    const approval = last >= 0 && !path.slice(last + 1).some((s) => s.to === 'ASSESS' || s.to === 'NEW') ? path[last] : undefined;
    const status = path.length ? path[path.length - 1]!.to : 'NEW';
    const c = await prisma.changeRequest.create({
      data: {
        title: d.title, description: d.description,
        changeTypeId: await value('change_type', d.changeType === 'Emergency' ? 'Emergency Fix' : 'Product Enhancement'),
        releaseTypeId: await value('release_type', RELEASE[d.releaseType] ?? 'Minor'),
        priorityId: await value('priority', d.priority),
        teamId: await value('team', TEAM[d.product] ?? 'Platform'),
        products: { create: [{ productId: await value('product', d.product) }] },
        impact: d.impact.toUpperCase(), risk: d.risk.toUpperCase(), customer: d.customer,
        labels: [...(d.labels ?? []), DEMO_LABEL], plannedGoLive: at(d.goLive, 21), needsCutover: d.needsCutover ?? true,
        datePresented: status === 'ASSESS' ? day(CAB_DAY) : approval ? ago(approval.daysAgo + 1) : null,
        codeFreezeDate: d.goLive > 2 ? day(d.goLive - 2) : null,
        downtimeHours: d.needsCutover === false ? null : 0.5,
        status,
        assigneeId: d.assigneeId, reporterId: d.reporterId,
        approvedById: approval?.by, approvedAt: approval ? ago(approval.daysAgo) : undefined,
        decision: approval ? 'APPROVED' : null, decidedById: approval?.by, decidedAt: approval ? ago(approval.daysAgo) : undefined,
        createdAt: ago(d.createdDaysAgo),
      },
    });
    await prisma.changeEvent.create({ data: { changeRequestId: c.id, kind: 'CREATED', toStatus: 'NEW', actorId: d.assigneeId, message: 'created the change request', createdAt: ago(d.createdDaysAgo) } });
    let from = 'NEW';
    for (const s of path) {
      await prisma.changeEvent.create({
        data: { changeRequestId: c.id, kind: 'STATUS', fromStatus: from, toStatus: s.to, actorId: s.by, message: s.msg ?? (s.to === 'SCHEDULED' && from === 'ASSESS' ? 'Approved' : null), createdAt: ago(s.daysAgo) },
      });
      from = s.to;
    }
    return c;
  }
  const comment = (id: string, actorId: string, message: string, daysAgo: number) =>
    prisma.changeEvent.create({ data: { changeRequestId: id, kind: 'COMMENT', actorId, message, createdAt: ago(daysAgo) } });

  /** A project groups one or more CRs (e.g. a release) and owns the optional cutover plan. */
  const project = (code: string, name: string) => prisma.project.create({ data: { code, name, description: DEMO_PROJECT_DESCRIPTION, startAlertsEnabled: false } });
  async function link(c: { id: string }, p: { id: string; code: string }, actorId: string, daysAgo: number) {
    await prisma.changeRequest.update({ where: { id: c.id }, data: { projectId: p.id } });
    await prisma.changeEvent.create({ data: { changeRequestId: c.id, kind: 'CUTOVER', actorId, message: `linked to project ${p.code}`, createdAt: ago(daysAgo) } });
  }

  /** Simple cutover plan: tasks every 30 min from 09:00 on the go-live day. */
  async function cutover(c: { id: string }, p: { id: string; code: string }, goLive: number, actorId: string, daysAgo: number,
    tasks: [system: string, taskName: string, team: string, ownerId: string, status: string][]) {
    await link(c, p, actorId, daysAgo);
    let seq = 0;
    for (const [system, taskName, assignedTeam, assignedUserId, status] of tasks) {
      const start = at(goLive, 9 + Math.floor(seq / 2), (seq % 2) * 30);
      seq++;
      await prisma.task.create({
        data: {
          projectId: p.id, sequenceNumber: seq, system, taskName, assignedTeam, assignedUserId, status,
          plannedStartTime: start, plannedEndTime: new Date(start.getTime() + 30 * 60000),
          actualStartTime: status === 'Completed' ? start : null,
          actualEndTime: status === 'Completed' ? new Date(start.getTime() + 25 * 60000) : null,
        },
      });
    }
  }


  type Step2 = { system: string; name: string; team: string; owner: string; start: Date; end: Date | null; status: string; deps?: number[] };
  /** Detailed cutover plan with explicit times and dependencies (by sequence number). */
  async function plan(c: { id: string }, p: { id: string; code: string }, actorId: string, daysAgo: number, steps: Step2[]) {
    await link(c, p, actorId, daysAgo);
    const ids: string[] = [];
    for (const [i, st] of steps.entries()) {
      const done = st.status === 'Completed';
      const t = await prisma.task.create({
        data: {
          projectId: p.id, sequenceNumber: i + 1, system: st.system, taskName: st.name, assignedTeam: st.team, assignedUserId: st.owner,
          status: st.status, plannedStartTime: st.start, plannedEndTime: st.end,
          actualStartTime: done || st.status === 'Acknowledged' ? st.start : null, actualEndTime: done ? st.end ?? st.start : null,
        },
      });
      ids.push(t.id);
      for (const d of st.deps ?? []) await prisma.taskDependency.create({ data: { taskId: t.id, dependsOnTaskId: ids[d - 1]! } });
    }
  }

  const c1 = await cr({
    title: 'Messaging - WhatsApp channel for customer onboarding', product: 'Messaging', releaseType: 'Major release', priority: 'High',
    impact: 'High', risk: 'Medium', customer: 'Example Finance', labels: ['whatsapp', 'onboarding'], goLive: -10,
    description: 'Add WhatsApp as a delivery channel for onboarding messages, including template approval and opt-in handling.',
    assigneeId: jane.id, reporterId: jordan.id, createdDaysAgo: 30,
    path: [
      { to: 'ASSESS', by: jane.id, daysAgo: 28 }, { to: 'SCHEDULED', by: john.id, daysAgo: 25 },
      { to: 'ASSESS', by: casey.id, daysAgo: 18, msg: 'UAT: opt-out messages were not recorded. Sending back to fix before go-live.' },
      { to: 'SCHEDULED', by: john.id, daysAgo: 14 }, { to: 'IMPLEMENT', by: jane.id, daysAgo: 10 },
      { to: 'REVIEW', by: jane.id, daysAgo: 10 }, { to: 'CLOSED', by: jordan.id, daysAgo: 8 },
    ],
  });
  const relOct = await project('DEMO-REL-OCT', 'October release');
  await cutover(c1, relOct, -10, jane.id, 12, [
    ['Comms', 'Notify customer of go-live window', 'BA', alex.id, 'Completed'],
    ['Messaging', 'Deploy Messaging v4.1', 'Dev', jane.id, 'Completed'],
    ['QA', 'Send 3 test WhatsApp messages', 'QA', casey.id, 'Completed'],
  ]);

  const c2 = await cr({
    title: 'Messaging - API integration for Example Retail', product: 'Messaging', releaseType: 'Minor release', priority: 'Critical',
    impact: 'High', risk: 'Medium', customer: 'Example Retail', labels: ['api', 'customer-go-live'], goLive: 0,
    description: 'Example Retail sends customer events through their REST API. We enter their API details into Messaging call settings, test end-to-end, then go live.',
    assigneeId: jane.id, reporterId: jordan.id, createdDaysAgo: 12,
    path: [{ to: 'ASSESS', by: jane.id, daysAgo: 11 }, { to: 'SCHEDULED', by: jordan.id, daysAgo: 7 }, { to: 'IMPLEMENT', by: jane.id, daysAgo: 0.1 }],
  });
  // CR-1002 shows every cutover case: a multi-day approval, parallel tasks with
  // different owners, a dependency chain, a 0:00 checkpoint and an N/A (open) task.
  // One release project holds several change requests; its task plan is the cutover.
  const relNov = await project('DEMO-REL-NOV', 'November release');
  await plan(c2, relNov, jane.id, 6, [
    { system: 'Mgmt', name: 'Management go-live approval', team: 'Management', owner: jordan.id, start: at(-3, 9), end: at(0, 8), status: 'Completed' },
    { system: 'Comms', name: 'Send go-live notice to Example Retail and internal teams', team: 'BA', owner: alex.id, start: at(0, 9), end: at(0, 9, 30), status: 'Completed', deps: [1] },
    { system: 'DB', name: 'Back up Messaging production database', team: 'DBA', owner: sam.id, start: at(0, 9), end: at(0, 9, 45), status: 'Completed', deps: [1] },
    { system: 'Messaging', name: 'Enter Example Retail API credentials in Messaging call settings', team: 'Dev', owner: jane.id, start: at(0, 9), end: at(0, 9, 20), status: 'Completed', deps: [1] },
    { system: 'Messaging', name: 'Deploy Messaging release 4.2 to production', team: 'Dev', owner: jane.id, start: at(0, 9, 45), end: at(0, 10, 30), status: 'Acknowledged', deps: [3, 4] },
    { system: 'QA', name: 'Smoke test: send 5 messages via Example Retail API', team: 'QA', owner: casey.id, start: at(0, 10, 30), end: at(0, 11), status: 'Pending', deps: [5] },
    { system: 'Mgmt', name: 'Go / No-Go decision', team: 'Management', owner: john.id, start: at(0, 11), end: at(0, 11), status: 'Pending', deps: [6] },
    { system: 'Comms', name: 'Confirm go-live with Example Retail and close the window', team: 'BA', owner: alex.id, start: at(0, 11), end: at(0, 11, 15), status: 'Pending', deps: [7] },
    { system: 'Support', name: 'Hypercare monitoring (until stable)', team: 'Support', owner: sam.id, start: at(0, 11, 15), end: null, status: 'Pending', deps: [7] },
  ]);
  await comment(c2.id, alex.id, 'Example Retail confirmed their sandbox API credentials work. Production keys shared via the vault.', 6);
  await comment(c2.id, casey.id, 'UAT passed on the quality environment - 42/42 test cases green.', 2);
  for (const [doc, url] of [['Release Notes', 'https://example.com/release-notes/messaging-4-2'], ['Rollback Plan', 'https://example.com/runbooks/messaging-rollback']] as const) {
    await prisma.changeDocument.create({ data: { changeRequestId: c2.id, documentTypeId: await value('supporting_document', doc), url, addedById: jane.id } });
  }

  const c3 = await cr({
    title: 'Platform - move email reminders to delayed jobs', product: 'Platform', releaseType: 'Minor release', priority: 'Medium',
    impact: 'Medium', risk: 'Low', labels: ['email', 'worker'], goLive: 2,
    description: 'Replace polling with delayed BullMQ jobs so cutover owners get their email exactly on time.',
    assigneeId: sam.id, reporterId: jordan.id, createdDaysAgo: 9,
    path: [{ to: 'ASSESS', by: sam.id, daysAgo: 8 }, { to: 'SCHEDULED', by: john.id, daysAgo: 3 }],
  });
  await link(c3, relNov, sam.id, 3);
  await cr({
    title: 'Messaging - campaign analytics dashboard v2', product: 'Messaging', releaseType: 'Major release', priority: 'High',
    impact: 'Medium', risk: 'Medium', labels: ['analytics'], goLive: 3,
    description: 'New charts for delivery and click-through rates per campaign.', assigneeId: jane.id, reporterId: jordan.id, createdDaysAgo: 5,
    path: [{ to: 'ASSESS', by: jane.id, daysAgo: 4 }],
  });
  const c5 = await cr({
    title: 'Messaging - fix SMS opt-out not saved', product: 'Messaging', changeType: 'Emergency', releaseType: 'Hotfix', priority: 'Critical',
    impact: 'High', risk: 'Low', labels: ['bug', 'sms'], goLive: 3, needsCutover: false,
    description: 'Opt-out replies from some carriers are ignored. Hotfix in the inbound SMS parser.', assigneeId: alex.id, reporterId: jordan.id, createdDaysAgo: 1,
  });
  await comment(c5.id, jordan.id, 'Heads-up: this clashes with the analytics release on the same day. Can we ship the hotfix a day earlier?', 0.5);
  await cr({
    title: 'Test Manager - SharePoint folder per project', product: 'Test Manager', releaseType: 'Minor release', priority: 'Medium',
    impact: 'Low', risk: 'Low', labels: ['sharepoint'], goLive: 6,
    description: 'Create one SharePoint folder per test project automatically via Graph API.', assigneeId: casey.id, reporterId: john.id, createdDaysAgo: 4,
    path: [{ to: 'ASSESS', by: casey.id, daysAgo: 3 }],
  });
  await cr({
    title: 'Change Request module pilot with the Messaging team', product: 'Internal Tools', releaseType: 'Major release', priority: 'High',
    impact: 'Medium', risk: 'Low', labels: ['pilot'], goLive: 12,
    description: 'Run Messaging change requests through Greenlight for two weeks alongside Jira, then retire the Jira board.', assigneeId: alex.id, reporterId: john.id, createdDaysAgo: 0.2,
  });
  await cr({
    title: 'Messaging - retire legacy SMS gateway', product: 'Messaging', releaseType: 'Configuration', priority: 'Low',
    impact: 'Medium', risk: 'High', labels: ['cleanup'], goLive: 5,
    description: 'Switch off the old SMS provider.', assigneeId: jane.id, reporterId: jordan.id, createdDaysAgo: 20,
    path: [{ to: 'ASSESS', by: jane.id, daysAgo: 19 }, { to: 'CANCELLED', by: jordan.id, daysAgo: 15, msg: 'Two customers still depend on it - revisit next quarter.' }],
  });
  await cr({
    title: 'Test Manager - export test report to PDF', product: 'Test Manager', releaseType: 'Minor release', priority: 'Medium',
    impact: 'Low', risk: 'Low', labels: ['reports'], goLive: 9, needsCutover: false,
    description: "One-click PDF export of a project's test results for customer sign-off.", assigneeId: casey.id, reporterId: john.id, createdDaysAgo: 6,
    path: [{ to: 'ASSESS', by: casey.id, daysAgo: 5 }, { to: 'SCHEDULED', by: john.id, daysAgo: 2 }],
  });

  return prisma.changeRequest.count({
    where: { labels: { has: DEMO_LABEL }, reporterId: { in: [jordan.id, john.id] } },
  });
}

async function main() {
  const password = await bcrypt.hash('Demo@12345', 10);
  const count = await client.$transaction((prisma) => seed(prisma, password), { timeout: 30_000 });
  console.log('Seeded', count, 'change requests. Demo logins: jane.doe@example.com (user), john.doe@example.com (admin) - password Demo@12345');
}

main()
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => client.$disconnect());

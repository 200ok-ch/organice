import { Map, List, fromJS } from 'immutable';

import { parseOrg } from './parse_org';
import {
  planNotifications,
  plainTitle,
  digestTitle,
  digestBody,
  formatLeadTime,
  MAX_NOTIFICATIONS,
} from './notification_planner';

// Monday, 7 December 2026, 07:00 local time.
const NOW = new Date(2026, 11, 7, 7, 0);

const filesOf = (contentsByPath) =>
  Map(Object.entries(contentsByPath).map(([path, contents]) => [path, parseOrg(contents)]));

const plan = (contentsByPath, options = {}) =>
  planNotifications({
    files: filesOf(contentsByPath),
    fileSettings: List(),
    now: NOW,
    digestTime: '08:00',
    leadMinutes: [10],
    ...options,
  });

const digests = (notifications) => notifications.filter(({ path }) => !path);
const timed = (notifications) => notifications.filter(({ path }) => !!path);

describe('notification planner', () => {
  describe('date-only items', () => {
    test('are announced in a digest at the digest time of their day', () => {
      const [digest] = plan({
        '/todo.org': '* TODO Water plants\n  SCHEDULED: <2026-12-08 Tue>\n',
      });
      expect(digest).toEqual({
        title: 'Today: 1 scheduled',
        body: 'Water plants',
        at: new Date(2026, 11, 8, 8, 0),
      });
    });

    test('of the same day share one digest that counts them by type', () => {
      const [digest] = plan({
        '/todo.org':
          '* TODO A\n  SCHEDULED: <2026-12-08 Tue>\n' +
          '* TODO B\n  DEADLINE: <2026-12-08 Tue>\n' +
          '* TODO C\n  DEADLINE: <2026-12-08 Tue>\n',
      });
      expect(digest.title).toEqual('Today: 1 scheduled, 2 deadlines');
      expect(digest.body).toEqual('A\nB\nC');
    });

    test('honour the configured digest time', () => {
      const [digest] = plan(
        { '/todo.org': '* TODO A\n  SCHEDULED: <2026-12-08 Tue>\n' },
        { digestTime: '06:30' }
      );
      expect(digest.at).toEqual(new Date(2026, 11, 8, 6, 30));
    });

    test("skip today's digest once its time has passed", () => {
      const contents = { '/notes.org': '* A\n  SCHEDULED: <2026-12-07 Mon>\n' };
      expect(plan(contents)).toHaveLength(1);
      expect(plan(contents, { now: new Date(2026, 11, 7, 9, 0) })).toEqual([]);
    });

    // Jest cannot switch the time zone per test file. These tests pass in
    // every time zone and catch a regression only in one with daylight
    // saving time on 25 October 2026, such as Europe/Zurich.
    test('keep the digest time when daylight saving time ends (DST time zone)', () => {
      const notifications = plan(
        { '/todo.org': '* TODO A\n  SCHEDULED: <2026-10-24 Sat>\n' },
        { now: new Date(2026, 9, 24, 7, 0) }
      );
      expect(notifications).toHaveLength(7);
      notifications.forEach(({ at }) => expect([at.getHours(), at.getMinutes()]).toEqual([8, 0]));
    });

    test('are only announced within the next 7 days', () => {
      expect(plan({ '/todo.org': '* TODO A\n  SCHEDULED: <2026-12-14 Mon>\n' })).toEqual([]);
      expect(plan({ '/todo.org': '* TODO A\n  SCHEDULED: <2026-12-13 Sun>\n' })).toHaveLength(1);
    });

    test('include headers without a TODO keyword', () => {
      const [digest] = plan({ '/notes.org': '* Dentist\n  SCHEDULED: <2026-12-07 Mon>\n' });
      expect(digest.title).toEqual('Today: 1 scheduled');
    });
  });

  describe('the digest', () => {
    test('counts open items before its day as overdue, on every day', () => {
      const notifications = plan({
        '/todo.org': '* TODO Late\n  DEADLINE: <2026-12-01 Tue>\n',
      });
      expect(notifications).toHaveLength(7);
      notifications.forEach((digest) => {
        expect(digest.title).toEqual('Today: 1 overdue');
        expect(digest.body).toEqual('Late');
      });
    });

    test('counts a header with several past planning items as overdue once', () => {
      const [digest] = plan({
        '/todo.org': '* TODO Late\n  DEADLINE: <2026-12-02 Wed> SCHEDULED: <2026-12-01 Tue>\n',
      });
      expect(digest.title).toEqual('Today: 1 overdue');
      expect(digest.body).toEqual('Late');
    });

    test('lists the overdue titles when the day has no items of its own', () => {
      const contents = ['A', 'B', 'C', 'D', 'E']
        .map((title) => `* TODO ${title}\n  DEADLINE: <2026-12-01 Tue>\n`)
        .join('');
      const [digest] = plan({ '/todo.org': contents });
      expect(digest.title).toEqual('Today: 5 overdue');
      expect(digest.body).toEqual('A\nB\nC\nD\n+1 more');
    });

    test("lists only the day's titles when it has items of its own", () => {
      const [digest] = plan({
        '/todo.org':
          '* TODO Late\n  DEADLINE: <2026-12-01 Tue>\n' +
          '* TODO Today\n  SCHEDULED: <2026-12-07 Mon>\n',
      });
      expect(digest.title).toEqual('Today: 1 scheduled, 1 overdue');
      expect(digest.body).toEqual('Today');
    });

    test('counts timed items of the day before as overdue', () => {
      const notifications = digests(
        plan({ '/todo.org': '* TODO Call\n  SCHEDULED: <2026-12-07 Mon 14:00>\n' })
      );
      expect(notifications[0]).toEqual(
        expect.objectContaining({ title: 'Today: 1 overdue', at: new Date(2026, 11, 8, 8, 0) })
      );
    });

    test('does not count headers without a TODO keyword as overdue', () => {
      expect(plan({ '/notes.org': '* Meeting\n  SCHEDULED: <2026-12-01 Tue>\n' })).toEqual([]);
    });

    test('lists at most 4 titles', () => {
      const contents = ['A', 'B', 'C', 'D', 'E', 'F']
        .map((title) => `* TODO ${title}\n  SCHEDULED: <2026-12-08 Tue>\n`)
        .join('');
      const [digest] = plan({ '/todo.org': contents });
      expect(digest.body).toEqual('A\nB\nC\nD\n+2 more');
    });
  });

  describe('timed items', () => {
    test('notify at their time and at each lead time before it', () => {
      const notifications = plan(
        { '/todo.org': '* TODO Call Bob :work:\n  DEADLINE: <2026-12-08 Tue 14:00>\n' },
        { leadMinutes: [10, 120, 1440] }
      );
      expect(timed(notifications)).toEqual(
        [
          ['Deadline in 1 day · 14:00', new Date(2026, 11, 7, 14, 0)],
          ['Deadline in 2 h · 14:00', new Date(2026, 11, 8, 12, 0)],
          ['Deadline in 10 min · 14:00', new Date(2026, 11, 8, 13, 50)],
          ['Deadline now · 14:00', new Date(2026, 11, 8, 14, 0)],
        ].map(([body, at]) => ({
          title: 'Call Bob',
          body,
          at,
          path: '/todo.org',
          rawTitle: 'Call Bob ',
        }))
      );
    });

    test('notify only at their time without lead times', () => {
      const notifications = plan(
        { '/todo.org': '* TODO Call\n  SCHEDULED: <2026-12-07 Mon 14:00>\n' },
        { leadMinutes: [] }
      );
      expect(timed(notifications).map(({ body }) => body)).toEqual(['Scheduled now · 14:00']);
    });

    test('include items at 00:00', () => {
      const notifications = plan(
        { '/todo.org': '* TODO Midnight\n  SCHEDULED: <2026-12-08 Tue 00:00>\n' },
        { leadMinutes: [] }
      );
      expect(timed(notifications)).toEqual([
        expect.objectContaining({ body: 'Scheduled now · 00:00', at: new Date(2026, 11, 8, 0, 0) }),
      ]);
      expect(digests(notifications).filter(({ at }) => at.getDate() === 8)).toEqual([]);
    });

    test('keep the wall-clock time for a lead of whole days across a DST change (DST time zone)', () => {
      const notifications = plan(
        { '/todo.org': '* TODO Hike\n  SCHEDULED: <2027-03-28 Sun 09:00>\n' },
        { now: new Date(2027, 2, 26, 12, 0), leadMinutes: [1440] }
      );
      expect(timed(notifications).map(({ at }) => at)).toEqual([
        new Date(2027, 2, 27, 9, 0),
        new Date(2027, 2, 28, 9, 0),
      ]);
    });

    test('use the start of a time range', () => {
      const [notification] = plan(
        { '/todo.org': '* TODO Meeting\n  SCHEDULED: <2026-12-07 Mon 14:00-15:00>\n' },
        { leadMinutes: [] }
      );
      expect(notification.at).toEqual(new Date(2026, 11, 7, 14, 0));
    });

    test('drop notifications whose time has passed', () => {
      const notifications = plan(
        { '/todo.org': '* TODO Standup\n  SCHEDULED: <2026-12-07 Mon 07:05>\n' },
        { leadMinutes: [10] }
      );
      expect(timed(notifications).map(({ body }) => body)).toEqual(['Scheduled now · 07:05']);
    });

    test('are not planned further than 30 days ahead', () => {
      expect(plan({ '/todo.org': '* TODO Far\n  SCHEDULED: <2027-01-07 Thu 14:00>\n' })).toEqual(
        []
      );
      expect(
        plan({ '/todo.org': '* TODO Near\n  SCHEDULED: <2027-01-05 Tue 14:00>\n' })
      ).toHaveLength(2);
    });

    test('are not part of the digest of their day', () => {
      const notifications = plan({
        '/todo.org': '* TODO Call\n  SCHEDULED: <2026-12-08 Tue 14:00>\n',
      });
      expect(digests(notifications).filter(({ at }) => at.getDate() === 8)).toEqual([]);
    });
  });

  describe('skips', () => {
    test('done headers', () => {
      expect(plan({ '/todo.org': '* DONE A\n  SCHEDULED: <2026-12-08 Tue>\n' })).toEqual([]);
    });

    test('inactive timestamps', () => {
      expect(plan({ '/todo.org': '* TODO A\n  SCHEDULED: [2026-12-08 Tue]\n' })).toEqual([]);
    });

    test('plain active timestamps', () => {
      expect(plan({ '/todo.org': '* TODO A\n  <2026-12-08 Tue 14:00>\n' })).toEqual([]);
    });

    test('files whose agenda setting is off', () => {
      const contents = { '/off.org': '* TODO A\n  SCHEDULED: <2026-12-08 Tue>\n' };
      const fileSettings = fromJS([{ path: '/off.org', includeInAgenda: false }]);
      expect(plan(contents, { fileSettings })).toEqual([]);
    });

    test('nothing of a file included through its agenda setting', () => {
      const contents = { '/on.org': '* TODO A\n  SCHEDULED: <2026-12-08 Tue>\n' };
      const fileSettings = fromJS([{ path: '/on.org', includeInAgenda: true }]);
      expect(plan(contents, { fileSettings })).toHaveLength(6);
    });

    test('archive files', () => {
      expect(plan({ '/todo.org_archive': '* TODO A\n  SCHEDULED: <2026-12-01 Tue>\n' })).toEqual(
        []
      );
    });

    test('nothing of an archive file included through its agenda setting', () => {
      const contents = { '/todo.org_archive': '* TODO A\n  SCHEDULED: <2026-12-08 Tue>\n' };
      const fileSettings = fromJS([{ path: '/todo.org_archive', includeInAgenda: true }]);
      expect(plan(contents, { fileSettings })).toHaveLength(6);
    });

    test('static files', () => {
      expect(
        plan({ organice_internal_sample: '* TODO A\n  SCHEDULED: <2026-12-08 Tue>\n' })
      ).toEqual([]);
    });
  });

  test(`schedules the earliest ${MAX_NOTIFICATIONS} notifications, sorted by time`, () => {
    const contents = [...Array(40).keys()]
      .map((index) => `* TODO Task ${index}\n  SCHEDULED: <2026-12-20 Sun 10:${index + 10}>\n`)
      .join('');
    const notifications = plan({
      '/todo.org': contents + '* TODO Soon\n  SCHEDULED: <2026-12-08 Tue>\n',
    });

    expect(notifications).toHaveLength(MAX_NOTIFICATIONS);
    expect(notifications[0].title).toEqual('Today: 1 scheduled');
    const times = notifications.map(({ at }) => at.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(notifications[MAX_NOTIFICATIONS - 1].at).toEqual(new Date(2026, 11, 20, 10, 33));
  });
});

describe('plainTitle', () => {
  test('drops the priority cookie and keeps link descriptions', () => {
    expect(plainTitle('[#A] Call [[https://example.com][Bob]] about [[foo]] ')).toEqual(
      'Call Bob about foo'
    );
  });
});

describe('digestTitle', () => {
  test('leaves out zero counts', () => {
    expect(digestTitle({ scheduled: 3, deadlines: 1, overdue: 2 })).toEqual(
      'Today: 3 scheduled, 1 deadline, 2 overdue'
    );
    expect(digestTitle({ scheduled: 0, deadlines: 0, overdue: 2 })).toEqual('Today: 2 overdue');
  });
});

describe('digestBody', () => {
  test('lists up to 4 titles', () => {
    expect(digestBody(['A', 'B', 'C', 'D'])).toEqual('A\nB\nC\nD');
  });
});

describe('formatLeadTime', () => {
  test.each([
    [0, 'now'],
    [5, 'in 5 min'],
    [30, 'in 30 min'],
    [60, 'in 1 h'],
    [120, 'in 2 h'],
    [1440, 'in 1 day'],
  ])('%i minutes', (minutes, text) => {
    expect(formatLeadTime(minutes)).toEqual(text);
  });
});

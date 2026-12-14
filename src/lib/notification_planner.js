import {
  addDays,
  format,
  isBefore,
  isSameDay,
  set,
  startOfDay,
  subDays,
  subMinutes,
} from 'date-fns';

import { List } from 'immutable';
import _ from 'lodash';

import { isTodoKeywordCompleted } from './org_utils';
import { dateForTimestamp } from './timestamps';
import { determineIncludedFiles } from '../reducers/org';

// iOS keeps at most 64 pending local notifications per app.
export const MAX_NOTIFICATIONS = 64;
export const DIGEST_DAYS = 7;
export const TIMED_HORIZON_DAYS = 30;
const MAX_DIGEST_TITLES = 4;

const NOTIFIED_TYPES = ['SCHEDULED', 'DEADLINE'];

// '[#A] Call [[https://example.com][Bob]]' -> 'Call Bob'
export const plainTitle = (rawTitle) =>
  rawTitle
    .replace(/^\s*\[#[A-Za-z0-9]\]\s*/, '')
    .replace(/\[\[([^\]]*)\](?:\[([^\]]*)\])?\]/g, (_match, link, description) =>
      description === undefined ? link : description
    )
    .trim();

const planningItemsOfHeader = (header, path, todoKeywordSets) => {
  const todoKeyword = header.getIn(['titleLine', 'todoKeyword']);
  if (todoKeyword && isTodoKeywordCompleted(todoKeywordSets, todoKeyword)) return List();

  const rawTitle = header.getIn(['titleLine', 'rawTitle']);
  return header
    .get('planningItems')
    .filter(
      (planningItem) =>
        NOTIFIED_TYPES.includes(planningItem.get('type')) &&
        planningItem.getIn(['timestamp', 'isActive'])
    )
    .map((planningItem) => {
      const timestamp = planningItem.get('timestamp');
      return {
        type: planningItem.get('type'),
        date: dateForTimestamp(timestamp),
        isTimed: !!timestamp.get('startHour'),
        hasTodoKeyword: !!todoKeyword,
        headerId: header.get('id'),
        title: plainTitle(rawTitle),
        rawTitle,
        path,
      };
    });
};

// Like Emacs, archive files are not part of the agenda, unless their
// file setting includes them.
const isExcludedArchiveFile = (path, fileSettings) =>
  /\.org_archive$/.test(path) &&
  !fileSettings.some((setting) => setting.get('path') === path && setting.get('includeInAgenda'));

// The SCHEDULED and DEADLINE items of all open headers in the files
// that are part of the agenda, regardless of the file being viewed.
export const collectPlanningItems = (files, fileSettings) =>
  determineIncludedFiles(files, fileSettings, null, 'includeInAgenda', true)
    .entrySeq()
    .filter(([path]) => !isExcludedArchiveFile(path, fileSettings))
    .flatMap(([path, file]) =>
      file
        .get('headers')
        .flatMap((header) => planningItemsOfHeader(header, path, file.get('todoKeywordSets')))
    )
    .toArray();

const isOverdueOn = (day) => (item) => item.hasTodoKeyword && isBefore(item.date, day);

// A header with both SCHEDULED and DEADLINE in the past is overdue once.
const overdueHeadersOn = (items, day) =>
  _.uniqBy(items.filter(isOverdueOn(day)), (item) => item.headerId);

const pluralize = (count, word) => (count === 1 ? word : `${word}s`);

export const digestTitle = ({ scheduled, deadlines, overdue }) =>
  'Today: ' +
  [
    scheduled && `${scheduled} scheduled`,
    deadlines && `${deadlines} ${pluralize(deadlines, 'deadline')}`,
    overdue && `${overdue} overdue`,
  ]
    .filter(Boolean)
    .join(', ');

export const digestBody = (titles) => {
  const shownTitles = titles.slice(0, MAX_DIGEST_TITLES);
  const hiddenCount = titles.length - shownTitles.length;
  return shownTitles.concat(hiddenCount > 0 ? [`+${hiddenCount} more`] : []).join('\n');
};

// Wall-clock time, also on days when daylight saving time starts or ends.
const atTimeOfDay = (day, timeOfDay) => {
  const [hours, minutes] = timeOfDay.split(':').map((part) => parseInt(part, 10));
  return set(day, { hours, minutes });
};

const digestForDay = (items, day, digestTime) => {
  const itemsOfDay = items.filter((item) => !item.isTimed && isSameDay(item.date, day));
  const overdueItems = overdueHeadersOn(items, day);
  if (itemsOfDay.length === 0 && overdueItems.length === 0) return null;

  const count = (type) => itemsOfDay.filter((item) => item.type === type).length;
  // iOS may not present a notification without a body: without items
  // of its own, the digest lists the overdue ones.
  const listedItems = itemsOfDay.length > 0 ? itemsOfDay : overdueItems;
  return {
    title: digestTitle({
      scheduled: count('SCHEDULED'),
      deadlines: count('DEADLINE'),
      overdue: overdueItems.length,
    }),
    body: digestBody(listedItems.map((item) => item.title)),
    at: atTimeOfDay(day, digestTime),
  };
};

export const planDigests = (items, now, digestTime) =>
  [...Array(DIGEST_DAYS).keys()]
    .map((dayOffset) => digestForDay(items, addDays(startOfDay(now), dayOffset), digestTime))
    .filter((digest) => digest && isBefore(now, digest.at));

export const formatLeadTime = (minutes) => {
  if (minutes === 0) return 'now';
  if (minutes % 1440 === 0) return `in ${minutes / 1440} ${pluralize(minutes / 1440, 'day')}`;
  if (minutes % 60 === 0) return `in ${minutes / 60} h`;
  return `in ${minutes} min`;
};

// Whole days keep the wall-clock time when daylight saving time starts
// or ends in between.
const leadTimeBefore = (date, minutes) =>
  minutes % 1440 === 0 ? subDays(date, minutes / 1440) : subMinutes(date, minutes);

const typeText = { SCHEDULED: 'Scheduled', DEADLINE: 'Deadline' };

const timedNotifications = (item, leadMinutes) =>
  [0, ...leadMinutes].map((minutes) => ({
    title: item.title,
    body: `${typeText[item.type]} ${formatLeadTime(minutes)} · ${format(item.date, 'HH:mm')}`,
    at: leadTimeBefore(item.date, minutes),
    path: item.path,
    rawTitle: item.rawTitle,
  }));

export const planTimedNotifications = (items, now, leadMinutes) => {
  const horizon = addDays(now, TIMED_HORIZON_DAYS);
  const uniqueLeadMinutes = [...new Set(leadMinutes)].filter((minutes) => minutes > 0);
  return items
    .filter((item) => item.isTimed && isBefore(now, item.date) && isBefore(item.date, horizon))
    .flatMap((item) => timedNotifications(item, uniqueLeadMinutes))
    .filter((notification) => isBefore(now, notification.at));
};

// The notifications to schedule: a daily digest for the items without a
// time, and notifications at and before the time of timed items. Sorted
// by time and cut to what iOS keeps.
export const planNotifications = ({ files, fileSettings, now, digestTime, leadMinutes }) => {
  const items = collectPlanningItems(files, fileSettings);
  return planDigests(items, now, digestTime)
    .concat(planTimedNotifications(items, now, leadMinutes))
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_NOTIFICATIONS);
};

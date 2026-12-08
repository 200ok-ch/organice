import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';

import {
  setShouldNotify,
  setNotificationDigestTime,
  setNotificationLeadMinutes,
} from '../../actions/base';
import {
  getNotificationPermission,
  requestNotificationPermission,
} from '../../lib/native_notifications';
import { updateNotifications } from '../../lib/notification_scheduler';

import Switch from '../UI/Switch';
import TabButtons from '../UI/TabButtons';

const LEAD_MINUTES = [5, 10, 30, 60, 120, 1440];
const LEAD_LABELS = ['5 min', '10 min', '30 min', '1 h', '2 h', '1 day'];

const toggleLeadMinutes = (leadMinutes, minutes) =>
  leadMinutes.includes(minutes)
    ? leadMinutes.filter((value) => value !== minutes)
    : leadMinutes.push(minutes).sort();

const getShouldNotify = (state) => state.base.get('shouldNotify');
const getDigestTime = (state) => state.base.get('notificationDigestTime');
const getLeadMinutes = (state) => state.base.get('notificationLeadMinutes');

// Native app only: reminders of SCHEDULED and DEADLINE items.
export default () => {
  const dispatch = useDispatch();
  const store = useStore();
  const shouldNotify = useSelector(getShouldNotify);
  const digestTime = useSelector(getDigestTime);
  const leadMinutes = useSelector(getLeadMinutes);
  const [wasTurningOnDenied, setWasTurningOnDenied] = useState(false);
  // The setting may arrive from another device, where notifications
  // were allowed, while they have not been allowed on this one.
  const [permission, setPermission] = useState(null);

  const checkPermission = () => getNotificationPermission().then(setPermission);
  useEffect(() => {
    checkPermission();
  }, []);

  const handleShouldNotifyChange = () =>
    dispatch(setShouldNotify(!shouldNotify)).then((isAllowed) => {
      setWasTurningOnDenied(!isAllowed);
      checkPermission();
    });

  const handleAllowClick = () =>
    requestNotificationPermission().then((isGranted) => {
      checkPermission();
      if (isGranted) updateNotifications(store.getState());
    });

  const isPermissionDenied = wasTurningOnDenied || (shouldNotify && permission === 'denied');

  const handleDigestTimeChange = (event) => {
    if (event.target.value) dispatch(setNotificationDigestTime(event.target.value));
  };

  const handleLeadMinutesSelect = (minutes) =>
    dispatch(setNotificationLeadMinutes(toggleLeadMinutes(leadMinutes, minutes)));

  return (
    <>
      <div className="setting-container">
        <div className="setting-label">
          Notifications
          <div className="setting-label__description">
            Reminds you of SCHEDULED and DEADLINE items: a daily summary of the items without a
            time, and notifications at and before the time of the others. Notifications reflect your
            files as of the last time organice was open and synced.
          </div>
          {isPermissionDenied && (
            <div className="setting-label__description setting-label__description--warning">
              Notifications are not allowed. Allow them for organice in the iOS Settings app.
            </div>
          )}
          {shouldNotify && permission === 'prompt' && (
            <div className="setting-label__description setting-label__description--warning">
              Notifications have not been allowed on this device yet.{' '}
              <button className="btn" onClick={handleAllowClick}>
                Allow notifications
              </button>
            </div>
          )}
        </div>
        <Switch isEnabled={shouldNotify} onToggle={handleShouldNotifyChange} />
      </div>

      {shouldNotify && (
        <>
          <div className="setting-container">
            <div className="setting-label">
              Daily summary
              <div className="setting-label__description">
                For the items without a time and the overdue ones.
              </div>
            </div>
            <input
              type="time"
              className="textfield notification-digest-time-textfield"
              value={digestTime}
              onChange={handleDigestTimeChange}
            />
          </div>

          <div className="setting-container setting-container--vertical">
            <div className="setting-label">
              Remind before timed items
              <div className="setting-label__description">
                In addition to the notification at the time itself.
              </div>
            </div>
            <TabButtons
              buttons={LEAD_LABELS}
              values={LEAD_MINUTES}
              selectedButtons={leadMinutes}
              onSelect={handleLeadMinutesSelect}
            />
          </div>
        </>
      )}
    </>
  );
};

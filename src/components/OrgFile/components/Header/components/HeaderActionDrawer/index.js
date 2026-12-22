import React, { PureComponent } from 'react';

import './stylesheet.css';

// How long an icon has to be held for a long-press, in ms
const LONG_PRESS_DELAY = 600;
// How far a finger may move while holding an icon, in px
const LONG_PRESS_MOVE_TOLERANCE = 10;
// After a touch, browsers emulate mouse events for it. Mouse events
// within this time after a touch are taken as such, in ms.
const EMULATED_MOUSE_EVENT_WINDOW = 1000;

const FEEDBACK_CLASS = 'header-action-drawer__long-press-feedback';
const SUCCESS_CLASS = 'header-action-drawer__long-press-success';

export default class HeaderActionDrawer extends PureComponent {
  constructor(props) {
    super(props);
    this.longPressTimer = null;
    this.longPressElement = null;
    this.stopWatchingScroll = null;
    this.touchStart = null;
    this.lastTouchAt = 0;
    // Whether the last press was a long-press: the click that follows it
    // must not run the tap action.
    this.isLongPressing = false;
  }

  componentWillUnmount() {
    this.cancelLongPress();
  }

  startLongPress(element, onLongPress, event) {
    this.cancelLongPress();
    this.isLongPressing = false;
    this.longPressElement = element;
    // Visual feedback right away
    element.classList.add(FEEDBACK_CLASS);

    // Scrolling the page (or any container in it) is not a long-press
    const onScroll = () => this.cancelLongPress();
    window.addEventListener('scroll', onScroll, true);
    this.stopWatchingScroll = () => window.removeEventListener('scroll', onScroll, true);

    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      this.stopWatchingScroll();
      this.stopWatchingScroll = null;
      this.isLongPressing = true;
      onLongPress(event);
      element.classList.add(SUCCESS_CLASS);
    }, LONG_PRESS_DELAY);
  }

  cancelLongPress() {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    if (this.stopWatchingScroll) {
      this.stopWatchingScroll();
      this.stopWatchingScroll = null;
    }
    if (this.longPressElement) {
      this.longPressElement.classList.remove(FEEDBACK_CLASS, SUCCESS_CLASS);
      this.longPressElement = null;
    }
  }

  isEmulatedMouseEvent() {
    return Date.now() - this.lastTouchAt < EMULATED_MOUSE_EVENT_WINDOW;
  }

  // A nasty hack required to get click handling to work properly in Firefox. No idea why its
  // broken in the first place or why this fixes it.
  iconWithFFClickCatcher({ className, onClick, onLongPress, title, testId = '' }) {
    const handleMouseDown = onLongPress
      ? (e) => {
          // The mouse events that emulate a touch must not start another
          // long-press, nor forget the one that fired.
          if (this.isEmulatedMouseEvent()) return;
          e.persist();
          this.startLongPress(e.currentTarget, onLongPress, e);
        }
      : undefined;

    const handleTouchStart = onLongPress
      ? (e) => {
          this.lastTouchAt = Date.now();
          const touch = e.touches[0];
          this.touchStart = touch && { x: touch.clientX, y: touch.clientY };
          // After a long-press, cancel the end of the touch, so that the
          // browser emulates no mouse events and no click for it. This
          // listener is on the touched element itself: the touchend still
          // reaches it when the long-press removed it from the page (e.g.
          // the archived header), but no longer the listeners of React.
          e.target.addEventListener(
            'touchend',
            (event) => {
              if (this.isLongPressing && event.cancelable) {
                event.preventDefault();
                // No click follows that would reset it, and the next tap
                // on an icon must run its action again.
                this.isLongPressing = false;
              }
            },
            { once: true, passive: false }
          );
          e.persist();
          this.startLongPress(e.currentTarget, onLongPress, e);
        }
      : undefined;

    const handleTouchMove = onLongPress
      ? (e) => {
          const touch = e.touches[0];
          if (!this.touchStart || !touch) return;
          const distance = Math.hypot(
            touch.clientX - this.touchStart.x,
            touch.clientY - this.touchStart.y
          );
          if (distance > LONG_PRESS_MOVE_TOLERANCE) {
            this.cancelLongPress();
          }
        }
      : undefined;

    const handleTouchEnd = onLongPress
      ? () => {
          this.lastTouchAt = Date.now();
          this.touchStart = null;
          this.cancelLongPress();
        }
      : undefined;

    // No click follows a cancelled touch, so nothing else would reset it.
    const handleTouchCancel = onLongPress
      ? () => {
          handleTouchEnd();
          this.isLongPressing = false;
        }
      : undefined;

    const handlePressEnd = onLongPress ? () => this.cancelLongPress() : undefined;

    const handleClick = onClick
      ? (e) => {
          // Only trigger regular click if it wasn't a long press
          if (!this.isLongPressing) {
            onClick(e);
          }
          this.isLongPressing = false;
        }
      : undefined;

    return (
      <div
        title={title}
        onClick={handleClick}
        onMouseDown={handleMouseDown}
        onMouseUp={handlePressEnd}
        onMouseLeave={handlePressEnd}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        className="header-action-drawer__ff-click-catcher-container"
      >
        <div className="header-action-drawer__ff-click-catcher" />
        <i className={className} data-testid={testId} />
      </div>
    );
  }

  render() {
    const {
      onTitleClick,
      onDescriptionClick,
      onTagsClick,
      onPropertiesClick,
      isNarrowed,
      onNarrow,
      onWiden,
      onAddNewHeader,
      onDeadlineClick,
      onClockInOutClick,
      onScheduledClick,
      hasActiveClock,
      onShareHeader,
      onRefileHeader,
      onArchiveHeader,
      onAddNote,
      onDuplicateHeader,
    } = this.props;

    // Create a fallback function for onDuplicateHeader if not provided
    const handleDuplicateHeader =
      onDuplicateHeader ||
      ((e) => {
        // As a fallback, just call the regular add new header function
        if (onAddNewHeader) {
          onAddNewHeader(e);
        }
      });

    return (
      <div className="header-action-drawer-container" data-testid="header-action-drawer">
        <div className="header-action-drawer__row">
          {this.iconWithFFClickCatcher({
            className: 'fas fa-pencil-alt fa-lg',
            onClick: onTitleClick,
            title: 'Edit header title',
            testId: 'drawer-action-edit-title',
          })}

          {this.iconWithFFClickCatcher({
            className: 'fas fa-edit fa-lg',
            onClick: onDescriptionClick,
            title: 'Edit header description',
            testId: 'edit-header-title',
          })}

          {this.iconWithFFClickCatcher({
            className: 'fas fa-tags fa-lg',
            onClick: onTagsClick,
            title: 'Modify tags',
            testId: 'drawer-action-tags',
          })}

          {this.iconWithFFClickCatcher({
            className: 'fas fa-list fa-lg',
            onClick: onPropertiesClick,
            title: 'Modify properties',
            testId: 'drawer-action-properties',
          })}

          {isNarrowed
            ? this.iconWithFFClickCatcher({
                className: 'fas fa-expand fa-lg',
                onClick: onWiden,
                title: 'Widen (Cancelling the narrowing.)',
              })
            : this.iconWithFFClickCatcher({
                className: 'fas fa-compress fa-lg',
                onClick: onNarrow,
                testId: 'header-action-narrow',
                title:
                  'Narrow to subtree (focusing in on some portion of the buffer, making the rest temporarily inaccessible.)',
              })}

          {this.iconWithFFClickCatcher({
            className: 'fas fa-plus fa-lg',
            onClick: onAddNewHeader,
            onLongPress: handleDuplicateHeader,
            testId: 'header-action-plus',
            title: 'Create new header below (long-press to duplicate current header)',
          })}
        </div>

        <div className="header-action-drawer__row">
          {this.iconWithFFClickCatcher({
            className: 'fas fa-share fa-lg',
            onClick: onShareHeader,
            testId: 'share',
            title: 'Share this header via email',
          })}
          {this.iconWithFFClickCatcher({
            className: 'fas fa-calendar-check fa-lg',
            onClick: onDeadlineClick,
            testId: 'drawer-action-deadline',
            title: 'Set deadline datetime',
          })}
          {this.iconWithFFClickCatcher({
            className: 'far fa-calendar-check fa-lg',
            onClick: onScheduledClick,
            testId: 'drawer-action-scheduled',
            title: 'Set scheduled datetime',
          })}
          {hasActiveClock
            ? this.iconWithFFClickCatcher({
                className: 'fas fa-hourglass-end fa-lg',
                onClick: onClockInOutClick,
                testId: 'org-clock-out',
                title: 'Clock out (Stop the clock)',
              })
            : this.iconWithFFClickCatcher({
                className: 'fas fa-hourglass-start fa-lg',
                onClick: onClockInOutClick,
                testId: 'org-clock-in',
                title: 'Clock in (Start the clock)',
              })}

          {this.iconWithFFClickCatcher({
            className: 'fas fa-file-export fa-lg',
            onClick: onRefileHeader,
            onLongPress: onArchiveHeader,
            testId: 'org-refile',
            title: 'Refile this header to another header (long-press to archive)',
          })}
          {this.iconWithFFClickCatcher({
            className: 'far fa-sticky-note fa-lg',
            onClick: onAddNote,
            title: 'Add a note',
          })}
        </div>
      </div>
    );
  }
}

import React, { PureComponent } from 'react';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';

import { Motion, spring } from 'react-motion';
import { UnmountClosed as Collapse } from 'react-collapse';

import * as orgActions from '../../../../actions/org';
import * as baseActions from '../../../../actions/base';
import * as syncBackendActions from '../../../../actions/sync_backend';

import './stylesheet.css';

import classNames from 'classnames';
import _ from 'lodash';

import TitleLine from '../TitleLine';
import HeaderContent from '../HeaderContent';
import HeaderActionDrawer from './components/HeaderActionDrawer';

import { headerWithId } from '../../../../lib/org_utils';
import {
  DIRECTION_LOCK_DISTANCE,
  SWIPE_ACTIONS,
  SWIPE_STATES,
  isSwiping,
  moveGesture,
  releaseGesture,
  restingOffset,
  startGesture,
} from '../../../../lib/swipe_gesture';
import { getCurrentTimestamp, millisDuration } from '../../../../lib/timestamps';
import { Map } from 'immutable';
import { shareContent } from '../../../../lib/share_utils';
import { exportHeaderWithSubheaders } from '../../../../lib/export_org';

const SPRING = { stiffness: 300 };

class Header extends PureComponent {
  constructor(props) {
    super(props);

    _.bindAll(this, [
      'handleRef',
      'handleMouseDown',
      'handleTouchStart',
      'handleTouchCancel',
      'handleHeaderClick',
      'handleShowTitleModal',
      'handleShowDescriptionModal',
      'handleShowTagsModal',
      'handleShowPropertyListEditorModal',
      'handleNarrow',
      'handleWiden',
      'handleAddNewHeader',
      'handleRest',
      'handleDeadlineClick',
      'handleClockInOutClick',
      'handleScheduledClick',
      'handleShareHeaderClick',
      'handleRefileHeaderRequest',
      'handleArchiveHeader',
      'handleActionDrawerRest',
      'handleAddNoteClick',
      'handleDuplicateHeader',
      'handleArchiveSwipeAction',
      'handleDeleteSwipeAction',
    ]);

    this.state = {
      // The swipe gesture of src/lib/swipe_gesture.js, while the pointer is down
      gesture: null,
      containerWidth: null,
      isPlayingRemoveAnimation: false,
      heightBeforeRemove: null,
      isArchivePending: false,
    };

    // The current gesture, also between renders: handlers of one event
    // may run before the state is updated.
    this.gesture = null;

    // Store member callbacks handling global mouse/touch events to be able to handle dragging
    // interactions outside of the current component.
    this.globalMouseMoveHandler = this.handleMouseMove.bind(this);
    this.globalMouseUpHandler = this.handleMouseUp.bind(this);
    this.globalTouchMoveHandler = this.handleTouchMove.bind(this);
    this.globalTouchEndHandler = this.handleTouchEnd.bind(this);
  }

  addGlobalDragHandlers() {
    // Begin listening for global mouse/touch events after dragging begins.
    // The touchmove listener is not passive: a horizontal swipe cancels it,
    // so that the page does not scroll.
    window.addEventListener('mousemove', this.globalMouseMoveHandler);
    window.addEventListener('mouseup', this.globalMouseUpHandler);
    window.addEventListener('touchmove', this.globalTouchMoveHandler, { passive: false });
    window.addEventListener('touchend', this.globalTouchEndHandler);
  }

  removeGlobalDragHandlers() {
    // Stop listening for global mouse/touch events after dragging ends
    window.removeEventListener('mousemove', this.globalMouseMoveHandler);
    window.removeEventListener('mouseup', this.globalMouseUpHandler);
    window.removeEventListener('touchmove', this.globalTouchMoveHandler);
    window.removeEventListener('touchend', this.globalTouchEndHandler);
  }

  componentDidMount() {
    if (this.containerDiv) {
      this.setState({ containerWidth: this.containerDiv.offsetWidth });
    }
  }

  componentWillUnmount() {
    this.isUnmounted = true;
    this.removeGlobalDragHandlers();
    if (this.props.isSwipeOpen) {
      this.props.onSwipeClose(this.props.header.get('id'));
    }
  }

  handleRef(containerDiv) {
    this.containerDiv = containerDiv;
    this.props.onRef(containerDiv);
  }

  prefersReducedMotion() {
    return !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // The width of the row without the swipe offset (the row gets wider as
  // it moves to the left).
  rowWidth() {
    const offset = parseFloat(this.containerDiv.style.marginLeft) || 0;
    return this.containerDiv.offsetWidth + offset;
  }

  canSwipe(targetElement) {
    return (
      !this.props.shouldDisableActions &&
      !targetElement?.closest('.table-part') &&
      !this.state.isPlayingRemoveAnimation &&
      !this.state.isArchivePending &&
      !!this.containerDiv
    );
  }

  setGesture(gesture) {
    this.gesture = gesture;
    this.setState({ gesture });
  }

  // Long-pressing an icon in the header action drawer is the icon's own
  // gesture (e.g. duplicating the header), not a header reorder.
  isInActionDrawer(target) {
    return !!target?.closest('.header-action-drawer-container');
  }

  // The buttons Archive and Delete behind an open row handle their taps
  // themselves; a swipe that starts on them moves the row.
  isOnSwipeActionButton(target) {
    return !!target?.closest('.swipe-action-button');
  }

  handlePointerStart(x, y, target, isTouch) {
    this.isPressOnSwipeActionButton = this.isOnSwipeActionButton(target);
    // A press that cannot swipe, e.g. on a table, still closes an open row
    this.press = {
      x,
      y,
      isOpen: !!this.props.isSwipeOpen,
      isArchivePending: this.state.isArchivePending,
    };
    if (!this.isInActionDrawer(target) && !this.isPressOnSwipeActionButton) {
      this.props.onLongPressPointerStart(this.props.header.get('id'), x, y);
    }
    this.addGlobalDragHandlers();

    this.setGesture(
      this.canSwipe(target)
        ? startGesture({
            x,
            y,
            time: Date.now(),
            rowWidth: this.rowWidth(),
            isOpen: !!this.props.isSwipeOpen,
            isTouch,
          })
        : null
    );
  }

  handlePointerMove(x, y) {
    if (!this.gesture) {
      return;
    }

    if (this.props.isLongPressDragging) {
      this.setGesture(null);
      return;
    }

    const previous = this.gesture;
    const gesture = moveGesture(previous, { x, y, time: Date.now() });
    if (gesture.state === previous.state && gesture.offset === previous.offset) {
      this.gesture = gesture;
      return;
    }

    // Scrolling closes an open row
    if (gesture.state === SWIPE_STATES.SCROLLING && gesture.isOpen) {
      this.props.onSwipeClose(this.props.header.get('id'));
    }

    this.setGesture(gesture);
  }

  handlePointerEnd(x, y, isTouch) {
    const wasReordering = this.props.isLongPressDragging;
    this.removeGlobalDragHandlers();
    this.props.onLongPressPointerEnd();

    const gesture = this.gesture;
    const press = this.press;
    this.press = null;
    this.setGesture(null);
    if (wasReordering) {
      return;
    }
    if (!gesture) {
      this.handlePressWithoutGesture(press, x, y);
      return;
    }

    const isTap = gesture.state === SWIPE_STATES.PENDING;
    if (isTap && this.isPressOnSwipeActionButton) {
      return;
    }

    const headerId = this.props.header.get('id');
    const action = releaseGesture(gesture, { x, y, time: Date.now() });

    // A tap that closes the row does nothing else, and the click that
    // ends a swipe with the mouse neither selects the header nor taps a
    // button.
    if ((isTap && gesture.isOpen) || (!isTouch && isSwiping(gesture))) {
      this.props.onSwallowNextClick();
    }

    switch (action) {
      case SWIPE_ACTIONS.ADVANCE:
        this.props.org.advanceTodoState(headerId, this.props.shouldLogIntoDrawer);
        break;
      case SWIPE_ACTIONS.DELETE:
        this.startRemoveAnimation();
        break;
      case SWIPE_ACTIONS.OPEN:
        if (!this.props.isSwipeOpen) {
          this.props.onSwipeOpen(headerId);
        }
        break;
      case SWIPE_ACTIONS.CLOSE:
        if (this.props.isSwipeOpen) {
          this.props.onSwipeClose(headerId);
        }
        break;
      default:
        break;
    }
  }

  // A press on the row that started no swipe. While Archive is pending,
  // it does nothing at all. A tap on an open row (also on a table in it,
  // or at the left screen edge) closes the row and does nothing else.
  handlePressWithoutGesture(press, x, y) {
    if (!press) {
      return;
    }
    if (press.isArchivePending) {
      this.props.onSwallowNextClick();
      return;
    }
    const isTap = Math.max(Math.abs(x - press.x), Math.abs(y - press.y)) < DIRECTION_LOCK_DISTANCE;
    if (press.isOpen && isTap && this.props.isSwipeOpen) {
      this.props.onSwallowNextClick();
      this.props.onSwipeClose(this.props.header.get('id'));
    }
  }

  handlePointerCancel() {
    this.press = null;
    this.removeGlobalDragHandlers();
    this.props.onLongPressPointerEnd();
    this.setGesture(null);
  }

  handleMouseDown(event) {
    this.handlePointerStart(event.clientX, event.clientY, event.target, false);
  }

  handleMouseMove(event) {
    this.handlePointerMove(event.clientX, event.clientY);
  }

  handleMouseUp(event) {
    this.handlePointerEnd(event.clientX, event.clientY, false);
  }

  handleTouchStart(event) {
    const touch = event.changedTouches[0];
    this.handlePointerStart(touch.clientX, touch.clientY, event.target, true);
  }

  handleTouchMove(event) {
    const touch = event.changedTouches[0];
    this.handlePointerMove(touch.clientX, touch.clientY);

    // A horizontal swipe does not scroll the page
    if (isSwiping(this.gesture) && event.cancelable) {
      event.preventDefault();
    }
  }

  handleTouchEnd(event) {
    const touch = event.changedTouches[0];
    this.handlePointerEnd(touch.clientX, touch.clientY, true);
  }

  handleTouchCancel() {
    this.handlePointerCancel();
  }

  startRemoveAnimation() {
    if (this.prefersReducedMotion()) {
      this.props.org.removeHeader(this.props.header.get('id'));
      return;
    }

    this.setState({
      isPlayingRemoveAnimation: true,
      heightBeforeRemove: this.containerDiv.offsetHeight,
      containerWidth: this.rowWidth(),
    });
  }

  handleDeleteSwipeAction() {
    if (this.state.isArchivePending || this.state.isPlayingRemoveAnimation) {
      return;
    }
    this.startRemoveAnimation();
  }

  // Archives like the long-press on the refile icon. The action shows its
  // own messages; when it does not archive, the row closes.
  handleArchiveSwipeAction() {
    if (this.state.isArchivePending || this.state.isPlayingRemoveAnimation) {
      return;
    }
    const headerId = this.props.header.get('id');
    const finish = (isArchived) => {
      if (this.isUnmounted) {
        return;
      }
      this.setState({ isArchivePending: false });
      if (!isArchived) {
        this.props.onSwipeClose(headerId);
      }
    };

    this.setState({ isArchivePending: true });
    Promise.resolve(this.props.syncBackend.archiveHeader(this.props.path, headerId)).then(
      finish,
      () => finish(false)
    );
  }

  handleHeaderClick(event) {
    const classList = event.target.classList;
    if (classList.contains('header') || classList.contains('header__bullet')) {
      const { header, hasContent, isSelected, closeSubheadersRecursively } = this.props;

      if (hasContent && (!header.get('opened') || isSelected)) {
        this.props.org.toggleHeaderOpened(header.get('id'), closeSubheadersRecursively);
      }

      this.props.org.selectHeader(header.get('id'));
    }
  }

  handleShowTitleModal() {
    this.props.base.activatePopup('title-editor');
  }

  handleShowDescriptionModal() {
    this.props.base.activatePopup('description-editor');
  }

  handleShowTagsModal() {
    this.props.base.activatePopup('tags-editor');
  }

  handleShowPropertyListEditorModal() {
    this.props.base.activatePopup('property-list-editor');
  }

  handleNarrow() {
    this.props.org.narrowHeader(this.props.header.get('id'));
  }

  handleWiden() {
    this.props.org.widenHeader();
  }

  handleAddNewHeader() {
    this.props.org.addHeaderAndEdit(this.props.header.get('id'));
  }

  handleDuplicateHeader() {
    this.props.org.duplicateHeader(this.props.header.get('id'));
  }

  handleRest() {
    if (this.state.isPlayingRemoveAnimation) {
      this.props.org.removeHeader(this.props.header.get('id'));
    }
  }

  handleDeadlineAndScheduledClick(planningType) {
    const { header } = this.props;
    const popupType = {
      DEADLINE: 'deadline-editor',
      SCHEDULED: 'scheduled-editor',
    }[planningType];

    const existingDeadlinePlanningItemIndex = header
      .get('planningItems', [])
      .findIndex((planningItem) => planningItem.get('type') === planningType);

    this.props.base.activatePopup(popupType, {
      headerId: header.get('id'),
      planningItemIndex: existingDeadlinePlanningItemIndex,
    });

    this.props.org.openHeader(header.get('id'));
  }

  handleDeadlineClick() {
    this.handleDeadlineAndScheduledClick('DEADLINE');
  }

  handleClockInOutClick() {
    const { header } = this.props;
    const logBook = header.get('logBookEntries', []);
    const existingClockIndex = logBook.findIndex((entry) => entry.get('end') === null);
    const now = getCurrentTimestamp({ isActive: false, withStartTime: true });
    if (existingClockIndex !== -1) {
      this.props.org.setLogEntryStop(
        header.get('id'),
        logBook.getIn([existingClockIndex, 'id']),
        now
      );
    } else {
      this.props.org.createLogEntryStart(header.get('id'), now);
    }
  }

  handleScheduledClick() {
    this.handleDeadlineAndScheduledClick('SCHEDULED');
  }

  handleShareHeaderClick() {
    const { header, headers } = this.props;

    const titleLine = header.get('titleLine');
    const todoKeyword = titleLine.get('todoKeyword');
    const title = titleLine.get('rawTitle').trim();
    const fullTitle = todoKeyword ? `${todoKeyword} ${title}` : title;

    // Export header with all sub-headers
    const content = exportHeaderWithSubheaders(header, headers, {
      includeSubheaders: true,
      recursive: true,
      includeTitle: true,
      dontIndent: false,
    });

    // Use Web Share API with fallback to email
    shareContent({
      title: fullTitle,
      text: content,
    });
  }

  handleAddNoteClick() {
    this.props.base.activatePopup('note-editor');
  }

  handlePopupClose() {
    this.props.base.closePopup();
  }

  handleRefileHeaderRequest() {
    this.props.base.activatePopup('refile');
  }

  componentDidUpdate(prevProps) {
    if (prevProps.isSelected !== this.props.isSelected) {
      this.markActionDrawerAtRest(false);
    }
  }

  // For tests: mark the action drawer with data-at-rest="true" while it
  // does not move. Set on the DOM node, so that no re-render is needed.
  markActionDrawerAtRest(isAtRest) {
    const drawer =
      this.containerDiv && this.containerDiv.querySelector('.header-action-drawer-container');
    if (drawer) {
      drawer.dataset.atRest = isAtRest;
    }
  }

  // The action drawer has finished opening (or closing).
  handleActionDrawerRest() {
    this.markActionDrawerAtRest(true);
  }

  handleArchiveHeader() {
    this.props.syncBackend.archiveHeader(this.props.path, this.props.header.get('id'));
  }

  render() {
    const {
      header,
      headerIndex,
      color,
      hasContent,
      isSelected,
      bulletStyle,
      narrowedHeader,
      isNarrowed,
      shouldDisableActions,
      showClockDisplay,
      showDeadlineDisplay,
    } = this.props;
    const indentLevel = !!narrowedHeader
      ? header.get('nestingLevel') - narrowedHeader.get('nestingLevel') + 1
      : header.get('nestingLevel');

    const headerDeadlineMap = header
      .get('planningItems')
      .filter((p) => p.get('type') === 'DEADLINE')
      .map((p) => p.get('timestamp'))
      .get(0);

    let isOverdue = false;
    let deadlineString = '';
    if (showDeadlineDisplay && headerDeadlineMap) {
      const year = headerDeadlineMap.get('year');
      const month = headerDeadlineMap.get('month');
      const day = headerDeadlineMap.get('day');
      // Ensure parts are parsed as integers for Date constructor
      const deadlineDate = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));

      const today = new Date();
      today.setHours(0, 0, 0, 0); // Normalize today to midnight for date-only comparison

      isOverdue = deadlineDate < today;
      deadlineString = `${year}-${month}-${day}`;
    }

    const clockDisplayString =
      showClockDisplay && header.get('totalTimeLoggedRecursive') !== 0
        ? millisDuration(header.get('totalTimeLoggedRecursive'))
        : '';

    const { gesture, isPlayingRemoveAnimation, containerWidth, isArchivePending } = this.state;
    const { isSwipeOpen } = this.props;
    // With reduced motion, the row jumps to its position
    const animated = this.prefersReducedMotion()
      ? (value) => value
      : (value) => spring(value, SPRING);
    const isAdvanceArmed = !!gesture && gesture.state === SWIPE_STATES.ADVANCE_ARMED;
    const isDeleteArmed =
      (!!gesture && gesture.state === SWIPE_STATES.DELETE_ARMED) || isPlayingRemoveAnimation;

    const marginLeft = isSwiping(gesture)
      ? gesture.offset
      : isPlayingRemoveAnimation
      ? animated(-1 * containerWidth)
      : animated(restingOffset(isSwipeOpen));

    const style = {
      paddingLeft: 20 * indentLevel,
      marginLeft,
      heightFactor: isPlayingRemoveAnimation ? animated(0) : 1,
    };

    const className = classNames('header', {
      'header--selected': isSelected,
      'header--removing': isPlayingRemoveAnimation,
      'header--long-press-dragging': this.props.isDraggedForReorder,
      'header--reorder-drop-before':
        this.props.isReorderDropTarget && this.props.reorderDropPosition === 'before',
      'header--reorder-drop-after':
        this.props.isReorderDropTarget && this.props.reorderDropPosition === 'after',
    });

    const logBookEntries = header
      .get('logBookEntries')
      .filter((entry) => entry.get('raw') === undefined);
    const hasActiveClock =
      logBookEntries.size !== 0 && logBookEntries.filter((entry) => !entry.get('end')).size !== 0;

    return (
      <Motion style={style} onRest={this.handleRest}>
        {(interpolatedStyle) => {
          const swipedDistance = interpolatedStyle.marginLeft;
          // The width uncovered by the row on either side
          const advanceWidth = Math.max(0, swipedDistance);
          const buttonsWidth = Math.max(0, -swipedDistance);

          const { heightFactor, ...headerStyle } = interpolatedStyle;

          if (isPlayingRemoveAnimation) {
            headerStyle.height = this.state.heightBeforeRemove * heightFactor;
          }

          if (this.props.isDraggedForReorder) {
            headerStyle.transform = `translateY(${this.props.reorderDragOffsetY}px)`;
            headerStyle.zIndex = 10;
          }

          return (
            <div
              className={className}
              style={headerStyle}
              ref={this.handleRef}
              data-header-id={header.get('id')}
              onClick={this.handleHeaderClick}
              onMouseDown={this.handleMouseDown}
              onTouchStart={this.handleTouchStart}
              onTouchCancel={this.handleTouchCancel}
            >
              <div
                className={classNames('left-swipe-action-container', {
                  'left-swipe-action-container--armed': isAdvanceArmed,
                })}
                style={{ width: advanceWidth }}
              >
                {advanceWidth > 30 && (
                  <i className="fas fa-check swipe-action-container__icon swipe-action-container__icon--left" />
                )}
              </div>
              {(buttonsWidth > 0 || isSwipeOpen) && (
                <div
                  className={classNames('right-swipe-action-container', {
                    'right-swipe-action-container--delete-armed': isDeleteArmed,
                  })}
                  style={{ width: buttonsWidth }}
                  aria-hidden={!isSwipeOpen}
                >
                  <button
                    type="button"
                    className="swipe-action-button swipe-action-button--archive"
                    aria-label="Archive"
                    aria-disabled={isArchivePending}
                    aria-busy={isArchivePending}
                    tabIndex={isSwipeOpen ? 0 : -1}
                    data-testid="swipe-action-archive"
                    onClick={this.handleArchiveSwipeAction}
                  >
                    <i className={isArchivePending ? 'fas fa-spinner fa-spin' : 'fas fa-archive'} />
                    <span className="swipe-action-button__label">Archive</span>
                  </button>
                  <button
                    type="button"
                    className="swipe-action-button swipe-action-button--delete"
                    aria-label="Delete"
                    aria-disabled={isArchivePending}
                    tabIndex={isSwipeOpen ? 0 : -1}
                    data-testid="swipe-action-delete"
                    onClick={this.handleDeleteSwipeAction}
                  >
                    <i className="fas fa-trash-alt" />
                    <span className="swipe-action-button__label">Delete</span>
                  </button>
                </div>
              )}

              <div style={{ marginLeft: -16, color }} className="header__bullet">
                {bulletStyle === 'Fancy' ? '●' : '*'}
              </div>
              <TitleLine
                header={header}
                color={color}
                hasContent={hasContent}
                isSelected={isSelected}
                shouldDisableExplicitWidth={swipedDistance === 0}
                shouldDisableActions={shouldDisableActions}
                addition={clockDisplayString}
                showDeadlineDisplay={showDeadlineDisplay}
                headerDeadlineMap={headerDeadlineMap}
                deadlineString={deadlineString}
                isOverdue={isOverdue}
              />

              <Collapse
                isOpened={isSelected && !shouldDisableActions}
                onRest={this.handleActionDrawerRest}
                springConfig={{ stiffness: 300 }}
                style={{ marginRight: buttonsWidth }}
              >
                <HeaderActionDrawer
                  onTitleClick={this.handleShowTitleModal}
                  onDescriptionClick={this.handleShowDescriptionModal}
                  isNarrowed={isNarrowed}
                  onTagsClick={this.handleShowTagsModal}
                  onPropertiesClick={this.handleShowPropertyListEditorModal}
                  onNarrow={this.handleNarrow}
                  onWiden={this.handleWiden}
                  onAddNewHeader={this.handleAddNewHeader}
                  onDeadlineClick={this.handleDeadlineClick}
                  onClockInOutClick={this.handleClockInOutClick}
                  onScheduledClick={this.handleScheduledClick}
                  hasActiveClock={hasActiveClock}
                  onShareHeader={this.handleShareHeaderClick}
                  onRefileHeader={this.handleRefileHeaderRequest}
                  onArchiveHeader={this.handleArchiveHeader}
                  onAddNote={this.handleAddNoteClick}
                  onDuplicateHeader={this.handleDuplicateHeader}
                />
              </Collapse>

              <HeaderContent
                header={header}
                headerIndex={headerIndex}
                shouldDisableActions={shouldDisableActions}
              />
            </div>
          );
        }}
      </Motion>
    );
  }
}

const mapStateToProps = (state, ownProps) => {
  const path = state.org.present.get('path');
  const file = state.org.present.getIn(['files', path], Map());
  const narrowedHeader = !!file.get('narrowedHeaderId')
    ? headerWithId(file.get('headers'), file.get('narrowedHeaderId'))
    : null;

  return {
    path,
    bulletStyle: state.base.get('bulletStyle'),
    shouldLogIntoDrawer: state.base.get('shouldLogIntoDrawer'),
    closeSubheadersRecursively: state.base.get('closeSubheadersRecursively'),
    narrowedHeader,
    isNarrowed: !!narrowedHeader && narrowedHeader.get('id') === ownProps.header.get('id'),
    showClockDisplay: state.org.present.get('showClockDisplay'),
    showDeadlineDisplay: state.base.get('showDeadlineDisplay'),
    headers: file.get('headers'),
  };
};

const mapDispatchToProps = (dispatch) => ({
  org: bindActionCreators(orgActions, dispatch),
  base: bindActionCreators(baseActions, dispatch),
  syncBackend: bindActionCreators(syncBackendActions, dispatch),
});

export default connect(mapStateToProps, mapDispatchToProps)(Header);

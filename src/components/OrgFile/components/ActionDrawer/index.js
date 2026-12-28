import React, { Fragment, useState, useMemo, useRef } from 'react';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';

import { Motion, spring } from 'react-motion';

import './stylesheet.css';

import { List, Map } from 'immutable';

import * as orgActions from '../../../../actions/org';
import * as captureActions from '../../../../actions/capture';
import * as baseActions from '../../../../actions/base';

import sampleCaptureTemplates from '../../../../lib/sample_capture_templates';

import ActionButton from './components/ActionButton/';
import { determineIncludedFiles } from '../../../../reducers/org';

const ActionDrawer = ({
  org,
  selectedHeaderId,
  base,
  staticFile,
  captureTemplates,
  path,
  selectedTableCellId,
  selectedListItemId,
  isLoading,
  online,
  shouldDisableSyncButtons,
  isNarrowedHeaderActive,
  activeClocks,
  visualStyle,
}) => {
  const [isDisplayingArrowButtons, setIsDisplayingArrowButtons] = useState(false);
  const [isDisplayingCaptureButtons, setIsDisplayingCaptureButtons] = useState(false);

  const mainArrowButton = useRef(null);

  const mainArrowButtonBoundingRect = useMemo(
    () => (!!mainArrowButton.current ? mainArrowButton.current.getBoundingClientRect() : null),
    [mainArrowButton]
  );

  const handleUpClick = () =>
    !!selectedHeaderId
      ? org.moveHeaderUp(selectedHeaderId)
      : !!selectedTableCellId
      ? org.moveTableRowUp()
      : org.moveListItemUp();

  const handleDownClick = () =>
    !!selectedHeaderId
      ? org.moveHeaderDown(selectedHeaderId)
      : !!selectedTableCellId
      ? org.moveTableRowDown()
      : org.moveListItemDown();

  const handleLeftClick = () =>
    !!selectedHeaderId
      ? org.moveHeaderLeft(selectedHeaderId)
      : !!selectedTableCellId
      ? org.moveTableColumnLeft()
      : org.moveListItemLeft();

  const handleRightClick = () =>
    !!selectedHeaderId
      ? org.moveHeaderRight(selectedHeaderId)
      : !!selectedTableCellId
      ? org.moveTableColumnRight()
      : org.moveListItemRight();

  const handleMoveSubtreeLeftClick = () =>
    !!selectedHeaderId ? org.moveSubtreeLeft(selectedHeaderId) : org.moveListSubtreeLeft();

  const handleMoveSubtreeRightClick = () =>
    !!selectedHeaderId ? org.moveSubtreeRight(selectedHeaderId) : org.moveListSubtreeRight();

  const handleCaptureButtonClick = (template) => () => {
    setIsDisplayingCaptureButtons(false);
    base.activatePopup('capture', {
      templateId: template.get('id'),
      templateDescription: template.get('description'),
    });
  };

  const getSampleCaptureTemplates = () => sampleCaptureTemplates;

  const getAvailableCaptureTemplates = () =>
    staticFile === 'sample'
      ? getSampleCaptureTemplates()
      : captureTemplates.filter(
          (template) =>
            template.get('isAvailableInAllOrgFiles') ||
            template
              .get('orgFilesWhereAvailable')
              .map((availablePath) =>
                availablePath.trim().startsWith('/')
                  ? availablePath.trim()
                  : '/' + availablePath.trim()
              )
              .includes((path || '').trim())
        );

  const handleSync = () => org.sync({ forceAction: 'manual' });

  const handleAgendaClick = () => base.activatePopup('agenda');

  const handleMainArrowButtonClick = () => setIsDisplayingArrowButtons(!isDisplayingArrowButtons);

  const handleSearchButtonClick = () => {
    base.activatePopup('search');
  };

  const handleEditTitleClick = () => base.activatePopup('title-editor');

  const handleEditDescriptionClick = () => base.activatePopup('description-editor');

  const handleAddHeaderClick = () => org.addHeaderAndEdit(selectedHeaderId);

  const handleAddNestedHeaderClick = () => org.addNestedHeaderAndEdit(selectedHeaderId);

  const handleNarrowClick = () =>
    isNarrowedHeaderActive ? org.widenHeader() : org.narrowHeader(selectedHeaderId);

  const renderSyncButton = () => (
    <ActionButton
      iconName="cloud"
      subIconName="sync-alt"
      additionalClassName="action-drawer__btn--sync"
      shouldSpinSubIcon={isLoading}
      isDisabled={shouldDisableSyncButtons || !online}
      onClick={handleSync}
      style={{
        opacity: isDisplayingArrowButtons || isDisplayingCaptureButtons ? 0 : 1,
        pointerEvents: isDisplayingArrowButtons || isDisplayingCaptureButtons ? 'none' : 'all',
      }}
      tooltip="Sync changes"
    />
  );

  const renderAgendaButton = () => (
    <ActionButton
      iconName="calendar-alt"
      isDisabled={false}
      onClick={handleAgendaClick}
      style={{
        opacity: isDisplayingArrowButtons || isDisplayingCaptureButtons ? 0 : 1,
        pointerEvents: isDisplayingArrowButtons || isDisplayingCaptureButtons ? 'none' : 'all',
      }}
      tooltip="Show agenda"
    />
  );

  const renderSearchButton = () => (
    <ActionButton
      iconName="search"
      isDisabled={false}
      onClick={handleSearchButtonClick}
      additionalClassName={activeClocks !== 0 ? 'active-clock-indicator' : undefined}
      style={{
        opacity: isDisplayingArrowButtons || isDisplayingCaptureButtons ? 0 : 1,
        position: 'relative',
        zIndex: 1,
        pointerEvents: isDisplayingArrowButtons || isDisplayingCaptureButtons ? 'none' : 'all',
      }}
      tooltip="Show Search / Task List"
    />
  );

  const renderModernSubtreeButtons = () => {
    const hasMoveTarget = !!selectedHeaderId || !!selectedTableCellId || !!selectedListItemId;
    if (selectedTableCellId || !selectedListItemId || !hasMoveTarget) {
      return null;
    }

    return (
      <Fragment>
        <ActionButton
          additionalClassName="action-drawer__movement-button"
          iconName="chevron-right"
          subIconName={selectedListItemId ? 'list' : null}
          isDisabled={!hasMoveTarget}
          onClick={handleMoveSubtreeRightClick}
          tooltip="Move entire subtree right"
          dataTestId="modern-move-subtree-right"
        />
        <ActionButton
          additionalClassName="action-drawer__movement-button"
          iconName="chevron-left"
          subIconName={selectedListItemId ? 'list' : null}
          isDisabled={!hasMoveTarget}
          onClick={handleMoveSubtreeLeftClick}
          tooltip="Move entire subtree left"
          dataTestId="modern-move-subtree-left"
        />
      </Fragment>
    );
  };

  const handleMainCaptureButtonClick = () => {
    if (!isDisplayingCaptureButtons && getAvailableCaptureTemplates().size === 0) {
      alert(
        `You don't have any capture templates set up for this file! Add some in Settings > Capture Templates`
      );
      return;
    }

    setIsDisplayingCaptureButtons(!isDisplayingCaptureButtons);
  };

  const renderCaptureButtons = () => {
    const availableCaptureTemplates = getAvailableCaptureTemplates();

    const baseCaptureButtonStyle = {
      position: 'absolute',
      zIndex: 0,
      left: 0,
      opacity: isDisplayingArrowButtons ? 0 : 1,
    };
    if (!isDisplayingCaptureButtons) {
      baseCaptureButtonStyle.boxShadow = 'none';
    }

    const mainButtonStyle = {
      opacity: isDisplayingArrowButtons ? 0 : 1,
      position: 'relative',
      zIndex: 1,
    };

    if (visualStyle === 'Modern') {
      return (
        <div className="action-drawer__capture-buttons-container action-drawer__capture-buttons-container--modern">
          <ActionButton
            iconName={isDisplayingCaptureButtons ? 'times' : 'inbox'}
            isDisabled={false}
            onClick={handleMainCaptureButtonClick}
            style={mainButtonStyle}
            dataTestId="capture-main-button"
            tooltip={
              isDisplayingCaptureButtons ? 'Hide capture templates' : 'Show capture templates'
            }
          />

          {isDisplayingCaptureButtons &&
            availableCaptureTemplates.map((template) => (
              <ActionButton
                key={template.get('id')}
                letter={template.get('letter')}
                iconName={template.get('iconName')}
                isDisabled={false}
                onClick={handleCaptureButtonClick(template)}
                dataTestId={`capture-template-${template
                  .get('description')
                  .toLowerCase()
                  .replace(/\s+/g, '-')}`}
                tooltip={`Activate "${template.get('description')}" capture template`}
              />
            ))}
        </div>
      );
    }

    const animatedStyle = {
      bottom: spring(isDisplayingCaptureButtons ? 70 : 0, { stiffness: 300 }),
    };

    return (
      <Motion style={animatedStyle}>
        {(style) => (
          <div className="action-drawer__capture-buttons-container">
            <ActionButton
              iconName={isDisplayingCaptureButtons ? 'times' : 'plus'}
              isDisabled={false}
              onClick={handleMainCaptureButtonClick}
              style={mainButtonStyle}
              dataTestId="capture-main-button"
              tooltip={
                isDisplayingCaptureButtons ? 'Hide capture templates' : 'Show capture templates'
              }
            />

            {availableCaptureTemplates.map((template, index) => (
              <ActionButton
                key={template.get('id')}
                letter={template.get('letter')}
                iconName={template.get('iconName')}
                isDisabled={false}
                onClick={handleCaptureButtonClick(template)}
                style={{ ...baseCaptureButtonStyle, bottom: style.bottom * (index + 1) }}
                dataTestId={`capture-template-${template
                  .get('description')
                  .toLowerCase()
                  .replace(/\s+/g, '-')}`}
                tooltip={`Activate "${template.get('description')}" capture template`}
              />
            ))}
          </div>
        )}
      </Motion>
    );
  };

  const renderMovementButtons = () => {
    const baseArrowButtonStyle = {
      opacity: isDisplayingCaptureButtons ? 0 : 1,
    };
    if (!isDisplayingArrowButtons) {
      baseArrowButtonStyle.boxShadow = 'none';
    }

    let centerXOffset = 0;
    if (!!mainArrowButtonBoundingRect) {
      centerXOffset =
        window.screen.width / 2 -
        (mainArrowButtonBoundingRect.x + mainArrowButtonBoundingRect.width / 2);
    }

    const animatedStyles = {
      centerXOffset: spring(isDisplayingArrowButtons ? centerXOffset : 0, { stiffness: 300 }),
      topRowYOffset: spring(isDisplayingArrowButtons ? 150 : 0, { stiffness: 300 }),
      bottomRowYOffset: spring(isDisplayingArrowButtons ? 80 : 0, { stiffness: 300 }),
      firstColumnXOffset: spring(isDisplayingArrowButtons ? 70 : 0, {
        stiffness: 300,
      }),
      secondColumnXOffset: spring(isDisplayingArrowButtons ? 140 : 0, {
        stiffness: 300,
      }),
    };

    let subIconNameStr = null;
    let tooltipUpStr = 'Move header up';
    let tooltipDownStr = 'Move header down';
    let tooltipLeftStr = 'Move header left';
    let tooltipRightStr = 'Move header right';
    if (!!selectedTableCellId) {
      subIconNameStr = 'table';
      tooltipUpStr = 'Move row up';
      tooltipDownStr = 'Move row down';
      tooltipLeftStr = 'Move column left';
      tooltipRightStr = 'Move column right';
    } else if (!!selectedListItemId) {
      subIconNameStr = 'list';
      tooltipUpStr = 'Move list up';
      tooltipDownStr = 'Move list down';
      tooltipLeftStr = 'Move list left';
      tooltipRightStr = 'Move list right';
    }

    if (visualStyle === 'Modern') {
      const hasMoveTarget = !!selectedHeaderId || !!selectedTableCellId || !!selectedListItemId;
      const isOnlyHeaderSelected =
        !!selectedHeaderId && !selectedTableCellId && !selectedListItemId;

      return (
        <div className="action-drawer__movement-buttons">
          <ActionButton
            additionalClassName="action-drawer__movement-button"
            iconName="arrow-right"
            subIconName={subIconNameStr}
            isDisabled={!hasMoveTarget}
            onClick={isOnlyHeaderSelected ? handleMoveSubtreeRightClick : handleRightClick}
            tooltip={isOnlyHeaderSelected ? 'Move entire subtree right' : tooltipRightStr}
            dataTestId="modern-move-right"
          />
          <ActionButton
            additionalClassName="action-drawer__movement-button"
            iconName="arrow-left"
            subIconName={subIconNameStr}
            isDisabled={!hasMoveTarget}
            onClick={isOnlyHeaderSelected ? handleMoveSubtreeLeftClick : handleLeftClick}
            tooltip={isOnlyHeaderSelected ? 'Move entire subtree left' : tooltipLeftStr}
            dataTestId="modern-move-left"
          />
          <ActionButton
            additionalClassName="action-drawer__movement-button"
            iconName="arrow-up"
            subIconName={subIconNameStr}
            isDisabled={!hasMoveTarget}
            onClick={handleUpClick}
            tooltip={tooltipUpStr}
            dataTestId="modern-move-up"
          />
          <ActionButton
            additionalClassName="action-drawer__movement-button"
            iconName="arrow-down"
            subIconName={subIconNameStr}
            isDisabled={!hasMoveTarget}
            onClick={handleDownClick}
            tooltip={tooltipDownStr}
            dataTestId="modern-move-down"
          />
          {renderModernSubtreeButtons()}
        </div>
      );
    }

    return (
      <Motion style={animatedStyles}>
        {(style) => (
          <div
            className="action-drawer__arrow-buttons-container"
            style={{
              left: style.centerXOffset,
              pointerEvents: isDisplayingCaptureButtons ? 'none' : 'all',
            }}
          >
            <ActionButton
              additionalClassName="action-drawer__arrow-button"
              iconName="arrow-up"
              subIconName={subIconNameStr}
              isDisabled={false}
              onClick={handleUpClick}
              style={{ ...baseArrowButtonStyle, bottom: style.topRowYOffset }}
              tooltip={tooltipUpStr}
            />
            <ActionButton
              additionalClassName="action-drawer__arrow-button"
              iconName="arrow-down"
              subIconName={subIconNameStr}
              isDisabled={false}
              onClick={handleDownClick}
              style={{ ...baseArrowButtonStyle, bottom: style.bottomRowYOffset }}
              tooltip={tooltipDownStr}
            />
            <ActionButton
              additionalClassName="action-drawer__arrow-button"
              iconName="arrow-left"
              subIconName={subIconNameStr}
              isDisabled={false}
              onClick={handleLeftClick}
              style={{
                ...baseArrowButtonStyle,
                bottom: style.bottomRowYOffset,
                right: style.firstColumnXOffset,
              }}
              tooltip={tooltipLeftStr}
            />
            <ActionButton
              additionalClassName="action-drawer__arrow-button"
              iconName="arrow-right"
              subIconName={subIconNameStr}
              isDisabled={false}
              onClick={handleRightClick}
              style={{
                ...baseArrowButtonStyle,
                bottom: style.bottomRowYOffset,
                left: style.firstColumnXOffset,
              }}
              tooltip={tooltipRightStr}
            />
            {!selectedTableCellId && (
              <Fragment>
                <ActionButton
                  additionalClassName="action-drawer__arrow-button"
                  iconName="chevron-left"
                  subIconName={subIconNameStr}
                  isDisabled={false}
                  onClick={handleMoveSubtreeLeftClick}
                  style={{
                    ...baseArrowButtonStyle,
                    bottom: style.bottomRowYOffset,
                    right: style.secondColumnXOffset,
                  }}
                  tooltip="Move entire subtree left"
                />
                <ActionButton
                  additionalClassName="action-drawer__arrow-button"
                  iconName="chevron-right"
                  subIconName={subIconNameStr}
                  isDisabled={false}
                  onClick={handleMoveSubtreeRightClick}
                  style={{
                    ...baseArrowButtonStyle,
                    bottom: style.bottomRowYOffset,
                    left: style.secondColumnXOffset,
                  }}
                  tooltip="Move entire subtree right"
                />
              </Fragment>
            )}

            <ActionButton
              iconName={isDisplayingArrowButtons ? 'times' : 'arrows-alt'}
              subIconName={subIconNameStr}
              additionalClassName="action-drawer__main-arrow-button"
              isDisabled={false}
              onClick={handleMainArrowButtonClick}
              style={{
                opacity: isDisplayingCaptureButtons ? 0 : 1,
                pointerEvents: isDisplayingCaptureButtons ? 'none' : 'all',
              }}
              tooltip={isDisplayingArrowButtons ? 'Hide movement buttons' : 'Show movement buttons'}
              onRef={mainArrowButton}
            />
          </div>
        )}
      </Motion>
    );
  };

  return (
    <div
      className={`action-drawer-container nice-scroll${
        visualStyle === 'Modern'
          ? ` action-drawer-container--modern${
              isDisplayingCaptureButtons ? ' action-drawer-container--modern--capture-open' : ''
            }`
          : ''
      }`}
    >
      {
        <Fragment>
          {visualStyle === 'Modern' && (
            <Fragment>
              <ActionButton
                iconName="heading"
                isDisabled={!selectedHeaderId}
                onClick={handleEditTitleClick}
                tooltip="Edit header title"
                dataTestId="modern-edit-title"
              />
              <ActionButton
                iconName="edit"
                isDisabled={!selectedHeaderId}
                onClick={handleEditDescriptionClick}
                tooltip="Edit header description"
                dataTestId="modern-edit-description"
              />
              {renderMovementButtons()}
              <ActionButton
                iconName="plus"
                isDisabled={!selectedHeaderId}
                onClick={handleAddHeaderClick}
                tooltip="Add header below"
                dataTestId="modern-add-header"
              />
              <ActionButton
                iconName="level-down-alt"
                isDisabled={!selectedHeaderId}
                onClick={handleAddNestedHeaderClick}
                tooltip="Add nested header"
                dataTestId="modern-add-nested-header"
              />
              <ActionButton
                iconName={isNarrowedHeaderActive ? 'expand' : 'compress'}
                isDisabled={!selectedHeaderId && !isNarrowedHeaderActive}
                onClick={handleNarrowClick}
                tooltip={isNarrowedHeaderActive ? 'Widen file' : 'Narrow to subtree'}
                dataTestId="modern-toggle-narrowing"
              />
            </Fragment>
          )}

          {visualStyle === 'Modern' ? (
            <Fragment>
              {renderSearchButton()}
              {renderAgendaButton()}
              {renderSyncButton()}
            </Fragment>
          ) : (
            <Fragment>
              {renderSyncButton()}
              {renderAgendaButton()}
              {renderMovementButtons()}
              {renderSearchButton()}
            </Fragment>
          )}

          {renderCaptureButtons()}
        </Fragment>
      }
    </div>
  );
};

const mapStateToProps = (state) => {
  const path = state.org.present.get('path');
  const files = state.org.present.get('files');
  const file = state.org.present.getIn(['files', path], Map());
  const fileSettings = state.org.present.get('fileSettings');
  const searchFiles = determineIncludedFiles(files, fileSettings, path, 'includeInSearch', false);
  const activeClocks = Object.values(
    searchFiles.map((f) => (f.get('headers').size ? f.get('activeClocks') : 0)).toJS()
  ).reduce((acc, val) => (typeof val === 'number' ? acc + val : acc), 0);
  return {
    selectedHeaderId: file.get('selectedHeaderId'),
    isDirty: file.get('isDirty'),
    isNarrowedHeaderActive: !!file.get('narrowedHeaderId'),
    selectedTableCellId: file.get('selectedTableCellId'),
    selectedListItemId: file.get('selectedListItemId'),
    captureTemplates: state.capture.get('captureTemplates', List()),
    path,
    isLoading: !state.base.get('isLoading').isEmpty(),
    online: state.base.get('online'),
    activeClocks,
    visualStyle: state.base.get('visualStyle') || 'Modern',
  };
};

const mapDispatchToProps = (dispatch) => {
  return {
    org: bindActionCreators(orgActions, dispatch),
    capture: bindActionCreators(captureActions, dispatch),
    base: bindActionCreators(baseActions, dispatch),
  };
};

export default connect(mapStateToProps, mapDispatchToProps)(ActionDrawer);

import React from 'react';

import './stylesheet.css';

import classNames from 'classnames';

// With `selectedButtons` (a list of values), several buttons can be
// selected at once.
export default ({
  buttons,
  titles,
  values,
  selectedButton,
  selectedButtons,
  useEqualWidthTabs,
  onSelect,
}) => {
  const handleButtonClick = (buttonName) => () => onSelect(buttonName);

  const containerClassName = classNames('tab-buttons', {
    'tab-buttons--equal-width-tabs': useEqualWidthTabs,
  });

  const style = {
    gridTemplateColumns: useEqualWidthTabs ? `repeat(${buttons.length}, 1fr)` : null,
  };

  return (
    <div className={containerClassName} style={style}>
      {buttons.map((buttonName, index) => {
        const value = values ? values[index] : buttonName;
        const className = classNames('tab-buttons__btn', {
          'tab-buttons__btn--selected': selectedButtons
            ? selectedButtons.includes(value)
            : value === selectedButton,
        });
        // Optionally add a title
        let title = '';
        if (titles) {
          title = titles[index];
        }

        return (
          <div
            key={buttonName + index}
            title={title}
            className={className}
            onClick={handleButtonClick(value)}
          >
            {buttonName}
          </div>
        );
      })}
    </div>
  );
};

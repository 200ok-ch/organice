import React from 'react';
import { Motion, spring } from 'react-motion';
import { connect } from 'react-redux';

import { interpolateColors, readRgbaVariable, rgbaObject, rgbaString } from '../../../lib/color';

import './stylesheet.css';

const Switch = ({ isEnabled, onToggle, visualStyle }) => {
  const disabledColor =
    visualStyle === 'Modern' ? readRgbaVariable('--base2') : rgbaObject(255, 255, 255, 1);
  const enabledColor =
    visualStyle === 'Modern' ? readRgbaVariable('--blue') : rgbaObject(238, 232, 213, 1);
  const grabberTravel = visualStyle === 'Modern' ? 20 : 42;

  const switchStyle = {
    colorFactor: spring(isEnabled ? 1 : 0, { stiffness: 300 }),
  };

  const grabberStyle = {
    marginLeft: spring(isEnabled ? grabberTravel : 0, { stiffness: 300 }),
  };

  return (
    <Motion style={switchStyle}>
      {(style) => {
        const backgroundColor = rgbaString(
          interpolateColors(disabledColor, enabledColor, style.colorFactor)
        );

        return (
          <div
            className={`switch${visualStyle === 'Modern' ? ' switch--modern' : ''}`}
            style={{ backgroundColor }}
            onClick={onToggle}
          >
            <Motion style={grabberStyle}>
              {(style) => <div className="switch__grabber" style={style} />}
            </Motion>
          </div>
        );
      }}
    </Motion>
  );
};

const mapStateToProps = (state) => ({
  visualStyle: state.base.get('visualStyle') || 'Modern',
  theme: state.base.get('theme'),
  colorScheme: state.base.get('colorScheme'),
  osColorSchemeChangeCount: state.base.get('osColorSchemeChangeCount'),
});

export default connect(mapStateToProps)(Switch);

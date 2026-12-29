import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom';

import Welcome from './';

afterEach(cleanup);

describe('<Welcome />', () => {
  const renderWelcome = () =>
    render(
      <MemoryRouter>
        <Welcome />
      </MemoryRouter>
    );

  test('links to the sign-in and to the tutorial', () => {
    const { getByText } = renderWelcome();
    expect(getByText('Sign in')).toHaveAttribute('href', '/sign_in');
    expect(getByText('Try the tutorial')).toHaveAttribute('href', '/sample');
  });

  test('links to the privacy policy', () => {
    const { getByText } = renderWelcome();
    expect(getByText('Privacy policy')).toHaveAttribute(
      'href',
      'https://organice.200ok.ch/privacy-policy.html'
    );
  });
});

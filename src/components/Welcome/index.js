import React from 'react';
import { Link } from 'react-router-dom';

import './stylesheet.css';

import ExternalLink from '../UI/ExternalLink';
import { PRIVACY_POLICY_URL } from '../../util/misc';

// What signed-out users see at `/` inside the app, on the web and in the iOS
// app. The landing page for https://organice.200ok.ch is a separate, static
// site in `site/`, see adr-006.
export default () => (
  <div className="welcome-container">
    <h1 className="welcome__title">Welcome to organice</h1>
    <p>View and edit your Org mode files, and keep them in sync with your own storage.</p>

    <Link to="/sign_in" className="btn welcome__button" data-testid="welcome-sign-in">
      Sign in
    </Link>
    <Link to="/sample" className="btn btn-passive welcome__button" data-testid="welcome-tutorial">
      Try the tutorial
    </Link>
    <p className="welcome__hint">The tutorial works without signing in.</p>

    <footer className="welcome__footer">
      <ExternalLink href={PRIVACY_POLICY_URL}>Privacy policy</ExternalLink>
    </footer>
  </div>
);

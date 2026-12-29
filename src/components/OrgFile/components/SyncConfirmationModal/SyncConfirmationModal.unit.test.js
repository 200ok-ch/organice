import React from 'react';
import { render } from '@testing-library/react';

import SyncConfirmationModal from './index';

describe('SyncConfirmationModal', () => {
  it('shows when both versions are from', () => {
    const { container } = render(
      <SyncConfirmationModal
        path="/a.org"
        lastServerModifiedAt={new Date(2026, 11, 22, 10, 0, 0)}
        lastSyncAt={new Date(2026, 11, 21, 9, 0, 0)}
      />
    );
    expect(container).toHaveTextContent('December 22nd, 2026 at 10:00:00 AM');
    expect(container).toHaveTextContent('December 21st, 2026 at 9:00:00 AM');
  });

  it('works without the times', () => {
    const { container, getByText } = render(
      <SyncConfirmationModal path="/a.org" lastServerModifiedAt={new Date(NaN)} />
    );
    expect(container).toHaveTextContent('an unknown time');
    expect(getByText('Overwrite server version')).toBeInTheDocument();
  });
});

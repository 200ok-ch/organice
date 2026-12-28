import React from 'react';

import './SearchHelp.css';

const SearchHelp = () => (
  <div className="search-help" data-testid="search-help" role="note">
    <p>
      Search heading titles and TODO keywords. Use <code>desc:word</code> for body text,{' '}
      <code>:tag</code> for tags, or <code>:property:value</code> for properties.
    </p>
    <p>
      Space combines filters; <code>|</code> means OR; prefix <code>-</code> to exclude. For
      example, <code>:work -DONE</code>.
    </p>
  </div>
);

export default SearchHelp;

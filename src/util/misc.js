// Hard-wrap long lines - from https://stackoverflow.com/a/51506718/252585
export const formatTextWrap = (text, w) => {
  return text.replace(new RegExp(`(?![^\\n]{1,${w}}$)([^\\n]{1,${w}})\\s`, 'g'), '$1\n');
};

// Part of the static site in `site/`. Self-hosted instances and the iOS app
// link there, too.
export const PRIVACY_POLICY_URL = 'https://organice.200ok.ch/privacy-policy.html';

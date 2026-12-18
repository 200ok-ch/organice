import { Map } from 'immutable';
import format from 'date-fns/format';
import _ from 'lodash';

export default (templateString, customVariables = Map()) => {
  if (!templateString) {
    return ['', null];
  }

  const substitutions = {
    '%t': `<${format(new Date(), 'yyyy-MM-dd eee')}>`,
    '%T': `<${format(new Date(), 'yyyy-MM-dd eee HH:mm')}>`,
    '%u': `[${format(new Date(), 'yyyy-MM-dd eee')}]`,
    '%U': `[${format(new Date(), 'yyyy-MM-dd eee HH:mm')}]`,
    '%r': `${format(new Date(), 'yyyy-MM-dd eee')}`,
    '%R': `${format(new Date(), 'yyyy-MM-dd eee HH:mm')}`,
    '%y': `${format(new Date(), 'yyyy')}`,
  };

  customVariables.entrySeq().forEach(([key, value]) => {
    substitutions[`%${key}`] = value;
  });

  // Variable names and values come from capture URLs. Substitute them as
  // plain text: a name is not a regular expression, and a value like "$&"
  // is not a replacement pattern.
  let substitutedString = templateString;
  _.entries(substitutions).forEach(
    ([formatString, value]) =>
      (substitutedString = substitutedString.split(formatString).join(String(value)))
  );

  const cursorIndex = substitutedString.includes('%?') ? substitutedString.indexOf('%?') : null;
  substitutedString = substitutedString.replace(/%\?/, '');

  return [substitutedString, cursorIndex];
};

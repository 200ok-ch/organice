import { Map } from 'immutable';

import substituteTemplateVariables from './capture_template_substitution';

describe('substituteTemplateVariables', () => {
  it('substitutes custom variables', () => {
    const [result] = substituteTemplateVariables(
      '* %?\n- URL: %mediaURL',
      Map({ mediaURL: 'https://example.com' })
    );
    expect(result).toEqual('* \n- URL: https://example.com');
  });

  it('returns the position of the cursor marker', () => {
    expect(substituteTemplateVariables('* TODO %?')).toEqual(['* TODO ', 7]);
  });

  it('treats variable names as text, not as regular expressions', () => {
    const [result] = substituteTemplateVariables(
      'a %x.y b %xzy',
      Map({ 'x.y': 'dot', '(a+)+$': 'never' })
    );
    expect(result).toEqual('a dot b %xzy');
  });

  it('inserts values literally, without replacement patterns', () => {
    const [result] = substituteTemplateVariables('url: %link', Map({ link: "$& $1 $$ $` $'" }));
    expect(result).toEqual("url: $& $1 $$ $` $'");
  });
});

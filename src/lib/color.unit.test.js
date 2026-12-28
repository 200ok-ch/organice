import { getThemeColors, themeNames } from './color';

describe('theme colors', () => {
  test.each(themeNames.flatMap((theme) => ['Light', 'Dark'].map((scheme) => [theme, scheme])))(
    '%s %s provides colors for modern heading levels and checkboxes',
    (theme, scheme) => {
      const colors = getThemeColors(theme, scheme);

      for (let level = 1; level <= 8; level += 1) {
        expect(colors[`--heading${level}`]).toBeTruthy();
      }
      expect(colors['--checkbox-border']).toBeTruthy();
      expect(colors['--checkbox-tick']).toBeTruthy();
    }
  );

  test('keeps the custom dark palette separate from the existing One theme', () => {
    expect(getThemeColors('One Dark (Organice)', 'Dark')['--heading1']).toBe('#51AFEF');
    expect(getThemeColors('One', 'Dark')['--heading1']).toBe(
      getThemeColors('One', 'Dark')['--blue']
    );
  });
});

export const color = (value: string | undefined, fallback: string) => /^#[0-9a-f]{6}$/i.test(value || '') ? value! : fallback;
export function palette(read: (key: string) => string | undefined) {
  return {
    accent: color(read('accent'), '#DA1710'),
    accentDark: color(read('accentDark'), '#C9140E'),
    tint: color(read('tint'), '#FCE9E7'),
    ink: color(read('ink'), '#443C38'),
    border: color(read('border'), '#DED8D4'),
    navigation: color(read('navigation'), '#FFFFFF'),
  };
}

import { Icon } from '../components/Icon';
import { useTheme } from './prefs';

/** Day / night switch at the right of every screen header (`.seg`). Shows the theme in use, which follows the
    system until the user picks one. */
export function ThemeSwitch() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="seg" role="group" aria-label="Theme">
      <button type="button" aria-pressed={theme === 'light'} aria-label="Light" title="Light" onClick={() => setTheme('light')}><Icon name="sun" /></button>
      <button type="button" aria-pressed={theme === 'dark'} aria-label="Dark" title="Dark" onClick={() => setTheme('dark')}><Icon name="moon" /></button>
    </div>
  );
}

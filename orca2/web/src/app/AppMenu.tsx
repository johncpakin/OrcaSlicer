import type { MenuItem } from '../components/Menu';
import { Icon } from '../components/Icon';
import { isHost } from './nav';

/** What every screen header's ⋯ menu ends with: nothing inside Orca; the component gallery in the browser dev
    harness. The theme switch is in the header itself (ThemeSwitch). */
const DEV_ITEMS: MenuItem[] = [{ label: 'Component gallery', icon: 'grid', hint: 'dev', onClick: () => { location.hash = '/design'; } }];
export function useAppMenuItems(): MenuItem[] {
  return isHost() ? [] : DEV_ITEMS;
}

/** Header marker shown while the screen renders the designed sample dataset instead of the user's library. */
export function SampleBadge() {
  return (
    <span className="sample-badge" title="orca2d has no parts or prints yet, so this screen shows the designed sample library. Import parts or print something and your own data replaces it.">
      <Icon name="info" />Sample data
    </span>
  );
}

import { Empty } from '../components/Card';
import { MenuButton } from '../components/Menu';
import { useAppMenuItems } from '../app/AppMenu';
import { ThemeSwitch } from '../app/ThemeSwitch';

/** Studio tab: not part of this build, and it says so plainly. */
export function StudioPage() {
  const menu = useAppMenuItems();
  return (
    <section className="win-body">
      <header className="win-head">
        <h1>Studio</h1>
        <div className="actions">{menu.length > 0 && <MenuButton items={menu} label="More" />}<ThemeSwitch /></div>
      </header>
      <div className="pane-body">
        <Empty icon="cube" title="Studio is not in this build">
          To model a part by hand, use Orca's Design tab.
        </Empty>
      </div>
    </section>
  );
}

import { useEffect, useState } from "react";

/**
 * A menu cannot draw outside the panel's own page, which is only as tall as the panel's content,
 * so a short panel would make it scroll. This answers the height the panel needs while the menu
 * is open: all of the menu, plus the margin it keeps from each edge. Closed, no extra height.
 */
export function useMenuRoom(open: boolean): number | undefined {
  const [room, setRoom] = useState<number>();
  useEffect(() => {
    if (!open) return setRoom(undefined);
    // The menu is drawn just after it opens.
    let tries = 0;
    let timer = setTimeout(function measure() {
      const menu = document.querySelector('[role="menu"]');
      // Its two borders, and the 8 px it keeps from each edge.
      if (menu) setRoom(menu.scrollHeight + 18);
      else if (++tries < 20) timer = setTimeout(measure, 16);
    });
    return () => clearTimeout(timer);
  }, [open]);
  return room;
}

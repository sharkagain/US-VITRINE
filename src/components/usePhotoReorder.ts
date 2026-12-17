import { useEffect, useRef } from 'react';
import './photo-reorder.css';

// Attach to the grid, never to the remove button. A normal vertical swipe
// scrolls the form. Only prevent the native scroll after the hold has fired.
export function usePhotoReorder(
  images: string[],
  disabled: boolean,
  onChange: (images: string[]) => void,
) {
  const grid = useRef<HTMLDivElement>(null);
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    const list = grid.current;
    if (!list || disabled || images.length < 2) return;
    const tiles = Array.from(
      list.querySelectorAll<HTMLElement>('.admin-photo-tile'),
    );
    let drag:
      | {
          from: number;
          target: number;
          button: HTMLElement;
          x: number;
          y: number;
          active: boolean;
          timer: number;
          touch: boolean;
        }
      | undefined;
    let lastX = 0,
      lastY = 0,
      frame = 0;
    const reorder = (from: number, to: number) => {
      if (from === to || from < 0 || to < 0 || to >= images.length) return;
      const next = [...images];
      next.splice(to, 0, ...next.splice(from, 1));
      latest.current(next);
    };
    const position = () => {
      if (!drag?.active) return;
      const { button, from } = drag;
      const origin = tiles[from].getBoundingClientRect();
      button.style.transform = `translate3d(${lastX - drag.x - origin.left}px,${lastY - drag.y - origin.top}px,0) scale(.96)`;
      const target = tiles.findIndex((tile) => {
        const r = tile.getBoundingClientRect();
        return (
          lastX >= r.left - 3 &&
          lastX <= r.right + 3 &&
          lastY >= r.top - 3 &&
          lastY <= r.bottom + 3
        );
      });
      if (target !== drag.target) {
        tiles[drag.target]?.classList.remove('photo-drop-target');
        drag.target = target;
        if (target !== from) tiles[target]?.classList.add('photo-drop-target');
      }
    };
    const autoScroll = () => {
      if (!drag?.active) return;
      const dy = lastY < 90 ? -9 : lastY > window.innerHeight - 70 ? 9 : 0;
      if (dy) {
        window.scrollBy(0, dy);
        position();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const lift = () => {
      if (!drag || drag.active) return;
      drag.active = true;
      tiles[drag.from].classList.add('photo-lifted');
      position();
      frame = requestAnimationFrame(autoScroll);
    };
    const finish = (drop = false) => {
      if (!drag) return;
      const { button, from, target, active, timer } = drag;
      drag = undefined;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      button.style.removeProperty('transform');
      tiles[from].classList.remove('photo-lifted');
      tiles[target]?.classList.remove('photo-drop-target');
      if (drop && active) reorder(from, target);
    };
    const cancel = () => finish();
    const start = (
      node: EventTarget | null,
      x: number,
      y: number,
      touch: boolean,
    ) => {
      cancel();
      const button =
        node instanceof Element
          ? node.closest<HTMLElement>('.admin-photo-preview')
          : null;
      if (!button) return;
      const from = tiles.findIndex((tile) => tile.contains(button));
      if (from < 0) return;
      const rect = tiles[from].getBoundingClientRect();
      lastX = x;
      lastY = y;
      drag = {
        from,
        target: from,
        button,
        x: x - rect.left,
        y: y - rect.top,
        active: false,
        timer: window.setTimeout(lift, 230),
        touch,
      };
    };
    const move = (x: number, y: number, event: Event) => {
      if (!drag) return;
      if (!drag.active) {
        if (Math.hypot(x - lastX, y - lastY) < 7) return;
        if (drag.touch) return cancel();
        lift();
      }
      if (event.cancelable) event.preventDefault();
      lastX = x;
      lastY = y;
      position();
    };
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return cancel();
      start(e.target, e.touches[0].clientX, e.touches[0].clientY, true);
    };
    const touchMove = (e: TouchEvent) => {
      if (!drag?.touch) return;
      if (e.touches.length !== 1 || !e.cancelable) return cancel();
      move(e.touches[0].clientX, e.touches[0].clientY, e);
    };
    const touchEnd = (e: TouchEvent) => {
      if (!drag?.touch) return;
      if (drag.active && e.cancelable) e.preventDefault();
      finish(true);
    };
    const mouseDown = (e: MouseEvent) => {
      if (e.button === 0) start(e.target, e.clientX, e.clientY, false);
    };
    const mouseMove = (e: MouseEvent) => {
      if (drag && !drag.touch) move(e.clientX, e.clientY, e);
    };
    const mouseUp = () => {
      if (!drag || drag.touch) return;
      if (drag.active) {
        const suppress = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
        };
        list.addEventListener('click', suppress, { once: true, capture: true });
        window.setTimeout(
          () => list.removeEventListener('click', suppress, true),
          0,
        );
      }
      finish(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return cancel();
      if (
        !e.altKey ||
        !(e.target instanceof Element) ||
        !e.target.matches('.admin-photo-preview')
      )
        return;
      const from = tiles.findIndex((tile) => tile.contains(e.target as Node));
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        reorder(from, from + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    list.addEventListener('touchstart', touchStart, {
      ...options,
      passive: true,
    });
    list.addEventListener('touchmove', touchMove, {
      ...options,
      passive: false,
    });
    list.addEventListener('touchend', touchEnd, { ...options, passive: false });
    list.addEventListener('touchcancel', cancel, options);
    list.addEventListener('mousedown', mouseDown, options);
    list.addEventListener('keydown', key, options);
    list.addEventListener(
      'contextmenu',
      (e) => {
        if (drag) e.preventDefault();
      },
      options,
    );
    window.addEventListener('mousemove', mouseMove, options);
    window.addEventListener('mouseup', mouseUp, options);
    window.addEventListener('blur', cancel, options);
    return () => {
      cancel();
      controller.abort();
    };
  }, [images, disabled]);
  return grid;
}

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

interface DragSnapshot {
  fromIndex: number;
  toIndex: number;
  startClientY: number;
  startScrollTop: number;
  dy: number;
  rects: Array<{ top: number; height: number; center: number }>;
  pitch: number; // average distance between consecutive row tops (height + gap)
}

/**
 * Silky-smooth 60fps vertical pointer drag-to-reorder hook.
 * Zero HTML5 drag ghost, GPU-accelerated translate3d spring easing,
 * container auto-scroll compensated, and zero-flicker frame commit.
 */
export function useSmoothReorder(
  count: number,
  onReorder: (fromIndex: number, toIndex: number) => void,
  gapPx = 6,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const dragRef = useRef<DragSnapshot | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastClientYRef = useRef(0);
  const autoScrollTimerRef = useRef<number | null>(null);

  const [dragState, setDragState] = useState<{
    fromIndex: number;
    toIndex: number;
    dy: number;
    pitch: number;
  } | null>(null);

  const cleanup = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (autoScrollTimerRef.current !== null) {
      window.clearInterval(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const recalcPosition = useCallback((clientY: number) => {
    const snap = dragRef.current;
    if (!snap) return;
    const container = containerRef.current;
    const scrollDelta = container ? container.scrollTop - snap.startScrollTop : 0;
    const rawDy = clientY - snap.startClientY + scrollDelta;

    // Clamp softly within the list bounds
    const minDy = -snap.fromIndex * snap.pitch;
    const maxDy = (snap.rects.length - 1 - snap.fromIndex) * snap.pitch;
    const dy = Math.max(minDy - 8, Math.min(maxDy + 8, rawDy));

    const draggedCenter = snap.rects[snap.fromIndex].center + dy;
    let toIndex = snap.fromIndex;
    for (let i = 0; i < snap.rects.length; i += 1) {
      const targetCenter = snap.rects[i].center;
      if (i < snap.fromIndex && draggedCenter < targetCenter) {
        toIndex = i;
        break;
      }
      if (i > snap.fromIndex && draggedCenter > targetCenter) {
        toIndex = i;
      }
    }

    snap.dy = dy;
    snap.toIndex = toIndex;
    setDragState({
      fromIndex: snap.fromIndex,
      toIndex,
      dy,
      pitch: snap.pitch,
    });
  }, []);

  const startDrag = useCallback(
    (index: number, e: React.PointerEvent) => {
      if (e.button !== 0 || count < 2) return;
      e.preventDefault();
      e.stopPropagation();

      const rects: Array<{ top: number; height: number; center: number }> = [];
      for (let i = 0; i < count; i += 1) {
        const el = itemRefs.current[i];
        if (!el) return;
        const r = el.getBoundingClientRect();
        rects.push({ top: r.top, height: r.height, center: r.top + r.height / 2 });
      }

      const pitch =
        rects.length >= 2
          ? rects[1].top - rects[0].top
          : rects[0].height + gapPx;

      const container = containerRef.current;
      dragRef.current = {
        fromIndex: index,
        toIndex: index,
        startClientY: e.clientY,
        startScrollTop: container ? container.scrollTop : 0,
        dy: 0,
        rects,
        pitch,
      };
      lastClientYRef.current = e.clientY;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'grabbing';

      setDragState({ fromIndex: index, toIndex: index, dy: 0, pitch });

      const onMove = (ev: PointerEvent) => {
        lastClientYRef.current = ev.clientY;
        if (rafRef.current !== null) return;
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          recalcPosition(lastClientYRef.current);
        });
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        const snap = dragRef.current;
        dragRef.current = null;
        cleanup();
        setDragState(null);
        if (snap && snap.fromIndex !== snap.toIndex) {
          onReorderRef.current(snap.fromIndex, snap.toIndex);
        }
      };

      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);

      // Gentle auto-scroll when dragging near top/bottom edge of scrollable list
      if (container && container.scrollHeight > container.clientHeight + 4) {
        autoScrollTimerRef.current = window.setInterval(() => {
          if (!dragRef.current || !containerRef.current) return;
          const cRect = containerRef.current.getBoundingClientRect();
          const y = lastClientYRef.current;
          const edge = 38;
          let speed = 0;
          if (y < cRect.top + edge) {
            speed = -Math.ceil(((cRect.top + edge - y) / edge) * 9);
          } else if (y > cRect.bottom - edge) {
            speed = Math.ceil(((y - (cRect.bottom - edge)) / edge) * 9);
          }
          if (speed !== 0) {
            containerRef.current.scrollTop += speed;
            recalcPosition(y);
          }
        }, 16);
      }
    },
    [count, gapPx, cleanup, recalcPosition],
  );

  const setItemRef = useCallback((index: number) => {
    return (el: HTMLElement | null) => {
      itemRefs.current[index] = el;
    };
  }, []);

  const getItemStyle = useCallback(
    (index: number, baseStyle?: CSSProperties): CSSProperties => {
      if (!dragState) {
        return {
          ...baseStyle,
          transform: 'translate3d(0, 0, 0)',
          transition: 'none',
        };
      }
      const { fromIndex, toIndex, dy, pitch } = dragState;
      if (index === fromIndex) {
        return {
          ...baseStyle,
          transform: `translate3d(0, ${dy}px, 0) scale(1.016)`,
          zIndex: 30,
          position: 'relative',
          boxShadow: '0 10px 26px rgba(0, 0, 0, 0.22)',
          borderColor: 'var(--accent)',
          transition: 'box-shadow 150ms ease, border-color 150ms ease',
        };
      }

      let shift = 0;
      if (fromIndex < toIndex && index > fromIndex && index <= toIndex) {
        shift = -pitch;
      } else if (fromIndex > toIndex && index >= toIndex && index < fromIndex) {
        shift = pitch;
      }
      return {
        ...baseStyle,
        transform: `translate3d(0, ${shift}px, 0)`,
        position: 'relative',
        zIndex: 1,
        transition: 'transform 190ms cubic-bezier(0.22, 1, 0.36, 1)',
      };
    },
    [dragState],
  );

  return {
    containerRef,
    setItemRef,
    startDrag,
    getItemStyle,
    isDragging: dragState !== null,
    draggingIndex: dragState?.fromIndex ?? -1,
  };
}

export function reorderArray<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return list;
  }
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

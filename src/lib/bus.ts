type Handler = (payload?: unknown) => void;

const handlers = new Map<string, Set<Handler>>();

/** Tiny event bus for commands that target the active canvas (zoom, fit). */
export const bus = {
  on(event: string, h: Handler) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(h);
    return () => {
      handlers.get(event)!.delete(h);
    };
  },
  emit(event: string, payload?: unknown) {
    handlers.get(event)?.forEach((h) => h(payload));
  },
};

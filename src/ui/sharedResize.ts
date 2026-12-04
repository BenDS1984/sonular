/**
 * One ResizeObserver for many elements. When a patch opens, every module reports its size at the
 * same moment; with an observer each, every report was followed by its own round of updates (cables,
 * minimap, ...), 20 times over. With one observer all reports arrive in a single call, so the
 * updates they cause happen once.
 */
const callbacks = new Map<Element, () => void>();

const observer = new ResizeObserver((entries) => {
  // A callback watching several elements (a module's header, controls and jacks) runs once per call.
  const due = new Set<() => void>();
  for (const entry of entries) {
    const cb = callbacks.get(entry.target);
    if (cb) due.add(cb);
  }
  for (const cb of due) cb();
});

/** Call `callback` when `el` changes size (and once when it is first laid out). Returns the way to stop. */
export function observeSize(el: Element, callback: () => void): () => void {
  callbacks.set(el, callback);
  observer.observe(el);
  return () => {
    callbacks.delete(el);
    observer.unobserve(el);
  };
}

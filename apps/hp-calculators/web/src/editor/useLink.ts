import { useEffect, useState, useSyncExternalStore } from 'react';
import { browserChannel } from './channel';
import type { Model } from '../keymap';
import { EditorLink, type LinkState } from './link';

const IDLE: LinkState = { connection: 'lost', program: null, registers: null };
const noop = () => () => {};

/** The editor's link to its calculator tab, alive while the page is. */
export function useLink(model: Model, id: string | null): [EditorLink | null, LinkState] {
  const [link] = useState(() => (id && typeof BroadcastChannel !== 'undefined' ? new EditorLink(model, id, browserChannel) : null));
  useEffect(() => {
    link?.start();
    return () => link?.stop();
  }, [link]);
  const state = useSyncExternalStore(link ? (fn) => link.subscribe(fn) : noop, () => link?.state ?? IDLE);
  return [link, state];
}

// maratool shows each calculator page in a frame on its tool page. The frame
// can't size itself to what's inside, so the page reports its height to the
// parent (same origin only) whenever it changes: panels opening, the
// shortcuts map expanding, the layout reflowing at another width.
export const FRAME_HEIGHT_MESSAGE = 'hp-calculator:height';

export function reportHeightToParent(): void {
  if (window.parent === window) return;
  let last = -1;
  const send = () => {
    const height = Math.ceil(document.body.getBoundingClientRect().height);
    if (height === last) return;
    last = height;
    window.parent.postMessage({ type: FRAME_HEIGHT_MESSAGE, height }, window.location.origin);
  };
  new ResizeObserver(send).observe(document.body);
  send();
}

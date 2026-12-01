// Guidance tooltips for every element with a title or data-tip. The browser's own title tooltip appears only after a
// long pause, never on touch or pen, and is easily missed inside the Power Apps player, so this shows a styled bubble
// at once on hover, keyboard focus or tap. The bubble is fixed to the viewport, so scrolling panes cannot clip it.
import { placeTip } from './tipPlacement';
import './tooltips.css';

const SHOW_DELAY_MS = 120;
let installed = false;

export function installTooltips() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const bubble = document.createElement('div');
  bubble.className = 'app-tip'; bubble.id = 'app-tip'; bubble.setAttribute('role', 'tooltip'); bubble.hidden = true;
  document.body.appendChild(bubble);
  let anchor: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let restoreTitle = '';
  let describedBy: string | null = null;

  const target = (node: EventTarget | null) => node instanceof Element ? node.closest<HTMLElement>('[data-tip], [data-tip-hover], [title]') : null;
  const text = (element: HTMLElement) => (element.getAttribute('title') ?? element.dataset.tip ?? element.dataset.tipHover ?? '').trim();

  function hide() {
    clearTimeout(timer);
    bubble.hidden = true;
    if (anchor) {
      // The title is removed only while hovering (to stop the browser's own tooltip); it stays the accessible description.
      if (restoreTitle) { anchor.removeAttribute('data-tip-hover'); if (!anchor.hasAttribute('title')) anchor.setAttribute('title', restoreTitle); }
      if (describedBy === null) anchor.removeAttribute('aria-describedby'); else anchor.setAttribute('aria-describedby', describedBy);
    }
    anchor = null; restoreTitle = ''; describedBy = null;
  }

  function show(element: HTMLElement, pointer: boolean) {
    const message = text(element);
    if (!message || element.tagName === 'IFRAME') return;
    hide();
    anchor = element;
    if (pointer && element.hasAttribute('title')) { restoreTitle = element.getAttribute('title') ?? ''; element.removeAttribute('title'); element.setAttribute('data-tip-hover', restoreTitle); }
    describedBy = element.getAttribute('aria-describedby');
    timer = setTimeout(() => {
      if (anchor !== element || !element.isConnected) return;
      bubble.textContent = message;
      bubble.style.visibility = 'hidden'; bubble.hidden = false;
      const rect = element.getBoundingClientRect();
      const place = placeTip(rect, { width: bubble.offsetWidth, height: bubble.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
      bubble.style.left = `${place.left}px`; bubble.style.top = `${place.top}px`;
      bubble.classList.toggle('is-above', place.above);
      bubble.style.visibility = '';
      if (!pointer) element.setAttribute('aria-describedby', [describedBy, 'app-tip'].filter(Boolean).join(' '));
    }, pointer ? SHOW_DELAY_MS : 0);
  }

  document.addEventListener('pointerover', event => {
    const element = target(event.target);
    if (element === anchor) return;
    if (!element) { if (anchor) hide(); return; }
    show(element, true);
  });
  document.addEventListener('pointerout', event => {
    if (!anchor || event.pointerType === 'touch') return;
    if (event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget)) return;
    hide();
  });
  document.addEventListener('pointerdown', event => {
    // A tap shows the tip (pointerover fires first); a click elsewhere, or a mouse click on the anchor, hides it.
    if (event.pointerType === 'touch' && anchor && target(event.target) === anchor) return;
    if (anchor) hide();
  });
  document.addEventListener('focusin', event => {
    const element = target(event.target);
    if (element && element === event.target && element.matches(':focus-visible')) show(element, false);
  });
  document.addEventListener('focusout', () => { if (anchor) hide(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && anchor) hide(); });
  window.addEventListener('scroll', () => { if (anchor) hide(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (anchor) hide(); });
}

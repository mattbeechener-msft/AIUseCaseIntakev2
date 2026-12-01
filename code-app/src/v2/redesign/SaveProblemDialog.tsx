// A modal alert for a save that didn't go through. Focus moves to OK, and returns to where it was when closed.
import { useEffect, useId, useRef } from 'react';
import { Glyph } from '../Icons';
import type { SaveProblem } from './saveProblem';

export function SaveProblemDialog({ problem, close }: { problem: SaveProblem; close: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ok.current?.focus();
    return () => previous?.focus();
  }, []);
  return <div className="cw-modal" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="cw-modal__box" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } else if (event.key === 'Tab') { event.preventDefault(); ok.current?.focus(); } }}>
      <h2 id={`${id}-title`}><Glyph name="alert" />{problem.title}</h2>
      <div id={`${id}-body`}>
        {problem.items.length > 1 ? <ul>{problem.items.map(item => <li key={item}>{item}</li>)}</ul> : <p className="cw-modal__message">{problem.items[0]}</p>}
        <p>{problem.hint}</p>
      </div>
      <div className="cw-modal__actions"><button ref={ok} type="button" className="btn primary" onClick={close}>OK</button></div>
    </div>
  </div>;
}

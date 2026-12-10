import React from 'react';
import { createPortal } from 'react-dom';

export const PaneHeadingActionsTarget = React.createContext<HTMLElement | null>(null);

/** Identity reads like a sidebar row: status, icon, name, then meta such as the label chip. */
export function PaneHeading({ name, status, icon, leading, titleControl, meta, actions, inlineActions, className = '', ...props }: React.HTMLAttributes<HTMLElement> & {
  name: string; status?: React.ReactNode; icon?: React.ReactNode; leading?: React.ReactNode; titleControl?: React.ReactNode; meta?: React.ReactNode; actions?: React.ReactNode; inlineActions?: boolean;
}) {
  const target = React.useContext(PaneHeadingActionsTarget);
  const controls = actions && <div className="pane-heading-actions command-bar">{actions}</div>;
  return <header aria-label={name} {...props} className={`pane-heading${className ? ` ${className}` : ''}`}>
    <div className="pane-heading-identity">
      {status && <span className="pane-heading-status">{status}</span>}{icon && <span className="pane-heading-icon">{icon}</span>}{leading}
      {titleControl ?? <span className="pane-heading-name" title={name}>{name}</span>}
      {meta && <span className="pane-heading-meta">{meta}</span>}
    </div>
    {target && !inlineActions && controls ? createPortal(controls, target) : controls}
  </header>;
}


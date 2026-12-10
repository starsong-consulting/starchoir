import React from 'react';

export const FooterDialogContext = React.createContext(false);

export function FooterSection({ children, ...props }: React.ComponentProps<'details'>) {
  const modal = React.useContext(FooterDialogContext);
  if (!modal) return <details {...props}>{children}</details>;
  return <section className={['dialog-stack', props.className].filter(Boolean).join(' ')}>{React.Children.map(children, child =>
    React.isValidElement<{ children: React.ReactNode }>(child) && child.type === 'summary'
      ? <h3>{child.props.children}</h3> : child
  )}</section>;
}

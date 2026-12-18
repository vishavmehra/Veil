// Headings: one outline, however deep a screen is nested (WCAG 1.3.1). A heading is one level below the section around it.
// The guided demo puts a whole panel inside a card, so a fixed <h1> or <h2> in the panel would make a second page title
// and skip levels. `look` is how a heading is drawn; the level is where it sits. Past six the level stays at six.
// No Atlassian components here, so a test (or a panel with nothing else in it) can draw these on their own.
import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

const LevelContext = createContext(1);

export type HeadingLook = 'page' | 'section' | 'card' | 'sub';
const TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

/** The heading of the section it sits in. */
export function Heading(props: { id?: string | undefined; look?: HeadingLook; children: ReactNode }) {
  const level = useContext(LevelContext);
  const Tag = TAGS[Math.min(level, TAGS.length) - 1] ?? 'h6';
  return <Tag id={props.id} className={`vl-h-${props.look ?? 'section'}`}>{props.children}</Tag>;
}

/** Everything inside is one level deeper than the heading before it. */
export function Nest(props: { children: ReactNode }) {
  return <LevelContext.Provider value={useContext(LevelContext) + 1}>{props.children}</LevelContext.Provider>;
}

/** A titled part of a screen: the title, then its content one level down. */
export function Titled(props: { title: string; children: ReactNode }) {
  return (
    <div>
      <Heading>{props.title}</Heading>
      <Nest>{props.children}</Nest>
    </div>
  );
}

/**
 * The root of a bundle: its title and content. At the top of a frame it is the page's one <main> with the one <h1>; inside
 * another screen (the demo) it is a plain block and its title takes the next level down.
 */
export function Page(props: { title: string; aside?: ReactNode; children: ReactNode }) {
  const top = useContext(LevelContext) === 1;
  const Root = top ? 'main' : 'div';
  return (
    <Root className="vl-app">
      {props.aside === undefined ? <Heading look="page">{props.title}</Heading> : (
        <div className="vl-row">
          <Heading look="page">{props.title}</Heading>
          {props.aside}
        </div>
      )}
      <Nest>{props.children}</Nest>
    </Root>
  );
}
